import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'kysely'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dataContext } from '../../src/contracts/index.js'
import { initializeSqlite, openSqliteRuntime } from '../../src/data/sqlite.js'
import type { AgentUsagePort } from '../../src/runtime/agent-tools-index.js'
import { createOwnerToolRegistry } from '../../src/runtime/agent-tools-owner.js'
import { withSessionDecisions } from '../../src/sessions/decisions.js'
import { renameDesktopAgentSession } from '../../src/sessions/desktop.js'
import { createSqlAgentSessionDirectoryReader } from '../../src/sessions/session-tools.js'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function setupSqlite() {
  const folder = await mkdtemp(join(tmpdir(), 'gugu-usage-rename-'))
  cleanups.push(() => rm(folder, { recursive: true, force: true }))
  const filename = join(folder, 'core.db')
  await initializeSqlite(filename)
  const { runtime: core, ownerId } = await openSqliteRuntime(filename)
  cleanups.push(() => core.close())
  const user = dataContext(ownerId).ownerId.replaceAll('-', '')
  return { core, ownerId, user }
}

describe('agent_usage 注册边界与宿主可选注入', () => {
  it('未注入 agentUsage（模拟 web-host）时不注册 agent_usage', async () => {
    const { core, ownerId } = await setupSqlite()
    const registry = createOwnerToolRegistry({
      core,
      authorize: async () => true,
    })
    const caps = await registry.capabilities({ ownerId, sessionId: '1', runId: 'r1' })
    expect(caps.some(tool => tool.name === 'agent_usage')).toBe(false)
  })

  it('注入 agentUsage 时注册 agent_usage 且返回真实余额', async () => {
    const { core, ownerId } = await setupSqlite()
    const agentUsage: AgentUsagePort = {
      drivers: async () => ['dsh'],
      read: async () => ({
        items: [{
          driver: 'dsh',
          status: 'ok',
          usage: { type: 'balance', wallets: [{ currency: 'USD', balance: 3.5, bonus: false }] },
        }],
      }),
    }
    const registry = createOwnerToolRegistry({
      core,
      agentUsage,
      authorize: async () => true,
    })
    const identity = { ownerId, sessionId: '1', runId: 'r1' }
    const caps = await registry.capabilities(identity)
    expect(caps.some(tool => tool.name === 'agent_usage')).toBe(true)
    const result = await registry.tools.dispatch(
      { id: 'c1', name: 'agent_usage', input: { driver: 'dsh' } },
      { identity, roundId: 'rd1', signal: new AbortController().signal, resolution: null, execute: vi.fn() },
    )
    expect(result.kind).toBe('completed')
    if (result.kind === 'completed') {
      expect(result.successful).toBe(true)
      expect(result.value).toEqual({
        items: [{
          driver: 'dsh',
          status: 'ok',
          usage: { type: 'balance', wallets: [{ currency: 'USD', balance: 3.5, bonus: false }] },
        }],
      })
    }
  })
})

