import { getAccountBoundaryEpoch } from './accountBoundary'
type Setting = 'sound' | 'system'
const key = (kind: Setting) => 'gugu:chat-reply:' + kind
type PermissionState = NotificationPermission | 'unsupported'
type NativeHost = {
  notifyReply?: (id: number, locale: string) => void
  notifyInbox?: (locale: string) => void
  notificationPermission?: (action?: 'status' | 'request') => Promise<PermissionState>
}
function nativeHost() {
  return (window as Window & { guguChatFabHost?: NativeHost }).guguChatFabHost
}
function normalizePermission(value: unknown): PermissionState {
  return value === 'granted' || value === 'denied' || value === 'default' || value === 'unsupported'
    ? value : 'default'
}

let nativePermission: PermissionState = 'default'
export function notificationPermission(): PermissionState {
  if (nativeHost()?.notificationPermission) return nativePermission
  return typeof Notification !== 'undefined' && window.isSecureContext ? Notification.permission : 'unsupported'
}
export async function refreshNotificationPermission(): Promise<PermissionState> {
  const host = nativeHost()
  if (host?.notificationPermission) {
    try { nativePermission = normalizePermission(await host.notificationPermission('status')) }
    catch { nativePermission = 'default' }
    return nativePermission
  }
  return notificationPermission()
}
export async function requestNotificationPermission(): Promise<PermissionState> {
  const host = nativeHost()
  if (host?.notificationPermission) {
    try { nativePermission = normalizePermission(await host.notificationPermission('request')) }
    catch { nativePermission = 'default' }
    return nativePermission
  }
  if (typeof Notification === 'undefined' || !window.isSecureContext) return 'unsupported'
  try { return await Notification.requestPermission() } catch { return notificationPermission() }
}

// 声音和通知权限按设备保存。每次投递重新读取，让主窗和分离窗立即共享设置。
export function replyEnabled(kind: Setting) {
  try {
    // 首次合并时尊重任一渠道的静音选择，用户重新设置后只读统一偏好。
    const saved = localStorage.getItem(key(kind) + ':device')
    if (saved !== null) return saved === 'on'
    const inbox = kind === 'sound' ? 'inboxSound' : 'inboxSystem'
    return localStorage.getItem(key(kind)) !== 'off' && localStorage.getItem('gugu:chat-reply:' + inbox) !== 'off'
  }
  catch { return true }
}
export function setReplyEnabled(kind: Setting, enabled: boolean) {
  localStorage.setItem(key(kind) + ':device', enabled ? 'on' : 'off')
}

function replyText(locale: string) {
  if (locale.startsWith('en')) return 'Gugu has a new reply'
  if (locale.startsWith('ja')) return '咕咕から新しい返信があります'
  return '咕咕有新回复'
}
function currentLocale() {
  return (typeof document !== 'undefined' && document.documentElement.lang) || (typeof navigator !== 'undefined' && navigator.language) || 'zh-CN'
}

type Reply = {
  platform?: string
  interactionId?: string
  id: number | string
  locale: string
  open: () => void
  title?: string
}

type ReplyOwner = number | string
interface ReplyView {
  id: Reply['id'] | null
  platform?: string
  panel?: HTMLElement | null
  standalone?: boolean
}

// 浮窗和内嵌会话可同时订阅同一事件。按展示时的实际焦点判断，不能由最先收到事件的组件决定。
const views = new Set<(owner: ReplyOwner, reply: Reply) => boolean>()
function viewingReply(owner: ReplyOwner, reply: Reply) {
  for (const matches of views) if (matches(owner, reply)) return true
  return false
}

export function createBackgroundNotices(channel: 'inbox' | 'reply') {
  const active = new Map<number | string, Notification>()
  function show(id: number | string, title: string, open: () => void) {
    if ((!document.hidden && document.hasFocus()) || !replyEnabled('system')) return
    const host = nativeHost()
    if (channel === 'inbox' && host?.notifyInbox) {
      void refreshNotificationPermission().then(state => {
        if (state === 'granted') host.notifyInbox?.(currentLocale())
      })
      return
    }
    try {
      if (notificationPermission() !== 'granted') return
      active.get(id)?.close()
      const notice = new Notification(title, { tag: 'gugu:' + channel + ':' + id, silent: true })
      active.set(id, notice)
      notice.onclose = () => { if (active.get(id) === notice) active.delete(id) }
      notice.onclick = () => {
        if (active.get(id) !== notice) return
        active.delete(id)
        notice.close()
        window.focus()
        open()
      }
    } catch { /* 系统拒绝通知时不影响会话收尾。 */ }
  }
  show.clear = () => {
    for (const notice of active.values()) notice.close()
    active.clear()
  }
  return show
}

