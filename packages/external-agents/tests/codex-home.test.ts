import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { CodexHome, importRollout, LoginRequired, RecheckRequired } from '../src/server/codex-home.js'
import { fingerprint } from '../src/server/drivers/native.js'
import type { Binding } from '../src/server/store.js'

const { call } = vi.hoisted(() => ({ call: vi.fn() }))
vi.mock('../src/server/rpc.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/server/rpc.js')>(),
  Rpc: class {
    constructor(...args: unknown[]) { this.home = args[7] }
    home: unknown
    call(method: string, params: unknown) { return call(this.home, method, params) }
    write() {}
    close() {}
  },
}))

let root: string
afterEach(async () => {
  vi.unstubAllEnvs()
  call.mockReset()
  if (root) await rm(root, { recursive: true, force: true })
})

async function fixture() {
  root = await realpath(await mkdtemp(join(tmpdir(), 'gugu-home-')))
  const source = join(root, 'native')
  vi.stubEnv('CODEX_HOME', source)
  const native = randomUUID()
  const instance = fingerprint(JSON.stringify(['codex', 'cli', 'test@example.org']))
  const binding = { native, instance, driver: 'codex', workspace: root } as Binding
  const file = join('sessions', '2026', '01', '01', 'rollout-test-' + native + '.jsonl')
  await mkdir(join(source, 'sessions', '2026', '01', '01'), { recursive: true })
  await writeFile(join(source, file), '测试历史')
  await writeFile(join(source, 'auth.json'), '{}')
  await writeFile(join(source, 'config.toml'), 'model="example"')
  const thread = { id: native, cwd: root, path: join(source, file) }
  const homes = () => new CodexHome(join(root, 'private'), () => [binding, { ...binding, instance: 'other', native: randomUUID() }])
  return { source, file, thread, binding, homes }
}

it('只迁移本账号绑定，重建分页索引失败可重试，删除后不再次导入，登录与配置变更使预热失效', async () => {
  const { source, file, thread, homes } = await fixture()
  const claims = { 'https://api.openai.com/auth': { chatgpt_account_id: 'example' } }
  let interrupted = true
  let reads = 0
  call.mockImplementation(async (home, method, params) => {
    if (method === 'account/read') return { account: { email: 'test@example.org' } }
    if (method === 'getAuthStatus') return { authToken: '.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.' }
    if (method === 'thread/read') {
      expect(home).toBeUndefined()
      expect(params.threadId).toBe(thread.id)
      reads++
      return { thread }
    }
    if (method === 'thread/resume') {
      expect(home).toBeTruthy()
      if (interrupted) throw new Error('中断')
      return { thread: { ...thread, path: join(home, file) } }
    }
    return {}
  })
  const home = homes()
  await expect(home.prepare('cli')).rejects.toThrow('中断')
  interrupted = false
  const launch = await home.prepare('cli')
  expect(await readFile(join(launch.home, file), 'utf8')).toBe('测试历史')
  await expect(readFile(join(launch.home, 'auth.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  await rm(join(launch.home, file))
  await writeFile(join(source, 'config.toml'), 'model="updated"')
  await expect(home.verify(launch.stamp)).rejects.toThrow(RecheckRequired)
  home.close()
  const next = homes()
  const updated = await next.prepare('cli')
  expect(await readFile(join(updated.home, 'config.toml'), 'utf8')).toBe('model="updated"')
  expect(reads).toBe(1)
  await expect(readFile(join(updated.home, file))).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readFile(join(source, file), 'utf8')).toBe('测试历史')
  await rm(join(source, 'auth.json'))
  await expect(next.verify(updated.stamp)).rejects.toThrow(RecheckRequired)
  next.close()
})

it('拒绝线程、目录或来源路径错配的历史', async () => {
  const { binding, source, thread } = await fixture()
  const stage = join(root, 'stage')
  for (const patch of [{ id: randomUUID() }, { cwd: source }, { path: join(source, 'auth.json') }])
    await expect(importRollout(source, stage, binding, { ...thread, ...patch })).rejects.toThrow()
})

it('Codex 账号探测只有明确返回空账号才提示登录', async () => {
  const { homes } = await fixture()
  const home = homes()
  try {
    call.mockImplementation(async (_home, method) => {
      if (method === 'account/read') return { account: { email: 'test@example.org' } }
      return {}
    })
    await expect(home.prepare('codex')).rejects.not.toBeInstanceOf(LoginRequired)
    call.mockImplementation(async (_home, method) => method === 'account/read' ? { account: null } : {})
    await expect(home.prepare('codex')).rejects.toBeInstanceOf(LoginRequired)
  } finally {
    home.close()
  }
})