describe('session_set rename 安全边界与 title_sync 回传', () => {
  it('内置 web 会话可改名，IM 来源内置会话被 SQL 拒绝改名', async () => {
    const { core, ownerId, user } = await setupSqlite()
    const web = await sql<{ id: number }>`
      INSERT INTO agent_sessions(user_id, title, title_locked, summary, source, context_epoch, baseline_message_seq, last_message_seq, execution_state, pending_message_count, created_at, updated_at)
      VALUES(${user}, '旧标题', 0, '', 'web', 1, 0, 0, 'idle', 0, '2026-12-30 21:00:00', '2026-12-30 21:00:00') RETURNING id`.execute(core.db)
    const im = await sql<{ id: number }>`
      INSERT INTO agent_sessions(user_id, title, title_locked, summary, source, context_epoch, baseline_message_seq, last_message_seq, execution_state, pending_message_count, created_at, updated_at)
      VALUES(${user}, 'IM 旧标题', 0, '', 'qq', 1, 0, 0, 'idle', 0, '2026-12-30 21:00:00', '2026-12-30 21:00:00') RETURNING id`.execute(core.db)
    const webId = Number(web.rows[0]!.id)
    const imId = Number(im.rows[0]!.id)

    const renamed = await core.db.transaction().execute(tx => renameDesktopAgentSession(tx, ownerId, webId, '新标题'))
    expect(renamed.title).toBe('新标题')

    await expect(
      core.db.transaction().execute(tx => renameDesktopAgentSession(tx, ownerId, imId, '不允许改名')),
    ).rejects.toThrow()
  })

  it('agent_list capabilities.rename 对 web 会话为 true、对 IM 会话为 false，外部会话改名回传 title_sync', async () => {
    const { core, ownerId, user } = await setupSqlite()
    const web = await sql<{ id: number }>`
      INSERT INTO agent_sessions(user_id, title, title_locked, summary, source, context_epoch, baseline_message_seq, last_message_seq, execution_state, pending_message_count, created_at, updated_at)
      VALUES(${user}, '桌面会话', 0, '', 'web', 1, 0, 0, 'idle', 0, '2026-12-30 21:00:00', '2026-12-30 21:00:00') RETURNING id`.execute(core.db)
    const im = await sql<{ id: number }>`
      INSERT INTO agent_sessions(user_id, title, title_locked, summary, source, context_epoch, baseline_message_seq, last_message_seq, execution_state, pending_message_count, created_at, updated_at)
      VALUES(${user}, 'QQ 会话', 0, '', 'qq', 1, 0, 0, 'idle', 0, '2026-12-30 21:00:00', '2026-12-30 21:00:00') RETURNING id`.execute(core.db)
    const webId = Number(web.rows[0]!.id)
    const imId = Number(im.rows[0]!.id)

    const externalId = 2147483648
    const base = createSqlAgentSessionDirectoryReader(core.db, 'sqlite')
    const baseWithExternal = {
      ...base,
      async target(identity: { ownerId: string }, id: number, signal: AbortSignal) {
        if (id === externalId) return { session_id: externalId, title: '外部旧标题', source: 'antigravity' }
        return base.target?.(identity as Parameters<NonNullable<typeof base.target>>[0], id, signal) ?? null
      },
    }
    const external = vi.fn(async (_name: string, input: Record<string, unknown>) => {
      if (input.expected) {
        return { session_id: externalId, title: input.title, title_sync: 'local', changed: true }
      }
      return { version: 'v1', summary: '将会话 #2147483648 重命名为「外部新标题」' }
    })
    const port = withSessionDecisions(baseWithExternal, {
      db: core.db,
      backend: 'sqlite',
      enabled: true,
      automaticEnabled: false,
      baseline: async () => false,
      confirm: {
        gate: {
          prepare: async () => ({
            ok: true,
            value: {
              interactionId: 'int-1',
              toolCallId: 'call-ext',
              kind: 'confirmation',
              title: '确认改名',
              body: '确认重命名',
              expiresAt: Date.now() + 60_000,
              options: [],
            },
          }),
          verify: async () => ({
            ok: true,
            value: { intentId: 'i1', operationId: 'o1', interactionId: 'int-1', receiptId: 'r1' },
          }),
        } as never,
        claim: async () => true,
      },
      submit: async () => {},
      external,
    })

    const signal = new AbortController().signal
    const list = await port.list({ ownerId, sessionId: String(webId), runId: 'r1' }, { limit: 10 }, signal)
    expect(list.find(row => row.session_id === webId)?.capabilities?.rename).toBe(true)
    expect(list.find(row => row.session_id === imId)?.capabilities?.rename).toBe(false)

    // IM 会话经 configure rename 也被拒绝
    const imRes = await port.configure!(
      { action: 'rename', session_id: imId, title: '试图改 IM' },
      { identity: { ownerId, sessionId: String(webId), runId: 'r1' }, roundId: 'rd1', signal, resolution: null, execute: vi.fn() },
      { id: 'call-im', name: 'session_set', input: {} },
    )
    expect(imRes.kind === 'completed' && imRes.successful).toBe(false)

    // 外部会话改名首次触发确认门
    const waiting = await port.configure!(
      { action: 'rename', session_id: externalId, title: '外部新标题' },
      { identity: { ownerId, sessionId: String(webId), runId: 'r1' }, roundId: 'rd2', signal, resolution: null, execute: vi.fn() },
      { id: 'call-ext', name: 'session_set', input: {} },
    )
    expect(waiting.kind).toBe('waiting')

    // 确认后回传 title_sync: 'local'
    const extRes = await port.configure!(
      { action: 'rename', session_id: externalId, title: '外部新标题' },
      {
        identity: { ownerId, sessionId: String(webId), runId: 'r1' },
        roundId: 'rd2',
        signal,
        resolution: { interactionId: 'int-1', receiptId: 'rcpt-1', status: 'confirmed', value: {} },
        execute: vi.fn(),
      },
      { id: 'call-ext', name: 'session_set', input: {} },
    )
    expect(extRes.kind).toBe('completed')
    if (extRes.kind === 'completed') {
      expect(extRes.successful).toBe(true)
      expect(extRes.value).toEqual({
        session_id: externalId,
        title: '外部新标题',
        title_sync: 'local',
        changed: true,
      })
    }
  })
})
