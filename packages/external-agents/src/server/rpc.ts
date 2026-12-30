import { classifyRunFailure } from '@gugu/model-gateway/run-failure'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'

export type Frame = Record<string, unknown>
export const object = (v: unknown): Frame =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Frame) : {}
export const str = (v: unknown) => (typeof v === 'string' ? v : '')
export const rows = (v: unknown) => (Array.isArray(v) ? v.map(object) : [])
// 仅识别与请求目标完全匹配的原生历史缺失错误。
export function missingRollout(target: string | undefined, error: unknown) {
  const e = object(error)
  return !!target && e.code === -32600 && e.message === 'no rollout found for thread id ' + target
}
export function sanitizeErrorText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value
    .replace(/(bearer\s+|(?:password|api[_-]?key|token|secret)["']?\s*[:=]\s*["']?)[^\s"']+/gi, '$1***')
    .replace(/\b(?:sk-|ghp_)[\w-]{10,}/g, '***')
    .replace(/\s+/g, ' ')
    .trim()
  return text ? text.slice(0, 240) : undefined
}
export class Rejected extends Error {
  constructor(message?: string, readonly failure = classifyRunFailure(message)) { super(message) }
}
export class WriterBusy extends Rejected {}
export class UnloadedThread extends Rejected {}
export class MissingHistory extends Rejected {}
const limit = 8 * 1024 * 1024
const receiveLimit = 64 * 1024 * 1024

export class Frames {
  constructor(private startupBanner = false, private onBanner?: (line: string) => void) {}
  private buffer = ''
  private decoder = new StringDecoder()
  push(chunk: Buffer, receive: (frame: Frame) => void) {
    this.buffer += this.decoder.write(chunk)
    let end: number
    while ((end = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, end)
      this.buffer = this.buffer.slice(end + 1)
      if (!line.trim()) continue
      if (Buffer.byteLength(line) > receiveLimit) throw new Error()
      // WorkBuddy 首帧前会输出本机服务信息，仅交由当前驱动识别，禁止记录。
      if (this.startupBanner && !line.trimStart().startsWith('{')) {
        this.onBanner?.(line)
        continue
      }
      this.startupBanner = false
      const frame = object(JSON.parse(line))
      if (!frame.method && !('result' in frame || 'error' in frame)) throw new Error()
      receive(frame)
    }
    if (this.buffer.length > receiveLimit) throw new Error()
  }
}

// 只继承原生客户端自身登录与系统运行所需环境，避免将宿主凭据传给工具。
export function cliEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([k]) =>
      /^(PATH|HOME|USER|USERPROFILE|APPDATA|LOCALAPPDATA|SYSTEMROOT|TEMP|TMP|TMPDIR|LANG|LC_ALL|SHELL|HOMEDRIVE|HOMEPATH|HTTPS?_PROXY|NO_PROXY|ALL_PROXY|CODEX_HOME)$/i.test(
        k,
      ),
    ),
  )
}

