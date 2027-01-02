import * as plugins from '../../src/server/drivers/acp/dsh/plugin.js'
import { verifyStorage } from '../../src/server/drivers/acp/dsh/storage.js'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, vi } from 'vitest'
import { migrateExternalAgents } from '../../../database/src/sqlite/external-agents.js'
import { Registry } from '../../src/server/store.js'
import { AcpProfiles } from '../../src/server/drivers/acp/profile.js'
import { migrateBindings } from '../../src/server/drivers/acp/migration.js'
import { authorizeAgy } from '../../src/server/drivers/acp/antigravity/index.js'
import { profileInstance } from '../../src/server/discovery/cache.js'
import { acpInstance } from '../../src/server/drivers/acp/instance.js'
import { legacyProfileIdentities, readLocalProfileIdentity } from '../../src/server/drivers/acp/local-profile.js'

it('未激活不启动登录，授权后重查身份，已有身份不重复打开浏览器', async () => {
  const signedOut = { stdout: '', stderr: 'Error: not signed in', code: 1 }
  const command = vi.fn().mockRejectedValueOnce(signedOut).mockRejectedValueOnce(signedOut)
    .mockResolvedValueOnce({ stdout: '', stderr: '' }).mockResolvedValue({ stdout: 'Signed in as sample', stderr: '' })
  await expect(authorizeAgy(command, false)).rejects.toThrow()
  expect(command).toHaveBeenCalledTimes(1)
  await authorizeAgy(command, true)
  await authorizeAgy(command, true)
  expect(command.mock.calls.map(([args]) => args.join(' '))).toEqual([
    'login --status', 'login --status', 'login', 'login --status', 'login --status',
  ])
})

it.each([
  Object.assign(new Error('timeout'), { killed: true, signal: 'SIGTERM', stderr: 'Not signed in' }),
  Object.assign(new Error('connection reset'), { code: 'ECONNRESET' }),
])('登录探测中断保留原错误且不启动授权，后续可恢复身份', async failure => {
  const command = vi.fn().mockRejectedValueOnce(failure)
    .mockResolvedValueOnce({ stdout: 'Signed in as sample', stderr: '' })
  await expect(authorizeAgy(command, true)).rejects.toBe(failure)
  await authorizeAgy(command, false)
  expect(command.mock.calls).toEqual([[['login', '--status']], [['login', '--status']]])
})

it('DSH 保留插件配置，最后覆盖会话路径，失败也回收临时配置', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gugu-profile-'))
  const profiles = new AcpProfiles(root)
  // 源码测试不依赖 dist，真实客户端使用构建后的独立插件。
  const plugin = vi.spyOn(plugins, 'copyPlugin').mockResolvedValue(join(root, 'storage.mjs'))
  let file = ''
  try {
    const args = ['--profile', 'acp', '--patch', 'plugin.yml']
    await expect(profiles.withStorage(args, async actual => {
      file = actual.at(-1)!
      expect(actual).toEqual([...args, '--patch', file])
      expect(JSON.parse(await readFile(file, 'utf8'))).toContainEqual({ id: 'session-persistence-jsonl', config: { root: profiles.sessions } })
      throw new Error('启动失败')
    })).rejects.toThrow('启动失败')
    await expect(profiles.withStorage(args, async () => true)).rejects.toThrow()
    await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' })
  } finally { plugin.mockRestore(); await rm(root, { recursive: true, force: true }) }
})

