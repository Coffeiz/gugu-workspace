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

type Reply = { id: number | string; locale: string; open: () => void; title?: string }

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
  console.debug('[聊天音效]', kind, decision)
}

// 同一运行的流和账号事件共享一次提醒机会，聚焦或静音时也标记为已处理。
export function createChatReplySound(play: (kind: 'message' | 'error') => void) {
  const seen = new Set<string>()
  const browser = createBackgroundNotices('reply')
  function notify(runId: string, visible: boolean, panel: HTMLElement | null, standalone = false, reply?: Reply, kind: 'message' | 'error' = 'message') {
    if (runId) {
      if (seen.has(runId)) return traceChatSound(kind, 'duplicate')
      seen.add(runId)
      if (seen.size > 256) seen.delete(seen.values().next().value!)
    }
    const focused = !document.hidden && document.hasFocus()
    if (focused && visible && (standalone || panel?.contains(document.activeElement)))
      return traceChatSound(kind, 'focused')
    const enabled = replyEnabled('sound')
    traceChatSound(kind, enabled ? 'requested' : 'muted')
    if (enabled) play(kind)
    if (kind === 'error') return
    if (focused || !reply || !replyEnabled('system')) return
    const { id, locale, open, title } = reply
    const host = nativeHost()
    if (host?.notifyReply && typeof id === 'number') host.notifyReply(id, locale)
    else browser(id, title ?? replyText(locale), open)
  }
  notify.clear = () => {
    browser.clear()
    seen.clear()
  }
  return notify
}