export class Rpc {
  private child: ChildProcessWithoutNullStreams
  private pending = new Map<
    number,
    { threadTarget?: string; deleting: boolean; acpSessionTarget?: boolean; resolve: (v: Frame) => void; reject: (e: Error) => void }
  >()
  failure?: 'timeout' | 'process_exited'
  receivedFrame = false
  get pid() { return this.child.pid }
  private serial = 0
  private ended = false
  constructor(
    bin: string,
    private acp: boolean,
    receive: (frame: Frame) => void,
    private lost: () => void,
    cwd: string,
    launchArgs?: string[],
    mcp?: import('./mcp.js').McpBridge,
    managedHome?: string,
    bundledEnv?: Record<string, string>,
    onBanner?: (line: string) => void,
    profileEnv?: Record<string, string>,
  ) {
    if (acp && !launchArgs) throw new Error()
    const args = launchArgs ?? ['app-server']
    if (managedHome) args.push('-c', 'cli_auth_credentials_store="file"', '-c', 'sqlite_home=' + JSON.stringify(managedHome))
    if (mcp && !acp)
      args.push(
        '-c',
        'mcp_servers.gugu={command=' +
          JSON.stringify(mcp.command) +
          ',args=' +
          JSON.stringify(mcp.args) +
          ',env_vars=["GUGU_PORT","GUGU_KEY"],env={ELECTRON_RUN_AS_NODE="1"}}',
      )
    const child = (this.child = spawn(bundledEnv ? process.execPath : bin, bundledEnv ? [bin, ...args] : args, {
      cwd,
      env: {
        ...cliEnv(), ...bundledEnv, ...profileEnv,
        ...(managedHome ? { CODEX_HOME: managedHome, CODEX_SQLITE_HOME: managedHome } : {}),
        ...(!acp && mcp ? { GUGU_PORT: mcp.env.GUGU_PORT, GUGU_KEY: mcp.env.GUGU_KEY } : {}),
      },
      windowsHide: true,
      shell: false,
    }))
    const frames = new Frames(!!bundledEnv, onBanner)
    child.stderr.resume()
    const exited = () => {
      if (!this.ended) this.failure = 'process_exited'
      this.close()
    }
    child.on('error', exited).on('exit', exited)
    child.stdin.on('error', this.close)
    child.stdout
      .on('error', this.close)
      .on('end', exited)
      .on('data', (chunk: Buffer) => {
        try {
          frames.push(chunk, (f) => {
            if (this.ended) return
            this.receivedFrame = true
            if (typeof f.method === 'string') return receive(f)
            if (typeof f.id !== 'number') return
            const p = this.pending.get(f.id)
            this.pending.delete(f.id)
            if (!p) return
            if (
              p.threadTarget &&
              object(f.error).code === -32600 &&
              object(f.error).message === 'thread ' + p.threadTarget + ' already has an active writer'
            )
              return p.reject(new WriterBusy())
            if (p.threadTarget && !p.deleting && object(f.error).code === -32600 &&
                object(f.error).message === 'thread not loaded: ' + p.threadTarget)
              return p.reject(new UnloadedThread())
            const missing = this.acp && (p.deleting || p.acpSessionTarget) ? object(f.error).code === -32002 : missingRollout(p.threadTarget, f.error)
            // 仅删除可幂等成功，恢复失败必须告知调用方。
            if (f.error && !(missing && p.deleting)) p.reject(missing ? new MissingHistory() : new Rejected(sanitizeErrorText(object(f.error).message), classifyRunFailure(f.error)))
            else p.resolve(object(f.result))
          })
        } catch {
          this.close()
        }
      })
  }
  write(frame: Frame) {
    if (this.ended || this.child.stdin.writableLength > limit) throw new Error()
    this.child.stdin.write(JSON.stringify(this.acp ? { jsonrpc: '2.0', ...frame } : frame) + '\n')
  }
  async call(method: string, params: Frame, timeout = 25000) {
    const id = ++this.serial
    // 可选额度查询超时只撤销该请求，不能关闭管理连接。
    const timer = setTimeout(method === 'account/rateLimits/read'
      ? () => this.pending.get(id)?.reject(new Error()) : () => {
        this.failure = 'timeout'
        this.close()
      }, timeout)
    try {
      return await new Promise<Frame>((resolve, reject) => {
        if (this.pending.size >= 32) return reject(new Error())
        const deleting = method === 'thread/delete' || method === 'session/delete'
        const acpSessionTarget = this.acp && (method === 'session/load' || method === 'session/resume')
        const threadTarget =
          !this.acp && (deleting || method === 'thread/resume' || method === 'thread/read') ? str(params.threadId) : undefined
        this.pending.set(id, { resolve, reject, threadTarget, deleting, acpSessionTarget })
        this.write({ id, method, params })
      })
    } finally {
      clearTimeout(timer)
      this.pending.delete(id)
    }
  }
  close = () => {
    if (this.ended) return
    this.ended = true
    this.child.stdin.destroy()
    this.child.kill()
    if (this.child.exitCode === null && !this.child.signalCode)
      setTimeout(() => {
        if (this.child.exitCode === null && !this.child.signalCode) this.child.kill('SIGKILL')
      }, 2000).unref()
    for (const p of this.pending.values()) p.reject(new Error())
    this.pending.clear()
    this.lost()
  }
}
