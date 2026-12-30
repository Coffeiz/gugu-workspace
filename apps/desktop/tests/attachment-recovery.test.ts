import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'kysely'
import { expect, it } from 'vitest'
import { initializeSqlite, openSqliteRuntime } from '@gugu/core/data'
import { admitDesktopImEvent, prepareDesktopImEvent } from '@gugu/core/host/im'
import { createSqliteAgentAdmission } from '@gugu/core/host/run'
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
      let readable = false
      let authorized = true
      const create = () => createDesktopAttachmentTools({
        db: runtime.db, interactive: false, allowFilePath: true, groupChat: false, workspaceBinding: null,
        authorize: async () => authorized, authorizeGroupImTool: async () => false,
        prepareBatch: async () => ({ check: async () => undefined }), attachmentScope: async () => 'session',
        resolveOwnedAttachment: async () => null, digest: () => '',
        async hostRequest(method, params) {
          if (method === 'agent.files.sendIdentity') return readable ? { path: params.path, identity: 'synthetic' } : null
          if (method !== 'agent.im.sendAttachment') throw Error('非预期请求')
          sent.push(String(params.filePath))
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
      expect(await run('rejected')).toMatchObject({ value: { results: [
        { message: expect.stringContaining('失败记录') }, { message: expect.stringContaining('失败记录') },
      ] } })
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
            const receipt = await desktopImAttachmentDelivery(runtime.db, JSON.parse(process.argv[2]), '/personal/' + name, 'begin')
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
      readable = false
      expect(await run('timeout')).toMatchObject(uncertain)
      expect(await run('ok')).toMatchObject({ value: { count: 1 } })
      authorized = false
      expect(await run('ok')).toMatchObject({ successful: false })
      expect(sent).toEqual(['/personal/ok', '/personal/rejected', '/personal/timeout', '/personal/lost', '/personal/single'])
    } finally { await runtime.close() }
  } finally { await rm(root, { recursive: true, force: true }) }
})
