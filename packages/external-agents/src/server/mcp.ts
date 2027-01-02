import { randomBytes } from 'node:crypto'
import { createServer, type Socket } from 'node:net'
import { Frames, object, str, type Frame } from './rpc.js'

const messages = {
  tool_input_invalid: '参数无效，请核对工具定义后再调用',
  tool_unavailable: '工具不可用，请重新查询授权目录',
  access_expired: '当前运行或授权已失效，请核对连接与会话状态',
  tool_execution_failed: '工具执行异常，请先核对执行结果，勿重复提交',
}
export class McpToolError extends Error {
  constructor(readonly code: keyof typeof messages) { super(messages[code]) }
}

function toolError(access: McpAccess, bridge: string, code: keyof typeof messages) {
  const structuredContent = { code, error: messages[code] }
  return { isError: true, structuredContent, content: [{ type: 'text', text: access.project(bridge, structuredContent).text }] }
}

export interface McpTool {
  name: string
  description: string
  inputSchema: Frame
}
export interface McpResource {
  uri: string
  name: string
  description?: string
  mimeType?: string
}
export interface McpAccess {
  project(name: string, value: unknown): { text: string; isError: boolean }
  tools: McpTool[]
  resources?: McpResource[]
  readResource?(uri: string): Promise<{ uri: string; mimeType?: string; text: string } | undefined>
  instructions?: string
  call(name: string, args: Frame, id: string, signal?: AbortSignal): Promise<unknown>
}
// 每轮独立的 stdio 桥，凭据仅通过环境传递。关闭连接时撤销本轮能力。
const relay =
  "const s=require('node:net').connect(Number(process.env.GUGU_PORT),'127.0.0.1',()=>{s.write(JSON.stringify({method:'attach',key:process.env.GUGU_KEY})+'\\n');process.stdin.pipe(s);s.pipe(process.stdout)});s.on('error',()=>process.exit(1));s.on('close',()=>process.exit())"
export async function openMcp(access: McpAccess) {
  const key = randomBytes(32).toString('hex')
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    const pending = new Map<unknown, AbortController>()
    socket.on('close', () => {
      sockets.delete(socket)
      for (const request of pending.values()) request.abort()
      pending.clear()
    })
    socket.on('error', () => socket.destroy())
    socket.setTimeout(5000, () => socket.destroy())
    let attached = false
    const frames = new Frames()
    socket.on('data', (chunk) => {
      try {
        frames.push(Buffer.from(chunk), (f) => {
          if (!attached) {
            if (f.method !== 'attach' || f.key !== key) throw new Error()
            attached = true
            socket.setTimeout(0)
            return
          }
          if (f.method === 'notifications/cancelled') {
            pending.get((f.params as Frame | undefined)?.requestId)?.abort()
            return
          }
          if (!('id' in f)) return
          if (pending.has(f.id)) throw new Error()
          const request = new AbortController()
          pending.set(f.id, request)
          const send = (data: Frame) => {
            if (!socket.destroyed) socket.write(JSON.stringify({ jsonrpc: '2.0', id: f.id, ...data }) + '\n')
          }
          void respond(access, f, request.signal).then(
            (result) => send({ result }),
            () => send({ error: { code: -32602, message: '请求参数或方法无效' } }),
          ).finally(() => pending.delete(f.id))
        })
      } catch {
        socket.destroy()
      }
    })
  })
  server.maxConnections = 8
  await new Promise<void>((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error()
  const env = { GUGU_KEY: key, GUGU_PORT: String(address.port), ELECTRON_RUN_AS_NODE: '1' }
  const command = process.execPath,
    args = ['-e', relay]
  return {
    env,
    command,
    args,
    close() {
      server.close()
      for (const socket of sockets) socket.destroy()
    },
  }
}
export type McpBridge = Awaited<ReturnType<typeof openMcp>>
async function respond(access: McpAccess, f: Frame, signal: AbortSignal) {
  const p = object(f.params)
  if (f.method === 'initialize')
    return {
      protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(str(p.protocolVersion))
        ? p.protocolVersion
        : '2025-06-18',
      capabilities: {
        tools: {},
        ...(access.resources?.length ? { resources: {} } : {}),
      },
      serverInfo: { name: 'gugu', version: '1.0.0' },
      ...(access.instructions ? { instructions: access.instructions } : {}),
    }
  if (f.method === 'ping') return {}
  if (f.method === 'tools/list') return { tools: access.tools }
  if (f.method === 'resources/list') return { resources: access.resources ?? [] }
  if (f.method === 'resources/read') {
    const uri = str(p.uri)
    if (!uri || !access.resources?.some((r) => r.uri === uri) || !access.readResource) throw new Error()
    const content = await access.readResource(uri)
    if (!content) throw new Error()
    return { contents: [content] }
  }
  if (f.method !== 'tools/call' || !access.tools.some((t) => t.name === p.name)) throw new Error()
  if (p.arguments != null && (typeof p.arguments !== 'object' || Array.isArray(p.arguments))) throw new Error()
  try {
    return await callTool(access, f, signal, p)
  } catch (error) {
    // 已识别的工具调用只返回固定诊断，绝不透传异常或请求参数。
    return toolError(access, str(p.name), error instanceof McpToolError ? error.code : 'tool_execution_failed')
  }
}

async function callTool(access: McpAccess, f: Frame, signal: AbortSignal, p: Frame) {
  const input = object(p.arguments)
  // 部分 ACP 客户端沿用 MCP 的 name 字段。只归一化外层名称，业务参数和权限仍由目录校验。
  if (p.name === 'gugu_call_tool' && Object.hasOwn(input, 'name')) {
    if (Object.hasOwn(input, 'tool_name') || typeof input.name !== 'string') return toolError(access, 'gugu_call_tool', 'tool_input_invalid')
    input.tool_name = input.name
    delete input.name
  }
  const value = await access.call(str(p.name), input, String(f.id), signal)
  // 只有通过目录、原名、参数和授权校验后才使用业务原名。发现结果保留可解析的 Schema。
  const discovery = p.name === 'gugu_search_tools'
  if (!discovery && input.tool_name === 'view_media' && object(value).image) {
    const image = object(object(value).image)
    const mimeType = str(image.mimeType)
    const data = str(image.data)
    if (!mimeType.startsWith('image/') || !data) throw new Error()
    const { text, isError } = access.project('view_media', { mime_type: mimeType })
    return { content: [{ type: 'text', text }, { type: 'image', mimeType, data }], isError }
  }
  const fields = object(value)
  const invalid = fields.error === 'tool_input_invalid'
  const projected = invalid ? {
    code: 'tool_input_invalid', error: fields.error, tool: fields.tool, issues: fields.issues,
    schema_hints: fields.schema_hints, example: fields.example, usage_hint: fields.usage_hint, next_action: fields.next_action,
  } : value
  const { text, isError } = access.project(discovery ? 'search_tools' : str(input.tool_name), projected)
  // 发现结果与校验提示由共享目录生成。业务错误只复用已投影的文本，避免绕过字段过滤。
  const structuredContent = discovery || invalid ? projected : isError
    ? { code: str(fields.code) || 'tool_execution_failed', message: text,
        ...(input.tool_name === 'agent_send' && typeof fields.index === 'number' && Number.isInteger(fields.index)
          && fields.index >= 1 && fields.index <= 10 ? { index: fields.index } : {}) } : undefined
  return { content: [{ type: 'text', text }], isError, structuredContent }
}
