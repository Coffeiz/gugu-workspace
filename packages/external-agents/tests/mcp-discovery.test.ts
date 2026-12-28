import { expect, it } from 'vitest'
import { connect } from 'node:net'
import { openMcp } from '../src/server/mcp.js'
import { bridgeInstructions, bridgeTools } from '../src/server/directory.js'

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

it('openMcp 在 initialize 响应中返回 instructions', async () => {
  const instructions = bridgeInstructions()
  const bridge = await openMcp({
    tools: bridgeTools(),
    instructions,
    project: (_name, value) => ({ text: JSON.stringify(value), isError: false }),
    call: async () => ({}),
  })
  try {
    const response = await rpc(Number(bridge.env.GUGU_PORT), bridge.env.GUGU_KEY, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18' },
    })
    expect((response.result as { instructions?: string }).instructions).toBe(instructions)
  } finally {
    bridge.close()
  }
})
