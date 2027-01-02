import { expect, it } from 'vitest'
import { createToolRegistry } from '@gugu/agent/tools/registry'
import { createImSendFileTool, createScheduledSendFileTool } from '@gugu/agent/tools/files/send-file'
import { normalizePersistentArtifact } from '@gugu/agent/context/history/attachment-refs'
import { createPresentFileTool } from '../../../src/files/agent-tools.js'

const identity = {ownerId:'owner-a',sessionId:'1',runId:'run'}
const scope = {identity,roundId:'round',signal:new AbortController().signal,resolution:null,
  async execute(): Promise<never> { throw Error('不执行系统命令') }}
const path = '/personal/a.pdf'
const url = 'https://example.test/image.png'
const items = [{attach_id:'first'}, {path}, {url}, {attach_id:'first'}, {attach_id:'last'}]
const call = {name:'send_item',id:'c',input:{items}}

it('IM 按序发送，部分失败和未知状态逐项保留，去重且恢复只读',async()=>{
  const sent:string[] = []
  const receipts = new Map<string,'sent'|'failed'|'unknown'>()
  const tool = createImSendFileTool({allowFilePath:true,allowRemoteImage:true,
    async send(input) {
      expect(input.identity).toEqual(identity)
      const source = input.filePath ?? input.attachId ?? input.url!
      sent.push(source)
      const status = source === path ? 'failed' : source === url ? 'unknown' : 'sent'
      receipts.set(source,status)
      return status
    },
    async recover(input) {return receipts.get(input.filePath ?? input.attachId ?? input.url!) ?? 'unknown'},
  })
  const registry = createToolRegistry({tools:[tool],authorize:async id=>id.ownerId===identity.ownerId})
  const response = await registry.tools.dispatch(call,scope)
  expect(response).toMatchObject({kind:'completed',mutated:true,value:{delivery_status:'partial',count:2,results:[
    {index:1,status:'sent'},{index:2,status:'failed'},{index:3,status:'unknown'},
    {index:4,status:'duplicate',duplicate_of:1},{index:5,status:'sent'},
  ]}})
  expect(response).not.toHaveProperty('artifact')
  expect(await registry.tools.reconcile(call,{...identity,roundId:'round'})).toEqual(response)
  expect(await registry.tools.dispatch(call,{...scope,identity:{...identity,ownerId:'other'}})).toMatchObject({successful:false})
  expect(sent).toEqual(['first',path,url,'last'])
})

it('未授权来源、混用顶层参数及越界批次在首项发送前拒绝',async()=>{
  let sent=0
  const tool=createImSendFileTool({async send(){sent++;return 'sent'},async recover(){return 'unknown'}})
  const registry=createToolRegistry({tools:[tool],authorize:async()=>true})
  const one={attach_id:'first'}
  expect(tool.validate({items:Array(10).fill(one)}).success).toBe(true)
  for(const input of [{items:[]},{items:Array(11).fill(one)},{items:[one],...one},{items:[one,{path}]},
    {items:[one,{url}]},{items:[{path,...one}]},{items:[{}]}]){
    expect(await registry.tools.dispatch({...call,input},scope)).toMatchObject({successful:false})
  }
  expect(sent).toBe(0)
})

it('定时任务混合附件仅保存通过校验的稳定引用，准备成功不表示送达',async()=>{
  const tool=createScheduledSendFileTool(async (_,source)=>source.key==='path'
    ? {file_path:source.value,name:'a',ext:'pdf',size_bytes:1}
    : source.value==='last'?{error:'附件已失效'}:{attach_id:source.value,name:'b',ext:'pdf',size_bytes:1},{
    async open(){return {status:200,headers:{'content-type':'image/png'},body:(async function*(){yield Buffer.from('image')})(),async cancel(){}}},
    async stage(){return {attach_id:'remote',img_width:null,img_height:null}},
  })
  const registry=createToolRegistry({tools:[tool],authorize:async()=>true})
  const result=await registry.tools.dispatch(call,scope)
  expect(result).toMatchObject({kind:'completed',mutated:true,value:{delivery_status:'partial',count:3}})
  if(result.kind!=='completed')throw Error('未返回回执')
  expect(normalizePersistentArtifact(result.artifact)).toMatchObject({kind:'prepared_files',files:[
    {attach_id:'first'},{file_path:path},{attach_id:'remote'},
  ]})
  expect(()=>normalizePersistentArtifact({kind:'prepared_files',files:[{file_path:'/personal/../escape'}]})).toThrow()
})

it('普通聊天卡片兼容路径数组，批量失败保留已授权卡片',async()=>{
  const tool=createPresentFileTool({async resolve(_,selector,_signal,context) {
    expect(context.batch).toBe(true)
    if(selector.kind==='folder'||selector.item!==path)return {error:'未授权'}
    return {file:{referenceId:'drop-synthetic',name:'a',ext:'pdf',surface:'desktop'}}
  }},'send_item')
  expect(tool.validate({path:[path]}).success).toBe(true)
  const registry=createToolRegistry({tools:[tool],authorize:async()=>true})
  expect(await registry.tools.dispatch({...call,input:{items:[{path},{path:'/personal/b.pdf'}]}},scope))
    .toMatchObject({successful:true,value:{count:1,delivery_status:'partial'},artifact:{kind:'object_cards',cards:[{name:'a.pdf'}]}})
})

