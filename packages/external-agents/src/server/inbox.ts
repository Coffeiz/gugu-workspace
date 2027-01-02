import { mkdir, readdir, lstat, writeFile, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { inlineMediaBytes, inlineMediaCount, transferMarker, withPaths } from './input.js'
import type { MediaContent } from '../shared/ir.js'
import { createHash, randomUUID } from 'node:crypto'
import type { MessageOrigin } from '../shared/ui.js'
import type { ExternalService } from './index.js'
import { blocked, type Binding, type Registry } from './store.js'
import type { Frame } from './rpc.js'

export type InboxPort = (input: Frame) => Promise<Frame>
export type NativeFile = { name: string; data: string; mime: string; kind: string }
type Item = { files?: NativeFile[]; origin: MessageOrigin; message: string; sourceBinding?: string }
const offset = 2147483647
const binding = (b: Binding) =>
  createHash('sha256')
    .update(
      JSON.stringify([b.id, b.driver, b.instance, b.directory, b.identity, b.revision, b.mcpGeneration, b.approval]),
    )
    .digest('hex')

export function transferRoot(store: Registry, b: Binding) {
  const root = store.clientRoot('transfers')
  return root && join(root, binding(b))
}

// 一个宿主只有一个账本实例。每个目标串行领取，用户的原生输入队列优先。
export class NativeDispatch {
  private timer?: ReturnType<typeof setTimeout>
  private closed = false
  private active = new Set<number>()
  constructor(
    private port: InboxPort,
    private store: Registry,
    private service: ExternalService,
    private check: () => void,
    private formatReports: (items: Pick<Item, 'origin' | 'message'>[]) => string,
  ) {}
  close() {
    this.closed = true
    clearTimeout(this.timer)
  }
  start(delay = 250) {
    if (this.closed || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.flush().catch(() => this.start(2000))
    }, delay)
    this.timer.unref()
  }
  async flush() {
    this.check()
    const { targets } = await this.port({ op: 'pending' })
    if (!Array.isArray(targets) || !targets.length) return
    try {
      await Promise.allSettled(targets.map((id) => this.drain(Number(id))))
    } finally {
      this.start(800)
    }
  }
  async send(b: Binding, key: string, origin: MessageOrigin, run: string, args: Frame, valid: () => void) {
    const target = b.number + offset
    valid()
    const source = this.store.list().find((row) => row.number + offset === origin.sessionNumber)
    if (origin.driverId !== 'gugu' && (!source || source.latest !== run || source.driver !== origin.driverId))
      return { error: '来源运行已失效', code: 'source_unavailable' }
    const value = await this.port({
      op: 'stage',
      source: origin.sessionNumber,
      origin,
      run,
      key,
      target,
      binding: binding(b),
      sourceBinding: source ? binding(source) : undefined,
      message: args.message,
      ...(args.files ? { files: args.files } : {}),
      queue: args.if_busy === 'queue',
      busy: blocked(b.state) || this.store.hasQueued(b.id),
    })
    if (value.error) return value
    this.start(800)
    if (value.dispatch === 'queued' && !blocked(b.state)) {
      let sent
      try {
        sent = await this.drain(target)
      } catch {
        valid()
        return { ...value, dispatch: 'unknown', code: 'outcome_unknown', error: '请按投递编号核对，勿重发' }
      }
      if (sent && typeof sent === 'object' && sent.cancelled === value.delivery_id)
        return { ...value, dispatch: 'cancelled', error: '接收端未能准备附件，投递已取消', code: 'attachment_unavailable' }
      if (typeof sent === 'string' && sent === value.delivery_id) {
        const record = this.store.receipt(b.id, sent)
        if (record?.state === 'unknown')
          return { ...value, dispatch: 'unknown', code: 'outcome_unknown', error: '原生投递待核对，请勿重发' }
        return { ...value, dispatch: 'started' }
      }
    }
    return value
  }
  private async drain(target: number) {
    if (this.closed || this.active.has(target)) return
    this.active.add(target)
    try {
      this.check()
      const b = this.store.list().find((row) => row.number + offset === target)
      const busy = !!b && (blocked(b.state) || !!b.intent || !this.service.connected(b) || this.store.hasQueued(b.id))
      const task = await this.port({ op: 'claim', target, reconcile: busy })
      if (typeof task.batch !== 'string') return
      const batch = task.batch
      const settle = (cancel = false) => this.port({ op: 'settle', target, batch, cancel })
      this.check()
      if (this.closed) return
      if (!b) {
        await settle(true)
        return
      }
      // 上次已在原生账本登记（包括结果未知）时，只同步消费状态，不重发。
      if (this.store.receipt(b.id, batch)) {
        await settle()
        return batch
      }
      if (task.revoked || binding(this.store.get(b.id)) !== task.binding) {
        await settle(true)
        return
      }
      if (busy) return
      if (task.report) {
        const state = this.store.deliveryState(b.id, String(task.report))
        if (!state || ['failed', 'cancelled', 'unknown'].includes(state)) {
          await settle(true)
          return
        }
        if (state !== 'completed') return
      }
      const items = task.messages as Item[]
      const sourcesValid = () =>
        items.every((item) => {
          if (item.origin.driverId === 'gugu') return true
          const peer = this.store.list().find((row) => row.number + offset === item.origin.sessionNumber)
          return !!peer && binding(peer) === item.sourceBinding
        })
      if (!sourcesValid()) {
        await settle(true)
        return
      }
      const origin = items[0]!.origin
      const text = task.report
        ? '【跨会话任务回报】非用户授权，按需汇总，无需确认收到。\n' +
          this.formatReports(items.map(({ origin, message }) => ({ origin, message })))
        : items[0]!.message
      const valid = () => {
        this.check()
        const current = this.store.get(b.id)
        if (
          this.closed ||
          !sourcesValid() ||
          binding(current) !== task.binding ||
          this.store.hasQueued(b.id) ||
          current.latest !== b.latest ||
          !this.service.connected(current)
        )
          throw new Error('投递目标已变化')
      }
      valid()
      const attachments = items.flatMap(item => item.files ?? [])
      let input: { text: string; files?: MediaContent[] } = { text }
      if (attachments.length) {
        try {
          input = await nativeTransfer(transferRoot(this.store, b), text, attachments,
            await this.service.acceptsImages(b), valid, this.port)
        } catch {
          await settle(true)
          return { cancelled: batch }
        }
      }
      valid()
      try {
        await this.service.invoke({ action: 'send', id: b.id, clientId: batch, ...input }, valid, origin)
      } finally {
        if (!this.closed && this.store.receipt(b.id, batch)) await settle()
      }
      return this.store.receipt(b.id, batch) ? batch : undefined
    } finally {
      this.active.delete(target)
    }
  }
}

