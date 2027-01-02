import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createAgentToolRegistry } from '../../../../src/modules/agent/tools/registry.js'
import { createWebScheduledAttachmentResources } from '../../../../src/modules/scheduled-tasks/delivery/files.js'

test('send_item 实际 Host adapter 读取 owner 文件，阻断越界路径和失效 lease 暂存', { skip: process.platform !== 'linux' && 'Host 文件树使用 Linux 授权目录端口' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'gugu-agent-send-file-'))
  const ownerId = randomUUID(), identity = { ownerId, sessionId: '9', runId: 'send-file-run' }
  const relativePath = `${ownerId}/个人文件/report.txt`
  let leaseCurrent = true, staged = 0
  try {
    await mkdir(join(root, ownerId, '个人文件'), { recursive: true })
    await writeFile(join(root, relativePath), 'safe', 'utf8')
    const resources = createWebScheduledAttachmentResources(root,
      async () => { throw new Error('此用例不读取聊天附件') }, {
        open: async () => ({ status: 200, headers: { 'content-type': 'image/png' },
          body: (async function* () { yield new Uint8Array([1, 2, 3]) })(), async cancel() {} }),
        async stage(owner, input) {
          assert.equal(owner, ownerId)
          assert.equal(input.name, '图片')
          assert.equal(input.ext, 'png')
          assert.equal(Buffer.from(await readFile(input.path)).toString('hex'), '010203')
          staged++
          return { attach_id: `staged-${staged}`, name: input.name, ext: input.ext, mime: input.mime, size: 3, kind: 'image', duration: null, qq_face: null, img_width: 1, img_height: 1 }
        },
      }, { query: async () => ({ rows: [] }) } as never)
    const registry = createAgentToolRegistry({ core: {} as never, sendFile: resources.toolForRun(async () => leaseCurrent),
      authorize: async (current, name) => current.ownerId === ownerId && name === 'send_item' })
    const scope = { identity, roundId: 'round', signal: new AbortController().signal, resolution: null,
      execute: async () => { throw new Error('不允许执行宿主 Shell') } }

    const file = await registry.tools.dispatch({ id: 'file', name: 'send_item', input: { path: '/personal/report.txt' } }, scope)
    assert.equal(file.kind, 'completed')
    if (file.kind === 'completed') {
      assert.equal(file.successful, true, JSON.stringify(file))
      assert.deepEqual(file.artifact, { file_path: '/personal/report.txt', name: 'report', ext: 'txt', size_bytes: 4 })
    }

    const escaped = await registry.tools.dispatch({ id: 'unsafe', name: 'send_item', input: { path: '/personal/../outside.txt' } }, scope)
    assert.equal(escaped.kind, 'completed')
    if (escaped.kind === 'completed') {
      assert.equal(escaped.successful, false)
      assert.equal((escaped.value as { error?: unknown }).error, 'tool_input_invalid')
    }

    leaseCurrent = false
    const revoked = await registry.tools.dispatch({ id: 'revoked', name: 'send_item', input: { items: [{ path: '/personal/report.txt' }] } }, scope)
    assert.ok(revoked.kind === 'completed' && !revoked.successful && !revoked.artifact)
    const stale = await registry.tools.dispatch({ id: 'stale', name: 'send_item', input: { url: 'https://images.example/safe.png' } }, scope)
    assert.equal(stale.kind, 'completed')
    if (stale.kind === 'completed') assert.equal(stale.successful, false)
    assert.equal(staged, 0)

    leaseCurrent = true
    const current = await registry.tools.dispatch({ id: 'current', name: 'send_item', input: { url: 'https://images.example/safe.png' } }, scope)
    assert.equal(current.kind, 'completed', JSON.stringify({ current, staged }))
    if (current.kind === 'completed') {
      assert.equal(current.successful, true)
      assert.deepEqual(current.artifact, { attach_id: 'staged-1', name: '图片', ext: 'png', size_bytes: 3,
        kind: 'image', img_width: 1, img_height: 1 })
    }
    assert.equal(staged, 1)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('定时批量准备逐项复查租约，失效后不再读取附件', async () => {
  const identity = { ownerId: randomUUID(), sessionId: '1', runId: 'batch' }
  const opened: string[] = []
  const resources = createWebScheduledAttachmentResources('', async (owner, id) => {
    assert.equal(owner, identity.ownerId)
    opened.push(id)
    return { fileName: 'a.txt', ext: 'txt', size: 1, handle: { async close() {} } as import('node:fs/promises').FileHandle }
  }, { async open() { throw Error('不访问网络') }, async stage() { throw Error('不暂存') } }, {} as never)
  const tool = resources.toolForRun(async () => opened.length === 0)
  const registry = createAgentToolRegistry({ core: {} as never, sendFile: tool, authorize: async () => true })
  const input = { items: [{ attach_id: 'a' }, { attach_id: 'b' }] }
  const response = await registry.tools.dispatch({ id: 'batch', name: 'send_item', input }, {
    identity, roundId: 'r', signal: new AbortController().signal, resolution: null,
    execute: async () => { throw Error('不执行命令') },
  })
  assert.deepEqual(opened, ['a'])
  assert.ok(response.kind === 'completed' && response.successful)
  assert.equal((response.value as {delivery_status:string}).delivery_status, 'partial')
  assert.deepEqual(response.artifact, {kind:'prepared_files',files:[{attach_id:'a',name:'a',ext:'txt',size_bytes:1}]})
})
