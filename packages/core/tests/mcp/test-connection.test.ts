import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { testMcp } from '../../src/mcp/desktop-connection.js'

import {describe,expect,it} from 'vitest'
import {filterMcpConnectionTools} from '../../src/mcp/test-connection.js'

describe('MCP 连接测试工具投影',()=>{
  it('只返回可加载工具名，遵循白名单并忽略无效声明',()=>{
    const tools=filterMcpConnectionTools([
      {name:'echo',inputSchema:{type:'object'}},
      {name:'private',inputSchema:{type:'object'}},
      {name:'bad_schema',inputSchema:{type:'string'}},
      {name:'bad-name',inputSchema:{type:'object'}},
      null,
    ],{maxTools:4,allowlist:['echo']})
    expect(tools).toEqual(['echo'])
  })

  it('有效工具超过单 server 限额时整体拒绝，不返回部分工具',()=>{
    expect(()=>filterMcpConnectionTools([
      {name:'one',inputSchema:{type:'object'}},
      {name:'two',inputSchema:{type:'object'}},
    ],{maxTools:1})).toThrow('MCP server 工具数量 2 超出单个 server 上限 1')
  })

  it('重复工具名只计一次，避免重复声明绕过数量约束',()=>{
    expect(filterMcpConnectionTools([
      {name:'echo',inputSchema:{type:'object'}},
      {name:'echo',inputSchema:{type:'object'}},
    ],{maxTools:1})).toEqual(['echo'])
  })
})

it('连接服务返回 401 时给出凭据诊断，并省略响应正文', async () => {
  const server = createServer((_request, response) => {
    response.writeHead(401, { 'content-type': 'text/plain' })
    response.end('合成的上游内部详情')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address() as AddressInfo
    const result = await testMcp({
      endpoint: `http://127.0.0.1:${address.port}/mcp/`,
      credential_slots: [],
      credential_values: {},
      timeout_seconds: 2,
      tool_allowlist: [],
    })
    expect(result).toMatchObject({ ok: false, errorKind: 'auth', tool_count: 0 })
    expect(!result.ok && result.error).toContain('拒绝了凭据')
    expect(!result.ok && result.error).not.toContain('合成的上游内部详情')
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
})
