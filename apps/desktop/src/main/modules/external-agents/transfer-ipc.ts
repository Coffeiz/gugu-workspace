import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { lstat, open, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

type Row = Record<string, unknown>
type Port = (input: Row) => Promise<Row>

// Core 与桌面主进程只交换一次性随机票据。文件位于当前账号目录，密钥不落盘，
// 文件名由票据派生，任何一端均不接收对方指定的磁盘路径。
function location(root: string, ticket: string) {
  if (!/^[a-f0-9]{64}$/.test(ticket)) throw new Error('附件票据无效')
  return join(root, '.transfer-' + createHash('sha256').update(ticket).digest('hex'))
}

const lifetime = 150_000
const lastCleanup = new Map<string, number>()

// 异常退出时定时清理可能来不及执行，下次处理同一账号的附件时再回收。
async function collectExpired(root: string) {
  const now = Date.now()
  if (now - (lastCleanup.get(root) ?? 0) < lifetime) return
  lastCleanup.set(root, now)
  for (const name of await readdir(root)) {
    if (!/^\.transfer-[a-f0-9]{64}$/.test(name)) continue
    const path = join(root, name)
    const stat = await lstat(path).catch(() => null)
    if (stat?.isFile() && now - stat.mtimeMs > lifetime) await rm(path, { force: true })
  }
}

async function pack(root: string, value: unknown) {
  await collectExpired(root)
  const key = randomBytes(32)
  const ticket = key.toString('hex')
  const path = location(root, ticket)
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  const body = cipher.update(JSON.stringify(value))
  cipher.final()
  const clear = () => rm(path, { force: true })
  const file = await open(path, 'wx', 0o600)
  try {
    try {
      await file.writeFile(Buffer.concat([nonce, cipher.getAuthTag()]))
      await file.writeFile(body)
    } finally { await file.close() }
  } catch (error) {
    await clear()
    throw error
  }
  const timer = setTimeout(() => void clear().catch(() => {}), lifetime)
  timer.unref()
  return { ticket, dispose() { clearTimeout(timer); return clear() } }
}

async function unpack(root: string, ticket: string) {
  const path = location(root, ticket)
  const data = await readFile(path)
  await rm(path)
  const cipher = createDecipheriv('aes-256-gcm', Buffer.from(ticket, 'hex'), data.subarray(0, 12))
  cipher.setAuthTag(data.subarray(12, 28))
  const text = cipher.update(data.subarray(28))
  cipher.final()
  return JSON.parse(text.toString()) as unknown
}

export async function withTransferTicket<T>(root: string, files: unknown, send: (ticket: string) => Promise<T>) {
  const packet = await pack(root, files)
  try { return await send(packet.ticket) } finally { await packet.dispose() }
}

export async function requestInbox(root: string, input: Row, request: Port) {
  // 咕咕发往外部时已经在 Core 打包，主进程原样转交。MCP 发起时在这里打包。
  const send = (frame: Row) => request(frame).catch(async error => {
    const { op, source, target, run, key } = input
    if ((op !== 'stage' && op !== 'local') || !key || !run) throw error
    // 回执丢失时只查原调用，不重传附件或重新派单。
    const old = await request({ op: op === 'local' ? 'local_receipt' : 'receipt',
      source, target, run, key }).catch(() => null)
    if (old && old.target_session_id === target && typeof old.delivery_id === 'string') return old
    return { code: 'outcome_unknown', error: '投递结果待核对，请查看目标会话，勿重发。' } as Row
  })
  const reply = Array.isArray(input.files)
    ? await withTransferTicket(root, input.files, files => send({ ...input, files }))
    : await send(input)
  return typeof reply.transferTicket === 'string' ? await unpack(root, reply.transferTicket) as Row : reply
}

export async function serveInbox(root: string, input: Row, handle: (input: Row) => Promise<unknown>) {
  const reply = await handle(typeof input.files === 'string'
    ? { ...input, files: await unpack(root, input.files) } : input)
  if (!reply || typeof reply !== 'object') return reply
  const attachments = input.op === 'claim' && 'messages' in reply && Array.isArray(reply.messages)
    && reply.messages.some(item => item.files?.length)
  const preview = input.op === 'preview' && 'data' in reply && reply.data
  if (!attachments && !preview) return reply
  return { transferTicket: (await pack(root, reply)).ticket }
}