// 诊断只记录固定枚举，不带会话、运行标识、正文或异常。
export function traceChatSound(kind: 'message' | 'error' | 'transport',
  decision: 'duplicate' | 'focused' | 'muted' | 'requested' | 'checking' | 'resuming' | 'settled' | 'unconfirmed') {
  if (decision in counts) counts[decision as keyof typeof counts]++
  console.debug('[聊天音效]', kind, decision)
}

const counts = { candidates: 0, duplicate: 0, focused: 0, muted: 0, requested: 0, expired: 0 }
export function notificationMetrics() { return { ...counts } }

const seen = new Set<string>()
let epoch = getAccountBoundaryEpoch()

export function decideNotificationPresentation(input: {
  focused: boolean; viewing: boolean; sound: boolean; system: boolean; error: boolean
}) {
  const suppressed = input.focused && input.viewing
  return {
    sound: !suppressed && input.sound,
    badge: !suppressed && !input.error,
    system: !input.focused && !input.error && input.system,
    reason: suppressed ? 'focused' : input.sound ? 'requested' : 'muted',
  } as const
}

// 同源标签通过 Web Locks 串行认领，存储只保留短期指纹。桌面由主进程选窗。
async function claimBrowserReply(key: string, valid: () => boolean) {
  try {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
    const fingerprint = Array.from(new Uint8Array(bytes, 0, 16), b => b.toString(16).padStart(2, '0')).join('')
    return await navigator.locks.request('gugu:reply:claim', () => {
      if (!valid()) return false
      const key = 'gugu:reply:recent'
      const now = Date.now()
      const stored: unknown = JSON.parse(localStorage.getItem(key) || '[]')
      const recent = Array.isArray(stored) ? stored.filter(row => Array.isArray(row)
        && typeof row[0] === 'string' && typeof row[1] === 'number' && now >= row[1] && now - row[1] < 60_000) : []
      if (recent.some(row => row[0] === fingerprint)) return false
      localStorage.setItem(key, JSON.stringify([...recent.slice(-255), [fingerprint, now]]))
      return true
    })
  } catch {
    // 浏览器禁用持久化时仍保留当前应用的去重。
    return true
  }
}

// 同一运行的流和账号事件共享一次提醒机会，聚焦或静音时也标记为已处理。
export function createChatReplySound(play: (kind: 'message' | 'error') => void, options: {
  ownerScope?: () => ReplyOwner | undefined
  view?: () => ReplyView | null
} = {}) {
  const ownerScope = options.ownerScope ?? (() => 'desktop-local')
  const matches = (owner: ReplyOwner, reply: Reply) => {
    if (ownerScope() !== owner) return false
    const view = options.view?.()
    if (!view || view.id !== reply.id || (view.platform ?? 'gugu') !== (reply.platform ?? 'gugu')) return false
    return !!view.standalone || !!view.panel?.contains(document.activeElement)
  }
  if (options.view) views.add(matches)
  let generation = 0
  let disposed = false
  const browser = createBackgroundNotices('reply')
  function notify(runId: string, reply: Reply, kind: 'message' | 'error' = 'message') {
    const owner = ownerScope()
    if (!runId || owner == null || disposed) return
    const ticket = generation
    const current = getAccountBoundaryEpoch()
    if (epoch !== current) {
      seen.clear()
      epoch = current
    }
    counts.candidates++
    // 同轮成功和失败互斥，交互按请求逐个提醒。仅指纹可跨标签，不用时间或正文猜身份。
    const key = JSON.stringify([owner, reply.platform ?? 'gugu', reply.id, runId,
      reply.interactionId ? 'attention' : 'result', reply.interactionId])
    if (seen.has(key)) return traceChatSound(kind, 'duplicate')
    seen.add(key)
    if (seen.size > 256) seen.delete(seen.values().next().value!)
    const valid = () => !disposed && generation === ticket && current === getAccountBoundaryEpoch() && ownerScope() === owner
    const present = () => {
      if (!valid()) { counts.expired++; return }
      const focused = !document.hidden && document.hasFocus()
      const decision = decideNotificationPresentation({
        focused, viewing: focused && viewingReply(owner, reply),
        error: kind === 'error', sound: replyEnabled('sound'), system: replyEnabled('system'),
      })
      traceChatSound(kind, decision.reason)
      if (decision.sound) play(kind)
      if (!decision.system) return
      const { id, locale, open, title } = reply
      const host = nativeHost()
      if (host?.notifyReply && typeof id === 'number') host.notifyReply(id, locale)
      else browser(id, title ?? replyText(locale), open)
    }
    if (!nativeHost() && typeof navigator.locks?.request === 'function' && globalThis.crypto?.subtle) {
      void claimBrowserReply(key, valid).then(accepted => {
        if (accepted) present()
        else traceChatSound(kind, 'duplicate')
      })
    } else present()
  }
  notify.dispose = () => {
    disposed = true
    views.delete(matches)
    browser.clear()
  }
  notify.clear = () => {
    generation++
    browser.clear()
    seen.clear()
  }
  return notify
}
