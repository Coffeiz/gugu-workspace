import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'kysely'
import { expect, it } from 'vitest'
import { initializeSqlite, openSqliteRuntime } from '@gugu/core/data'
import { admitDesktopImEvent, prepareDesktopImEvent } from '@gugu/agent-host/sessions/im'
import { createSqliteAgentAdmission } from '@gugu/agent-host/sqlite/admission'
import { createDesktopAttachmentTools } from '../src/main/modules/agent/tools/attachment-tools.js'

it('桌面 IM 文件预检不占位，平台超时和回执写入失败后重开数据库不重复外发', async () => {
  const root = await mkdtemp(join(tmpdir(), 'delivery-recovery-'))
  const path = join(root, 'test.db')
  try {
    await initializeSqlite(path)
    let { runtime, ownerId } = await openSqliteRuntime(path)
    try {
      const connection = { platform: 'telegram', connectionId: 'a'.repeat(64) }
      await admitDesktopImEvent(runtime.db, ownerId, { ...connection, eventKey: 'event-1', sealedEvent: 'AQ==' })
      const event = await prepareDesktopImEvent(runtime.db, ownerId, connection)
      if (!event) throw Error('未创建测试会话')
      const { identity } = await createSqliteAgentAdmission(runtime.db).prepare(ownerId, {
        session_id: event.sessionId, message: '测试', client_message_id: event.clientId,
      })
      const scope = { identity, roundId: 'round', signal: AbortSignal.timeout(10000), resolution: null,
        async execute(): Promise<never> { throw Error('不执行命令') } }
      const sent: string[] = []
      let version = 1
      let readable = false
      let authorized = true
      const create = () => createDesktopAttachmentTools({
        db: runtime.db, imPlatform: 'telegram', interactive: false, allowFilePath: true, groupChat: false, workspaceBinding: null,
        authorize: async () => authorized, authorizeGroupImTool: async () => false,
        prepareBatch: async () => ({ check: async () => undefined }), attachmentScope: async () => 'session',
        resolveOwnedAttachment: async () => null, digest: () => '',
        async hostRequest(method, params) {
          if (method === 'agent.files.sendIdentity') {
            const name = String(params.path).split('/').at(-1)!
            const revision = createHash('sha256').update(name + version).digest('hex')
            return readable ? { path: params.path, identity: name, file: { revision,
              size: name === 'empty' ? 0 : name === 'large' ? 50_000_001 : 1 } } : null
          }
          if (method !== 'agent.im.sendAttachment') throw Error('非预期请求')
          sent.push(String(params.filePath ?? params.url))
          if (params.filePath === '/personal/timeout') throw new DOMException('超时', 'TimeoutError')
          return params.filePath === '/personal/rejected' ? 'rejected' : 'accepted'
        },
      }).sendFile!
      let tool = create()
      const call = (name: string) => ({ name: 'send_item', id: name, input: {
        items: [{ path: '/personal/' + name }, { path: '/personal/' + name }],
      } })
      const run = (name: string) => tool.execute(call(name).input, scope, call(name))
      const absent = { status: 'failed', message: expect.stringContaining('文件不存在或不可访问') }
      expect(await run('ok')).toMatchObject({ value: { results: [absent, absent] } })
      expect(sent).toEqual([])
      readable = true
      expect(await run('ok')).toMatchObject({ value: { count: 1 } })
      const denied = { status: 'failed', message: expect.stringContaining('平台拒绝') }
      expect(await run('rejected')).toMatchObject({ value: { results: [denied, denied] } })
      expect(await run('rejected')).toMatchObject({ value: { results: [{ status: 'failed' }, { status: 'failed' }] } })
      expect(sent).toEqual(['/personal/ok', '/personal/rejected'])
      const uncertain = { value: { count: 0, delivery_status: 'unknown',
        results: [{ status: 'unknown' }, { status: 'duplicate', duplicate_of: 1 }] } }
      expect(await run('timeout')).toMatchObject(uncertain)
      await sql`CREATE TEMP TRIGGER lose_receipt BEFORE UPDATE ON desktop_im_notices
        BEGIN SELECT RAISE(ABORT, '模拟写入中断'); END`.execute(runtime.db)
      expect(await run('lost')).toMatchObject(uncertain)
      const single = { id: 'single', name: 'send_item', input: { path: '/personal/single' } }
      expect(await tool.execute(single.input, scope, single)).toEqual({ kind: 'unknown' })
      await runtime.close()
      // 新进程只能使用持久数据，不能依赖旧工具实例或进程内防重集合。
      const recovered = execFileSync(process.execPath, ['--input-type=module', '-e', `
        import { openSqliteRuntime } from '@gugu/core/data'
        import { desktopImAttachmentDelivery } from '@gugu/core/host/im'
        const { runtime } = await openSqliteRuntime(process.argv[1])
        try {
          const states = []
          for (const name of ['ok', 'timeout', 'lost', 'single']) {
            const receipt = await desktopImAttachmentDelivery(runtime.db, JSON.parse(process.argv[2]), '/personal/' + name, 'begin',
              { roundId: 'round', toolCallId: name })
            states.push(receipt?.state)
          }
          process.stdout.write(JSON.stringify(states))
        } finally { await runtime.close() }
      `, path, JSON.stringify(identity)], { encoding: 'utf8' })
      expect(JSON.parse(recovered)).toEqual(['accepted', 'unknown', 'unknown', 'unknown'])
      runtime = (await openSqliteRuntime(path)).runtime
      tool = create()
      for (const name of ['timeout', 'lost']) {
        expect(await tool.reconcile!(call(name).input, { ...identity, roundId: 'round' }, call(name))).toMatchObject(uncertain)
        expect(await run(name)).toMatchObject(uncertain)
      }
      const send = (path: string, id: string) => tool.execute({ path }, scope, { name: 'send_item', id, input: { path } })
      expect(await send('/personal/empty', 'zero')).toMatchObject({ value: { error_code: 'file_empty' } })
      expect(await send('/personal/large', 'large')).toMatchObject({ value: { error_code: 'file_too_large' } })
      readable = false
      expect(await run('timeout')).toMatchObject(uncertain)
      expect(await run('ok')).toMatchObject({ value: { count: 1 } })
      authorized = false
      expect(await run('ok')).toMatchObject({ successful: false })
      expect(sent).toEqual(['/personal/ok', '/personal/rejected', '/personal/timeout', '/personal/lost', '/personal/single'])
      authorized = readable = true
      // 独立调用可重新投递，包括同一轮已成功、已失败和结果未知的文件。
      expect(await send('/personal/ok', 'second')).toMatchObject({ value: { count: 1 } })
      expect(await send('/personal/rejected', 'retry')).toMatchObject({ value: { count: 0, error_code: 'platform_rejected' } })
      expect(await send('/personal/timeout', 'explicit')).toEqual({ kind: 'unknown' })
      expect(sent).toHaveLength(8)
      await Promise.all([send('/personal/new', 'concurrent'), send('/personal/new', 'concurrent')])
      expect(sent).toHaveLength(9)
      version++
      expect(await send('/personal/ok', 'second')).toMatchObject({ successful: true })
      expect(sent).toHaveLength(9)
      expect(await send('/personal/ok', 'edited')).toMatchObject({ successful: true })
      expect(sent).toHaveLength(10)
      const url = 'https://example.com/synthetic.png'
      const mixed = { name: 'send_item', id: 'mixed', input: { items: [{ url }, { path: '/personal/ok' }, { url }] } }
      const result = await tool.execute(mixed.input, scope, mixed)
      expect(result).toMatchObject({ value: { count: 2, results: [
        { status: 'sent' }, { status: 'sent' }, { status: 'duplicate', duplicate_of: 1 },
      ] } })
      expect(await create().reconcile!(mixed.input, { ...identity, roundId: scope.roundId }, mixed)).toEqual(result)
      expect(await create().execute(mixed.input, scope, mixed)).toEqual(result)
      expect(sent.slice(10)).toEqual([url, '/personal/ok'])
      expect(await create().execute(mixed.input, scope, { ...mixed, id: 'repeat' })).toEqual(result)
      expect(sent.slice(12)).toEqual([url, '/personal/ok'])
      expect(await tool.reconcile!(call('timeout').input, { ...identity, roundId: 'round' }, call('timeout'))).toMatchObject(uncertain)
    } finally { await runtime.close() }
  } finally { await rm(root, { recursive: true, force: true }) }
})
