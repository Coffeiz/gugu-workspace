import { searchGrantedTools } from '../../agent/src/tools/meta/tools.js'
import { projectToolResult } from '../../agent/src/providers/tool-result-format.js'
import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { openMcp } from '../src/server/mcp.js'
import { DatabaseSync } from 'node:sqlite'
import { migrateExternalAgents } from '../../database/src/sqlite/external-agents.js'
import { ExternalService } from '../src/server/index.js'
import { Registry } from '../src/server/store.js'
import { ExternalDirectory, bridgeInstructions, bridgeTools } from '../src/server/directory.js'

function rpc(port: number, key: string, message: Record<string, unknown>) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const socket = connect(port, '127.0.0.1')
    let buffer = ''
    socket.on('error', reject)
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      const idx = buffer.indexOf('\n')
      if (idx === -1) return
      const payload = JSON.parse(buffer.slice(0, idx)) as Record<string, unknown>
      socket.destroy()
      resolve(payload)
    })
    socket.on('connect', () => {
      socket.write(JSON.stringify({ method: 'attach', key }) + '\n')
      socket.write(JSON.stringify(message) + '\n')
    })
  })
}

it('bridgeTools 保持两个元工具，描述低于 1024 字符且覆盖全部协作与模块能力', () => {
  const tools = bridgeTools()
  expect(tools.map(t => t.name)).toEqual(['gugu_search_tools', 'gugu_call_tool'])
  for (const tool of tools) {
    expect(tool.description.length).toBeGreaterThan(0)
    expect(tool.description.length).toBeLessThan(1024)
  }
  const search = tools[0]!
  for (const name of ['agent_list', 'agent_create', 'agent_read', 'agent_respond', 'agent_send', 'agent_wait', 'agent_cancel', 'agent_set']) {
    expect(search.description).toContain(name)
  }
  expect(search.inputSchema.properties).toHaveProperty('view')
  expect(bridgeInstructions()).toContain('agent_wait')
})

it('MCP 初始化指引按需发现智能视图，两种入口均返回共享指南全文', async () => {
  const smartView = readFileSync(new URL('../../core/resources/prompts/smart_view.md', import.meta.url), 'utf8').trim()
  const db = new DatabaseSync(':memory:')
  migrateExternalAgents(db, 'apply')
  const store = new Registry(db, 'owner')
  store.setMcp('codex', true)
  const { id } = store.create({ driver:'codex', instance:'test', native:'example', directory:'personal',
    workspace:'test', identity:'i', title:'测试' })
  store.advance(store.record(id, 'one', 'digest')!, 'running', 1)
  const service = new ExternalService(store, async()=>({ path:'test', identity:'i' }), ()=>{})
  service.connected = ()=>true
  const directory = new ExternalDirectory(store,service,{
    smartView, check(){}, catalog:()=>[], merge:()=>[], search:()=>[], parse:(_,input)=>input,
    resolve:()=>({name:'',args:{}}), call:async()=>{ throw new Error('指南不应调用业务工具') },
    project:(_,value)=>({ text:JSON.stringify(value), isError:false }),
  })
  const access = directory.access(id)!
  const bridge = await openMcp(access)
  const request = (method:string,params:Record<string,unknown>)=>rpc(Number(bridge.env.GUGU_PORT), bridge.env.GUGU_KEY,
    {jsonrpc:'2.0',id:1,method,params})
  try {
    const uri = 'gugu://skills/smart_view'
    const init = await request('initialize',{ protocolVersion:'2025-06-18' })
    expect(init.result).toMatchObject({instructions:access.instructions,capabilities:{resources:{}}})
    expect(access.instructions).toContain(uri)
    expect(access.instructions).not.toContain(smartView)
    const read = await request('resources/read',{uri})
    expect(read.result).toMatchObject({contents:[{uri,text:smartView}]})
    await expect(access.call('gugu_search_tools',{module:'smart_view',view:'guide'},'guide'))
      .resolves.toEqual({module:'smart_view',guide:smartView})
  } finally {
    bridge.close()
    directory.close()
    db.close()
  }
})

it('外部客户端使用 name 回报时仍经过目录授权，歧义名称不执行', async () => {
  const calls: unknown[] = []
  const bridge = await openMcp({
    tools: bridgeTools(),
    call: async (name, input) => {
      calls.push({ name, input })
      return { code:'denied', error: '未获授权' }
    },
    project: (name, value) => ({ text: name, isError: Boolean((value as { error?: string }).error) }),
  })
  const args = { target: 'session:42', message: '测试回报', if_busy: 'queue' }
  const invoke = (fields: Record<string, unknown>) => rpc(Number(bridge.env.GUGU_PORT), bridge.env.GUGU_KEY, {
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'gugu_call_tool', arguments: { ...fields, arguments: args } },
  })
  try {
    const expected = { content: [{ type: 'text', text: 'agent_send' }], isError: true, structuredContent: {code:'denied', message:'agent_send'} }
    expect((await invoke({ name: 'agent_send' })).result).toEqual(expected)
    expect((await invoke({ tool_name: 'agent_send' })).result).toEqual(expected)
    expect((await invoke({ name: 'agent_send', tool_name: 'agent_set' })).result).toMatchObject({isError:true, structuredContent:{code:'tool_input_invalid'}})
    expect((await invoke({ name: 42 })).result).toMatchObject({isError:true, structuredContent:{code:'tool_input_invalid'}})
    const call = { name: 'gugu_call_tool', input: { tool_name: 'agent_send', arguments: args } }
    expect(calls).toEqual([call, call])
  } finally {
    bridge.close()
  }
})

it('合法 MCP 调用的异常返回安全工具错误，非法协议参数保留 RPC 错误', async () => {
  const bridge = await openMcp({
    tools: bridgeTools(),
    call: async () => { throw new Error('合成私密信息') },
    project: projectToolResult,
  })
  const invoke = (args: unknown) => rpc(Number(bridge.env.GUGU_PORT), bridge.env.GUGU_KEY, {
    jsonrpc:'2.0', id:1, method:'tools/call', params:{name:'gugu_search_tools',arguments:args},
  })
  try {
    const result = await invoke({query:'合成查询内容'})
    expect(result).toMatchObject({result:{isError:true,structuredContent:{code:'tool_execution_failed'}}})
    expect(result).toMatchObject({ result: { content: [{ text: expect.stringContaining('[code]tool_execution_failed') }] } })
    expect(JSON.stringify(result)).not.toMatch(/合成私密信息|合成查询内容/)
    expect(await invoke([])).toMatchObject({error:{code:-32602}})
  } finally { bridge.close() }
})

it('外部检索空结果在文本和结构化回执一致，授权变化后相同查询立即命中', async () => {
  const tools = [{ name: 'weather', description: '天气', inputSchema: { type: 'object' } }]
  let granted = false
  const bridge = await openMcp({
    tools: bridgeTools(),
    call: async (_, input) => searchGrantedTools(granted ? tools : [], input),
    project: projectToolResult,
  })
  const query = () => rpc(Number(bridge.env.GUGU_PORT), bridge.env.GUGU_KEY, {
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'gugu_search_tools', arguments: { query: 'weather' } },
  })
  try {
    const { result } = await query() as { result: { content: [{ text: string }], structuredContent: unknown } }
    expect(result.structuredContent).toMatchObject({ results: [], status: 'no_match', next_action: expect.any(String) })
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent)
    granted = true
    expect(await query()).toMatchObject({ result: { structuredContent: { results: [{ name: 'weather' }] } } })
    granted = false
    expect(await query()).toMatchObject({ result: { structuredContent: result.structuredContent } })
  } finally { bridge.close() }
})
