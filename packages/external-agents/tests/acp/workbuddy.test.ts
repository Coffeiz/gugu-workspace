import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it, vi } from 'vitest'
import { Discovery, Missing } from '../../src/server/discovery/index.js'
import { ConnectionManager } from '../../src/server/connection-manager.js'
import { acpProviders } from '../../src/server/drivers/acp/providers.js'
import { activation } from '../../src/server/drivers/acp/activation.js'

// 用真实子进程记录启动与请求方法，隔离本机账号，覆盖刷新、重启、过期和重复点击。
it('WorkBuddy 先检测安装，显式登录后才能自动连接，过期不弹窗', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gugu-acp-'))
  const bin = join(root, 'client.cjs')
  const log = join(root, 'calls')
  const provider = acpProviders.workbuddy
  const manager = () => new ConnectionManager('workbuddy', () => {})
  let current = manager()
  const calls = async () => (await readFile(log, 'utf8')).trim().split('\n')
  try {
    await writeFile(log, '')
    await writeFile(bin, `
      const fs = require('node:fs')
      const record = method => fs.appendFileSync(__dirname + '/calls', method + '\\n')
      record('start')
      if (process.argv.includes('--version')) { console.log('1.2.3'); process.exit(0) }
      const account = __dirname + '/login'
      require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
        const { id, method } = JSON.parse(line)
        record(method)
        if (method === 'authenticate') fs.writeFileSync(account, '')
        const result = method === 'initialize' ? { protocolVersion: 1, agentCapabilities: { loadSession: true } }
          : fs.existsSync(account) ? { userInfo: { userId: 'sample' } } : {}
        console.log(JSON.stringify({ id, result }))
      })
    `)
    const binary = vi.spyOn(Discovery.prototype, 'resolve').mockRejectedValue(new Missing())
    vi.spyOn(provider, 'bundledEnv').mockResolvedValue({})
    const isolated = activation(root)
    vi.spyOn(provider.activation!, 'ready').mockImplementation(isolated.ready)
    vi.spyOn(provider.activation!, 'remember').mockImplementation(isolated.remember)
    expect((await current.get()).status.state).toBe('not_installed')
    binary.mockResolvedValue(bin)
    expect((await current.get(true)).status.state).toBe('installed')
    expect((await current.get(true, true)).status.state).toBe('installed')
    expect(await readFile(log, 'utf8')).toBe('')
    const login = () => current.get(true, false, true)
    const [first, duplicate] = await Promise.all([login(), login()])
    expect(first.status.state).toBe('available')
    expect(first).toBe(duplicate)
    current.close()
    current = manager()
    expect((await current.get()).instance).toBe(first.instance)
    await rm(join(root, 'login'))
    expect((await current.get(true)).status.state).toBe('needs_login')
    const before = await calls()
    expect(before.filter(m => m === 'authenticate')).toHaveLength(1)
    await current.get(true)
    expect(await calls()).toEqual(before)
    expect((await login()).status.state).toBe('available')
  } finally {
    current.close()
    vi.restoreAllMocks()
    await rm(root, { recursive: true, force: true })
  }
}, 15000)

it.each([
  ['version', 'failed', 'error'],
  ['startup', 'process_exited', 'error'],
  ['handshake', 'rejected', 'error'],
  ['login', 'authorization_required', 'needs_login'],
] as const)('WorkBuddy 将 %s 阶段失败返回设置页并上报脱敏字段', async (stage, reason, state) => {
  const root = await mkdtemp(join(tmpdir(), 'gugu-workbuddy-'))
  const bin = join(root, 'client.cjs')
  const report = vi.fn()
  const manager = new ConnectionManager('workbuddy', () => {}, undefined, undefined, undefined, undefined, report)
  try {
    await writeFile(bin, `
      const stage = ${JSON.stringify(stage)}
      if (process.argv.includes('--version')) {
        if (stage === 'version') process.exit(1)
        console.log('1.2.3')
        process.exit(0)
      }
      if (stage === 'startup') process.exit(1)
      require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
        const { id, method } = JSON.parse(line)
        const result = method === 'initialize' ? { protocolVersion: 1, agentCapabilities: { loadSession: true } } : {}
        const rejected = stage === 'handshake' || method === 'authenticate'
        console.log(JSON.stringify(rejected
          ? { id, error: { code: -32000, message: '本机私有路径与上游登录信息' } }
          : { id, result }))
      })
    `)
    vi.spyOn(Discovery.prototype, 'resolve').mockResolvedValue(bin)
    const provider = acpProviders.workbuddy
    vi.spyOn(provider, 'bundledEnv').mockResolvedValue({})
    vi.spyOn(provider.activation!, 'remember').mockImplementation(activation(root).remember)
    const snapshot = await manager.get(true, false, true)
    expect(snapshot.status).toMatchObject({ state, failureStage: stage })
    expect(report).toHaveBeenCalledExactlyOnceWith({
      driver: 'workbuddy', stage, reason, elapsedMs: expect.any(Number), interactive: true,
    })
  } finally {
    manager.close()
    vi.restoreAllMocks()
    await rm(root, { recursive: true, force: true })
  }
})