it('投递异常不暴露原始信息，取消后不再调用下一项', async () => {
  const controller = new AbortController()
  const sent: string[] = []
  const tool = createImSendFileTool({
    async send({ attachId }) {
      sent.push(attachId!)
      if (attachId === 'first') throw Error('synthetic-secret')
      if (attachId === 'cancel') controller.abort()
      return 'sent'
    },
    async recover() { return 'unknown' },
  })
  const input = {items:[{attach_id:'first'},{attach_id:'first'}]}
  const result = await tool.execute(input,scope,{...call,input})
  expect(result).toMatchObject({value:{delivery_status:'unknown',count:0}})
  expect(JSON.stringify(result)).not.toContain('synthetic-secret')
  const cancel = {items:[{attach_id:'cancel'},{attach_id:'last'}]}
  await expect(tool.execute(cancel,{...scope,signal:controller.signal},{...call,input:cancel})).rejects.toThrow()
  expect(sent).toEqual(['first','cancel'])
})

it('IM 下载目录简称与完整路径共用去重键，非法路径不参与预检、投递或恢复', async () => {
  const sent: string[] = [], read: string[] = [], checked: string[][] = []
  const canonical = '/personal/download/示例.md'
  const tool = createImSendFileTool({
    allowFilePath: true, allowHostAbsolutePath: true,
    async prepareBatch(paths) { checked.push(paths); return { async check() { return undefined } } },
    async send(item) { sent.push(item.filePath ?? item.attachId!); return 'sent' },
    async recover(item) { read.push(item.filePath ?? item.attachId!); return 'sent' },
  })
  const registry = createToolRegistry({ tools: [tool], authorize: async () => true })
  const mixed = { ...call, input: { items: [
    { path: '下载/示例.md' }, { path: '/tmp/example.gif' }, { attach_id: 'attached' },
    { path: 'download/示例.md' }, { path: canonical }, { path: '下载/../其他.md' }, { path: 'unknown/a.md' },
  ] } }
  const response = await registry.tools.dispatch(mixed, scope)
  expect(response).toMatchObject({ successful: true, value: { count: 3, delivery_status: 'partial', results: [
    { status: 'sent' }, { status: 'sent' }, { status: 'sent' },
    { index: 4, status: 'duplicate', duplicate_of: 1 }, { index: 5, status: 'duplicate', duplicate_of: 1 },
    { index: 6, status: 'failed' }, { index: 7, status: 'failed' },
  ] } })
  expect(await registry.tools.reconcile(mixed, { ...identity, roundId: 'round' })).toEqual(response)
  expect(checked).toEqual([[canonical, '/tmp/example.gif']])
  expect(sent).toEqual([canonical, '/tmp/example.gif', 'attached'])
  expect(read).toEqual(sent)
  for (const path of ['下载/示例.md', 'download/示例.md', canonical]) {
    expect(await registry.tools.dispatch({ ...call, input: { path } }, scope)).toMatchObject({ successful: true })
    expect(sent.at(-1)).toBe(canonical)
  }
  for (const path of ['下载/', '下载/../a', 'download/..\\a', 'a.md', '下载//a', '下载/\u202ea']) {
    expect(tool.validate({ path }).success).toBe(false)
  }
})

it('受限 IM 不获得路径权限，定时任务和卡片只处理合法的下载目录路径', async () => {
  const input = { items: [{ path: '下载/说明.md' }, { path: 'other/说明.md' }] }
  const restricted = createImSendFileTool({ async send() { return 'sent' }, async recover() { return 'unknown' } })
  expect(restricted.validate(input).success).toBe(false)
  const opened: string[] = []
  const cards = createPresentFileTool({ async resolve(_, selector) {
    if (selector.kind === 'folder') return { error: '不是文件夹' }
    opened.push(selector.item)
    return { file: { name: '说明', ext: 'md', referenceId: 'drop-file', surface: 'desktop' } }
  } }, 'send_item')
  const scheduled = createScheduledSendFileTool(async (_, source) => {
    opened.push(source.value)
    return { file_path: source.value, name: '说明', ext: 'md', size_bytes: 1 }
  }, { async open() { throw Error() }, async stage() { throw Error() } })
  for (const tool of [scheduled, cards]) {
    const registry = createToolRegistry({ tools: [tool], authorize: async () => true })
    expect(await registry.tools.dispatch({ ...call, input }, scope)).toMatchObject({
      successful: true, value: { delivery_status: 'partial', count: 1, results: [{ index: 1 }, { index: 2, status: 'failed' }] },
    })
  }
  expect(opened).toEqual(['/personal/download/说明.md', '/personal/download/说明.md'])
})

it('同文件明确失败后允许下一项发送，结果未知时阻止重复投递，身份不进入回执', async () => {
  const sent: string[] = []
  const tool = createImSendFileTool({ allowFilePath: true,
    async resolveSendPath(path, owner) {
      expect(owner).toEqual(identity)
      return { path, identity: 'internal-' + path.at(-1) }
    },
    async send({ filePath }) {
      sent.push(filePath!)
      return sent.length === 1 ? 'failed' : sent.length === 2 ? 'sent' : 'unknown'
    },
    async recover() { return 'unknown' },
  })
  const input = { items: ['a1', 'b1', 'c1', 'a2', 'b2'].map(name => ({ path: '/personal/' + name })) }
  const result = await tool.execute(input, scope, { ...call, input })
  expect(result).toMatchObject({ value: { count: 1, results: [
    { status: 'failed' }, { status: 'sent' }, { status: 'duplicate', duplicate_of: 2 },
    { status: 'unknown' }, { status: 'duplicate', duplicate_of: 4 },
  ] } })
  expect(sent).toEqual(['/personal/a1', '/personal/b1', '/personal/a2'])
  expect(JSON.stringify(result)).not.toContain('internal-')
})