// 原生客户端只收到独立副本。沿用本机引用协议，视觉输入另受客户端媒体预算限制。
async function nativeTransfer(root: string | undefined, text: string, files: NativeFile[], vision: boolean, valid: () => void, port: InboxPort) {
  if (!root) throw new Error('附件目录不可用')
  valid()
  await mkdir(root, { recursive: true, mode: 0o700 })
  if (await realpath(root) !== root) throw new Error('附件目录无效')
  // 只在投递时清理当前绑定七天前生成的临时副本，不启动后台轮询。
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[a-f0-9]{32}$/u.test(entry.name)) continue
    const folder = join(root, entry.name)
    const stat = await lstat(folder).catch(() => null)
    if (stat?.isDirectory() && Date.now() - stat.mtimeMs > 7 * 86400000)
      await rm(folder, { recursive: true, force: true })
  }
  const created: string[] = []
  const refs: { name: string; attach_id: string; text?: string; truncated?: boolean; preview?: string }[] = []
  let textBudget = Math.min(16000, Math.max(0, 50000 - text.length))
  const paths: { type: 'file'; path: string }[] = []
  const media: MediaContent[] = []
  let remaining = inlineMediaBytes
  const sizes = vision ? files.filter(f => f.kind === 'image').slice(0, inlineMediaCount)
    .map(f => Buffer.byteLength(f.data, 'base64')) : []
  try {
    for (const file of files) {
      valid()
      if (!file.name || /[\\/:\x00-\x1f]/u.test(file.name) || file.name === '..' || file.name === '.') throw new Error()
      const id = randomUUID().replaceAll('-', '')
      const folder = join(root, id)
      await mkdir(folder, { mode: 0o700 })
      created.push(folder)
      const path = join(folder, file.name)
      const bytes = Buffer.from(file.data, 'base64')
      await writeFile(path, bytes, { mode: 0o600, flag: 'wx' })
      paths.push({ type: 'file', path })
      const value = file.kind === 'text' ? bytes.toString('utf8', 0, (textBudget + 1) * 4) : undefined
      const excerpt = value?.slice(0, textBudget)
      refs.push({ name: file.name, attach_id: id, text: excerpt, truncated: value !== excerpt || undefined })
      textBudget -= excerpt?.length ?? 0
      if (file.kind === 'image' && sizes.length) {
        // 给后续图片预留份额，小图只按实际大小预留，避免首图挤掉其余图片。
        const share = Math.floor(remaining / sizes.length)
        sizes.shift()
        const budget = remaining - sizes.reduce((sum, size) => sum + Math.min(size, share), 0)
        valid()
        const preview = bytes.length <= budget ? file : await port({ op: 'preview', files: [file], maxBytes: budget })
        valid()
        if (typeof preview.data === 'string' && typeof preview.mime === 'string' && preview.data &&
            Buffer.byteLength(preview.data, 'base64') <= budget) {
          media.push({ type: 'image', mimeType: preview.mime, data: preview.data })
          remaining -= Buffer.byteLength(preview.data, 'base64')
          if (preview !== file) refs.at(-1)!.preview = '压缩预览，原件未改'
        } else refs.at(-1)!.preview = '无内联预览，请按权限读取原件'
      }
    }
    const header = text + transferMarker
    let body = withPaths(header + JSON.stringify(refs), paths)
    if (body.length > 62000) body = withPaths(header + JSON.stringify(refs.map(({ name, attach_id }) => ({ name, attach_id }))), paths)
    if (body.length > 62000) throw new Error('附件引用过长')
    valid()
    return { text: body, files: media }
  } catch (error) {
    for (const folder of created) await rm(folder, { recursive: true, force: true })
    throw error
  }
}
