import { DiscoveryCache } from './discovery/cache.js'
import { createHash, randomUUID } from 'node:crypto'
import { chmod, copyFile, lstat, mkdir, readFile, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { validNativeId } from './catalog.js'
import { MissingHistory, object, Rpc, str, type Frame } from './rpc.js'
import type { Binding } from './store.js'

export class LoginRequired extends Error {}
// 配置或凭据版本变化要求重新取证，不能据此判定已经退出登录。
export class RecheckRequired extends Error {}
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const optional = (e: unknown) => {
  if (object(e).code !== 'ENOENT') throw e
  return undefined
}
export async function initializeCodex(rpc: Rpc) {
  await rpc.call('initialize', {
    clientInfo: { name: 'gugu', version: '2.0.0' }, capabilities: { experimentalApi: true },
  })
  rpc.write({ method: 'initialized' })
}

// 只读取当前账号已登记的原生线程。原件不移动，首次发布目录后不再从原生端补回已删除的历史。
export async function importRollout(source: string, stage: string, binding: Pick<Binding, 'native' | 'workspace'>, thread: Frame) {
  const id = binding.native
  if (!validNativeId(id) || thread.id !== id || !str(thread.cwd) ||
      resolve(str(thread.cwd)) !== resolve(binding.workspace) || !str(thread.path)) throw new Error()
  const path = await realpath(str(thread.path))
  const name = relative(source, path).replaceAll('\\', '/')
  if (!/^(sessions\/\d{4}\/\d{2}\/\d{2}|archived_sessions)\/rollout-[^/]+\.jsonl$/.test(name) ||
      !name.endsWith('-' + id + '.jsonl')) throw new Error()
  const target = join(stage, name)
  const before = await stat(path)
  if (!before.isFile() || !before.size) throw new Error()
  await mkdir(dirname(target), { recursive: true, mode: 0o700 })
  await copyFile(path, target)
  await chmod(target, 0o600)
  const after = await stat(path)
  if (after.ino !== before.ino || after.size !== before.size || after.mtimeMs !== before.mtimeMs ||
      (await stat(target)).size !== before.size) throw new Error()
  return name
}

async function configure(source: string, home: string) {
  // 配置仅单向同步，避免 CLI 自动写入信任设置时修改原件。
  for (const name of ['config.toml', 'AGENTS.md', 'AGENTS.override.md']) {
    const target = join(home, name)
    const data = await readFile(join(source, name)).catch(optional)
    const existing = await lstat(target).catch(optional)
    if (existing && !existing.isFile()) throw new Error()
    if (!data) {
      if (existing) await rm(target)
      continue
    }
    if (existing && data.equals(await readFile(target))) continue
    const temp = target + '.' + randomUUID()
    try {
      await writeFile(temp, data, { flag: 'wx', mode: 0o600 })
      await rename(temp, target)
    } finally {
      await rm(temp, { force: true })
    }
  }
  for (const name of ['skills', 'rules', 'prompts', 'agents']) {
    const from = join(source, name)
    const to = join(home, name)
    const existing = await lstat(to).catch(optional)
    const target = await realpath(from).catch(optional)
    if (existing?.isSymbolicLink()) {
      if (target && target === await realpath(to).catch(optional)) continue
      await rm(to)
    } else if (existing) continue
    if (target && (await stat(target)).isDirectory())
      await symlink(from, to, process.platform === 'win32' ? 'junction' : 'dir')
  }
}

export type CodexLogin = { accessToken: string; chatgptAccountId: string; chatgptPlanType: string | null }
type Launch = { home: string; scope: string; login: CodexLogin; stamp: string; instance: string }

// 原生进程只负责认证和旧历史只读导入。执行进程经标准输入接收短期凭据，不接收刷新令牌。
export class CodexHome {
  private closed = false
  private source?: Rpc
  private indexer?: Rpc
  private pending?: { bin: string; refresh: boolean; task: Promise<Launch> }
  private cached?: { bin: string; launch: Launch }
  private expiry?: NodeJS.Timeout
  constructor(private root: string, private bindings: () => Binding[],
    private discovery = new DiscoveryCache(join(root, '.discovery'),
      (id, key) => bindings().some(b => b.driver === id && b.instance === key))) {}

  close() {
    this.closed = true
    clearTimeout(this.expiry)
    this.cached = undefined
    this.source?.close()
    this.indexer?.close()
  }

  private async stamp(source: string) {
    const revisions = await Promise.all(['auth.json', 'config.toml'].map(async name => {
      const s = await stat(join(source, name)).catch(optional)
      return s && [s.ino, s.mtimeMs, s.size]
    }))
    return digest(JSON.stringify([source, revisions]))
  }

  async verify(stamp: string) {
    if (this.closed || stamp !== await this.stamp(await this.origin())) throw new RecheckRequired()
  }

  private origin() {
    return realpath(process.env.CODEX_HOME || join(homedir(), '.codex'))
  }

  prepare(bin: string, refresh = false): Promise<Launch> {
    if (this.closed) throw new Error()
    const current = this.pending
    if (current) {
      if (current.bin === bin && (!refresh || current.refresh)) return current.task
      return current.task.then((): Promise<Launch> => this.prepare(bin, refresh))
    }
    const task = this.acquire(bin, refresh).finally(() => { this.pending = undefined })
    this.pending = { bin, refresh, task }
    return task
  }

  private async acquire(bin: string, refresh: boolean) {
    const cached = this.cached
    if (!refresh && cached?.bin === bin && cached.launch.stamp === await this.stamp(await this.origin())) {
      if (this.closed) throw new Error()
      return cached.launch
    }
    clearTimeout(this.expiry)
    this.cached = undefined
    const launch = await this.load(bin, refresh)
    if (this.closed) throw new Error()
    // 同一轮预热和执行共享短期登录。退出、凭据变化、主动刷新或超时后重新向 CLI 获取。
    this.cached = { bin, launch }
    this.expiry = setTimeout(() => { this.cached = undefined }, 90_000)
    this.expiry.unref()
    return launch
  }

  // 只复制 rollout 时，分页历史仍为空。由独立进程在最终路径重建索引，关闭后才交给业务连接。
  private async indexImported(bin: string, home: string, login: CodexLogin, instance: string) {
    const marker = join(home, '.gugu-import.json')
    const data = await readFile(marker, 'utf8').catch(optional)
    if (data === undefined) return
    const pending: unknown = JSON.parse(data)
    if (!Array.isArray(pending) || !pending.every(id => typeof id === 'string' && validNativeId(id))) throw new Error()
    const bindings = this.bindings().filter(b => b.instance === instance && b.driver === 'codex')
    const client = this.indexer = new Rpc(bin, false, () => {}, () => {}, homedir(), undefined, undefined, home)
    try {
      await initializeCodex(client)
      await client.call('account/login/start', { type: 'chatgptAuthTokens', ...login })
      for (const id of pending) {
        const b = bindings.find(row => row.native === id)
        if (!b) continue
        const thread = object((await client.call('thread/resume', {
          threadId: id, excludeTurns: true, approvalPolicy: 'on-request', sandbox: 'read-only',
        })).thread)
        if (thread.id !== id || !str(thread.cwd) || resolve(str(thread.cwd)) !== resolve(b.workspace) ||
            !str(thread.path) || !relative(home, await realpath(str(thread.path))).replaceAll('\\', '/').startsWith('sessions/'))
          throw new Error()
        await client.call('thread/unsubscribe', { threadId: id })
      }
      await rm(marker)
    } finally {
      client.close()
      this.indexer = undefined
    }
  }

  private async load(bin: string, refresh: boolean): Promise<Launch> {
    const source = await this.origin()
    if (this.closed) throw new Error()
    const rpc = this.source = new Rpc(bin, false, () => {}, () => {}, homedir())
    try {
      await initializeCodex(rpc)
      const initial = await this.stamp(source)
      const { account: nativeAccount } = await rpc.call('account/read', { refreshToken: refresh })
      if (nativeAccount === null) throw new LoginRequired()
      const account = object(nativeAccount)
      const email = str(account.email)
      if (!email) throw new Error('Codex 账号探测未返回完整身份')
      const accessToken = str((await rpc.call('getAuthStatus', { includeToken: true, refreshToken: false })).authToken)
      if (!accessToken) throw new Error('Codex 账号探测未返回完整身份')
      // 账号来自原生 CLI，载荷仅用于填写 Codex 登录协议要求的工作区 ID。
      let claims: Frame
      try {
        claims = object(JSON.parse(Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString()))
      } catch { throw new Error('Codex 账号探测未返回有效身份') }
      const chatgptAccountId = str(object(claims['https://api.openai.com/auth']).chatgpt_account_id)
      if (!chatgptAccountId) throw new Error('Codex 账号探测未返回完整身份')
      const login = { accessToken, chatgptAccountId, chatgptPlanType: str(account.planType) || null }
      const scope = JSON.stringify([source, chatgptAccountId])
      const instance = this.discovery.instance('codex', bin, email, scope)
      const stamp = await this.stamp(source)
      if (!refresh && initial !== stamp) throw new RecheckRequired()
      const home = join(this.root, instance)
      await mkdir(this.root, { recursive: true, mode: 0o700 })
      if (await realpath(this.root) !== this.root || home === source) throw new Error()
      const existing = await lstat(home).catch(optional)
      if (existing) {
        if (!existing.isDirectory()) throw new Error()
        // 私有历史、数据库及锁不能通过旧链接指回原生目录。
        for (const name of ['sessions', 'archived_sessions', 'thread-writer-locks', 'sqlite']) {
          const entry = await lstat(join(home, name)).catch(optional)
          if (entry && !entry.isDirectory()) throw new Error()
        }
        await configure(source, home)
      } else {
        const stage = home + '.' + randomUUID()
        await mkdir(stage, { mode: 0o700 })
        try {
          const pending: string[] = []
          for (const b of this.bindings()) {
            if (b.driver !== 'codex' || b.instance !== instance || !validNativeId(b.native)) continue
            const result = await rpc.call('thread/read', { threadId: b.native, includeTurns: false }).catch(error => {
              if (!(error instanceof MissingHistory)) throw error
            })
            if (result && (await importRollout(source, stage, b, object(result.thread))).startsWith('sessions/'))
              pending.push(b.native)
          }
          if (pending.length) await writeFile(join(stage, '.gugu-import.json'), JSON.stringify(pending), { mode: 0o600 })
          await configure(source, stage)
          await this.verify(stamp)
          await rename(stage, home)
        } finally {
          await rm(stage, { force: true, recursive: true })
        }
      }
      await this.verify(stamp)
      await this.indexImported(bin, home, login, instance)
      await this.verify(stamp)
      return { home, login, stamp, instance, scope }
    } finally {
      rpc.close()
      this.source = undefined
    }
  }
}