it.each(['antigravity', 'dsh'] as const)('%s 仅迁移当前账号同实例的已登记历史，保留原件、草稿和失败绑定', async driver => {
  const root = await mkdtemp(join(tmpdir(), 'gugu-migration-'))
  const db = new DatabaseSync(':memory:')
  try {
    migrateExternalAgents(db, 'apply')
    const store = new Registry(db, 'owner')
    const profiles = new AcpProfiles(join(root, 'managed'))
    const native = randomUUID()
    const row = { driver, instance: 'old', native, directory: 'personal', workspace: root, identity: 'i', title: '示例' }
    const bound = store.create(row)
    const missing = store.create({ ...row, native: randomUUID() })
    const draft = store.create({ ...row, native: 'draft:pending' }, 'pending')
    const other = new Registry(db, 'other')
    const foreign = other.create({ ...row, native: randomUUID() })
    const agy = driver === 'antigravity'
    const dir = agy ? ['.gemini', 'antigravity-cli', 'conversations'] : ['.dsh', 'sessions', 'project', native]
    const path = join(root, ...dir)
    await mkdir(path, { recursive: true })
    const name = agy ? native + '.db' : 'session.v4.jsonl.zstd'
    const dest = agy ? join(profiles.agy, ...dir, name) : join(profiles.sessions, 'project', native, name)
    if (agy) {
      const original = new DatabaseSync(join(path, name))
      original.exec('CREATE TABLE sample (id INTEGER); INSERT INTO sample VALUES (1)')
      original.close()
    } else await writeFile(join(path, name), 'sample')
    await writeFile(join(path, 'session.lock'), '')
    const migrate = (instance: string) => migrateBindings(store, driver, instance, 'new', profiles, root)
    await migrate('wrong')
    expect(store.get(bound.id).instance).toBe('old')
    await migrate('old')
    expect(store.get(bound.id)).toMatchObject({ instance: 'new', native, title: '示例' })
    expect(store.get(draft.id).instance).toBe('new')
    expect(store.get(missing.id).instance).toBe('old')
    expect(other.get(foreign.id).instance).toBe('old')
    if (agy) {
      const copy = new DatabaseSync(dest, { readOnly: true })
      expect(copy.prepare('SELECT id FROM sample').get()).toMatchObject({ id: 1 })
      copy.close()
    } else expect(await readFile(dest, 'utf8')).toBe('sample')
    await rm(dest)
    await migrate('old')
    await expect(readFile(dest)).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await readFile(join(path, name))).length).toBeGreaterThan(0)
  } finally {
    db.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('只接受实际挂载到专用目录的 JSONL 服务', () => {
  const root = join(tmpdir(), 'example')
  expect(() => verifyStorage({ persistenceId: JSON.stringify(['jsonl', root]) }, root)).not.toThrow()
  for (const store of [{}, { persistenceId: JSON.stringify(['sqlite', root]) },
    { persistenceId: JSON.stringify(['jsonl', tmpdir()]) }])
    expect(() => verifyStorage(store, root)).toThrow()
})

it('Antigravity 的登录、会话和激活标记按桌面账号分开', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gugu-accounts-'))
  try {
    const first = new AcpProfiles(join(root, 'first'))
    const other = new AcpProfiles(join(root, 'other'))
    const env = await first.environment()
    expect(env).toMatchObject({ HOME: first.agy, USERPROFILE: first.agy, GEMINI_HOME: join(first.agy, '.gemini'),
      AGY_ACP_FORCE_FILE_STORAGE: '1', AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' })
    await first.login.remember(true)
    expect(await other.login.ready()).toBe(false)
    expect(await new AcpProfiles(join(root, 'first')).login.ready()).toBe(true)
    expect((await other.environment()).HOME).not.toBe(env.HOME)
  } finally { await rm(root, { recursive: true, force: true }) }
})

it('本地配置目录身份不包含设备号，旧版候选只替换设备字段', async () => {
  const root = await mkdtemp(join(tmpdir(), 'gugu-local-profile-'))
  try {
    const info = await stat(root, { bigint: true })
    const identity = await readLocalProfileIdentity(root)
    expect(JSON.parse(identity)).toEqual(['local-v2', await realpath(root), String(info.ino), String(info.birthtimeNs)])
    expect(JSON.parse(legacyProfileIdentities(identity, ['16777229'])[0]!))
      .toEqual([await realpath(root), '16777229', String(info.ino), String(info.birthtimeNs)])
  } finally { await rm(root, { recursive: true, force: true }) }
})

it.each(['dsh', 'minimax'] as const)('%s 系统升级后按同目录 inode 迁移旧设备号绑定，保留其他实例和账号', async driver => {
  const db = new DatabaseSync(':memory:')
  try {
    migrateExternalAgents(db, 'apply')
    const store = new Registry(db, 'owner')
    const profiles = new AcpProfiles('/合成/acp', store)
    const path = '/合成/本地配置'
    const ino = '4242'
    const birthtime = '1700000000000000000'
    const currentIdentity = JSON.stringify(['local-v2', path, ino, birthtime])
    const currentStable = profileInstance(driver, currentIdentity, '')
    const currentInstance = driver === 'dsh' ? acpInstance('dsh', currentStable, profiles.sessions) : currentStable
    const legacyInstance = (device: string) => {
      const legacyIdentity = JSON.stringify([path, device, ino, birthtime])
      const stable = profileInstance(driver, legacyIdentity, '')
      return driver === 'dsh' ? acpInstance('dsh', stable, profiles.sessions) : stable
    }
    const create = (registry: Registry, native: string, identity: string, instance: string) => registry.create({
      driver, instance, native, directory: 'personal', workspace: path, identity, title: '示例',
    })
    const old = create(store, randomUUID(), '16777229.' + ino, legacyInstance('16777229'))
    const updated = create(store, randomUUID(), '16777234.' + ino, legacyInstance('16777234'))
    const other = create(store, randomUUID(), '999999.' + ino, 'other-instance')
    const foreignStore = new Registry(db, 'other')
    const foreign = create(foreignStore, randomUUID(), '16777229.' + ino, legacyInstance('16777229'))

    await profiles.reconcileLocalProfile(driver, {
      identity: currentIdentity, profile: '', binary: '/bin/example', instance: currentInstance,
    })
    expect(store.get(old.id).instance).toBe(currentInstance)
    expect(store.get(updated.id).instance).toBe(currentInstance)
    expect(store.get(other.id).instance).toBe('other-instance')
    expect(foreignStore.get(foreign.id).instance).toBe(legacyInstance('16777229'))
  } finally {
    db.close()
  }
})
