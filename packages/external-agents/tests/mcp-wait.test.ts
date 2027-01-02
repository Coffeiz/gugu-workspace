import { connect } from 'node:net'
import { expect, it } from 'vitest'
import { openMcp } from '../src/server/mcp.js'
import { bridgeTools } from '../src/server/directory.js'

it.each(['断开', '取消'])('MCP %s释放在线等待，保留目标运行', async (mode) => {
  const entered = Promise.withResolvers<void>()
  const aborted = Promise.withResolvers<void>()
  const bridge = await openMcp({
    tools: bridgeTools(),
    project: () => ({ text: '', isError: false }),
    async call(_name, _args, _id, signal) {
      signal!.addEventListener('abort', () => aborted.resolve(), { once: true })
      entered.resolve()
      await aborted.promise
      return {}
    },
  })
  const socket = connect(Number(bridge.env.GUGU_PORT), '127.0.0.1')
  try {
    const send = (frame: unknown) => socket.write(JSON.stringify(frame) + '\n')
    send({ method: 'attach', key: bridge.env.GUGU_KEY })
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'gugu_call_tool', arguments: { tool_name: 'agent_wait', arguments: {} } },
    })
    await entered.promise
    if (mode === '断开') socket.destroy()
    else send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } })
    await expect(aborted.promise).resolves.toBeUndefined()
  } finally {
    socket.destroy()
    bridge.close()
  }
})
