import { projectImChoiceButtons } from '@gugu/gateway'
import { expect, it, vi } from 'vitest'
import { createDesktopAttachmentTools } from '../src/main/modules/agent/tools/attachment-tools.js'

import { createPresentFileTool } from '@gugu/core/tools'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'kysely'
import { initializeSqlite, openSqliteRuntime } from '@gugu/core/data'
import { createDesktopFileTools } from '../src/main/modules/agent/tools/file-tools.js'

vi.mock('@gugu/sandbox/desktop', () => ({
  desktopShellPlatform: () => ({ id: 'test', diagnostics: async () => ({}) }),
}))
vi.mock('@gugu/core/host/im', () => ({
  desktopImAttachmentDelivery: async (_db: unknown, _identity: unknown, source: string, action: string) =>
    source === 'draft' || action === 'read' ? null : { state: action === 'begin' ? 'new' : action },
}))

it('桌面 IM 批量不能越过单文件确认，成员不能借 items 读本机路径', async () => {
  const hostRequest = vi.fn(async (_method: string) => null)
  const authorizeHostFile = vi.fn(async () => ({ error: '单项拒绝' }))
  const { sendFile, memberSendFile } = createDesktopAttachmentTools({
    db: {} as never, interactive: false, allowFilePath: true, groupChat: true,
    authorize: async () => true, authorizeGroupImTool: async () => true,
    prepareBatch: async () => ({ check: async () => ({ error: '无访问授权' }) }),
    isHostFilePath: () => true, authorizeHostFile, sendItemConfirmation: {} as never,
    workspaceBinding: null, attachmentScope: async () => 'turn',
    resolveOwnedAttachment: async () => null, hostRequest, digest: () => '',
  })
  const scope = {
    identity: { ownerId: 'owner', sessionId: '1', runId: 'run' },
    roundId: 'r', signal: new AbortController().signal, resolution: null,
    async execute(): Promise<never> { throw Error('不执行命令') },
  }
  const single = { path: '/tmp/synthetic-file.txt' }
  const input = { items: [single] }
  const call = { id: 'batch', name: 'send_item', input }
  expect(memberSendFile!.validate(input).success).toBe(false)
  expect(await sendFile!.execute(input, scope, call)).toMatchObject({
    successful: false, value: { results: [{ status: 'failed' }] },
  })
  expect(authorizeHostFile).not.toHaveBeenCalled()
  await sendFile!.execute(single, scope, { ...call, input: single })
  expect(authorizeHostFile).toHaveBeenCalledOnce()
  expect(hostRequest.mock.calls.map(args => args[0])).toEqual(['agent.files.libraryFileReference', 'agent.files.libraryFileReference'])
})

it('桌面 IM 自动模式逐项投递，手动模式整批确认，授权绑定文件身份且不能重放', async () => {
  const root = await mkdtemp(join(tmpdir(), 'send-items-'))
  const database = join(root, 'test.db')
  await initializeSqlite(database)
  const { runtime, ownerId } = await openSqliteRuntime(database)
  try {
    const db = runtime.db
    const owner = ownerId.replaceAll('-', '')
    await sql`INSERT INTO agent_sessions (id,user_id,title,title_locked,summary,context_epoch,created_at,updated_at)
      VALUES (1,${owner},'合成会话',0,'',0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`.execute(db)
    await sql`INSERT INTO agent_run_checkpoints (user_id,session_id,run_id,version,sequence,status,phase,nonce,payload)
      VALUES (${owner},1,'run',1,1,'running','decision',X'00',X'00')`.execute(db)
    const scope = {
      identity: { ownerId, sessionId: '1', runId: 'run' },
      roundId: 'r', signal: new AbortController().signal, resolution: null,
      async execute(): Promise<never> { throw Error('不执行命令') },
    }
    const sent: Record<string, unknown>[] = []
    const prefs = { automaticMode: true, shellEnabled: true, dangerousEnabled: false }
    const common = {
      db, interactive: true, authorize: async () => true,
      digest: (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex'),
      async hostRequest(method: string, params: Record<string, unknown>) {
        if (method === 'agent.files.libraryFileReference' || method === 'agent.files.sendIdentity') return null
        if (method === 'agent.files.openFolder') return { error: '不是文件夹' }
        if (method === 'agent.files.present' && params.hostIdentity && params.referenceOnly)
          return { opened: true, name: '示例', ext: 'txt', referenceId: 'drop-synthetic' }
        if (method !== 'agent.im.sendAttachment') throw Error('非预期请求')
        sent.push(params)
        return 'accepted'
      },
    }
    const files = await createDesktopFileTools({
      ...common, authorizeWrite: async () => true, authorizeShell: async () => true,
      authorizeTrash: async () => false, readDesktopShellPreferences: async () => ({ ...prefs }),
      resolveReferencedFile: async () => null, moveShellTargetToTrash: async () => null,
    })
    const { sendFile } = createDesktopAttachmentTools({
      ...common, ...files, allowFilePath: true, groupChat: true, authorizeGroupImTool: async () => true,
      workspaceBinding: null, attachmentScope: async () => 'turn', resolveOwnedAttachment: async () => null,
    })
    const absent = { items: [{ path: '/personal/missing.txt' }, { path: '/personal/missing.txt' },
      { path: join(root, 'missing.txt') }] }
    const failure = { status: 'failed', message: expect.stringContaining('文件不存在或不可访问') }
    expect(await sendFile!.execute(absent, scope, { id: 'absent', name: 'send_item', input: absent }))
      .toMatchObject({ value: { count: 0, results: [failure, failure, failure] } })
    expect(sent).toHaveLength(0)
    const a = join(root, 'a.txt'), b = join(root, 'b.txt')
    await writeFile(a, 'a')
    await writeFile(b, 'b')
    const input = { items: [{ attach_id: 'attached' }, { path: a }, { path: b }, { attach_id: 'draft' }] }
    const call = { id: 'batch', name: 'send_item', input }
    expect(await sendFile!.execute(input, scope, call)).toMatchObject({ value: {
      count: 3, results: [{status:'sent'}, {status:'sent'}, {status:'sent'}, {status:'failed',message:expect.stringContaining('draft')}],
    } })
    expect(sent).toHaveLength(3)
    expect(sent[1]?.hostIdentity).toBeTruthy()
    const cards = createPresentFileTool(files.presentFile, 'send_item')
    for (const cardInput of [{ path: [a] }, { items: [{ path: a }] }]) {
      expect(await cards.execute(cardInput, scope, { ...call, input: cardInput })).toMatchObject({
        successful: true, artifact: { cards: [{ kind: 'file', referenceId: 'drop-synthetic' }] },
      })
    }
    sent.length = 0
    prefs.automaticMode = false
    const mixed = { items: [{ path: '下载/示例.md' }, { path: '资料/错误.md' }, { path: a }] }
    const pending = await sendFile!.execute(mixed, scope, { ...call, id: 'mixed', input: mixed })
    if (pending.kind !== 'waiting') throw Error('没有发起混合路径确认')
    const details = await db.transaction().execute(tx => files.sendItemConfirmation.describe(tx, scope.identity, pending.interaction))
    expect(details.body).toContain('/personal/download/示例.md')
    expect(details.body).toContain('/personal/下载/示例.md')
    expect(details.body).not.toContain('资料/错误.md')
    const waiting = await sendFile!.execute(input, scope, call)
    if (waiting.kind !== 'waiting') throw Error('没有发起合并确认')
    expect(sent).toHaveLength(0)
    const prompt = await db.transaction().execute(tx => files.sendItemConfirmation.describe(tx, scope.identity, waiting.interaction))
    expect(prompt.body).toContain(JSON.stringify(a))
    expect(prompt.body).toContain(JSON.stringify(b))
    const groupPrompt = projectImChoiceButtons({ kind: 'confirm', tool_name: 'send_item', body: prompt.body,
      options: [{ id: 'confirm', token: 'synthetic' }] }, true, true)
    expect(groupPrompt?.body).toBeTruthy()
    expect(groupPrompt?.body).not.toContain(root)
    const resolution = { interactionId: waiting.interaction.id, receiptId: 'receipt', status: 'confirmed' as const, value: null }
    await sql`UPDATE desktop_agent_confirmation_intents SET receipt_id='receipt' WHERE interaction_id=${resolution.interactionId}`.execute(db)
    const resume = () => sendFile!.execute(input, { ...scope, resolution }, call)
    expect(await sendFile!.execute(input, { ...scope, resolution: { ...resolution, status: 'cancelled' } }, call))
      .toMatchObject({ successful: false })
    prefs.shellEnabled = false
    expect(await resume()).toMatchObject({ successful: false })
    prefs.shellEnabled = true
    await rename(a, a + '.old')
    await writeFile(a, '替换')
    expect(await resume()).toMatchObject({ successful: false })
    expect(sent).toHaveLength(0)
    await rename(a + '.old', a)
    expect(await resume()).toMatchObject({ value: { count: 3 } })
    expect(await resume()).toMatchObject({ successful: false })
    expect(sent).toHaveLength(3)
    expect(await sendFile!.execute(input, scope, { ...call, id: 'cached' })).toMatchObject({ value: { count: 3 } })
  } finally {
    await runtime.close()
    await rm(root, { recursive: true, force: true })
  }
})
