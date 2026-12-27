import { once } from 'node:events'
import {
  AGENT_WORKER_PROTOCOL_VERSION,
  MAX_WORKER_FRAME_BYTES,
  decodeWorkerRequest,
  encodeWorkerFrame,
} from '../protocol/index.js'
import { createAgentWorker, type AgentWorkerPorts } from './index.js'

export interface AgentWorkerStdioOptions {
  input?: NodeJS.ReadableStream
  output?: NodeJS.WritableStream
  drainDeadlineMs?: number
}

// 先按字节限制未换行的输入。超长帧只报一次错，丢弃至下一行后继续。
async function* frames(input: NodeJS.ReadableStream) {
  const buffer = Buffer.allocUnsafe(MAX_WORKER_FRAME_BYTES + 1)
  let length = 0
  function line() {
    const end = length && buffer[length - 1] === 13 ? length - 1 : length
    return end > MAX_WORKER_FRAME_BYTES ? null : buffer.toString('utf8', 0, end)
  }
  for await (const chunk of input) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    let start = 0
    while (start < bytes.length) {
      const newline = bytes.indexOf(10, start)
      const end = newline < 0 ? bytes.length : newline
      if (length < buffer.length) bytes.copy(buffer, length, start, end)
      length = Math.min(buffer.length + 1, length + end - start)
      if (newline < 0) break
      yield line()
      length = 0
      start = end + 1
    }
  }
  if (length) yield line()
}

/** 串行消费请求并遵守输出背压，断开时也要排空已接收的运行。 */
export async function runAgentWorkerStdio(
  ports: AgentWorkerPorts,
  options: AgentWorkerStdioOptions = {},
): Promise<void> {
  const output = options.output ?? process.stdout
  const worker = createAgentWorker(ports)
  try {
    for await (const line of frames(options.input ?? process.stdin)) {
      if (line !== null && !line.trim()) continue
      let requestId = 'unknown'
      let shutdown = false
      let encoded: string
      try {
        if (line === null) throw new RangeError()
        const request = decodeWorkerRequest(line)
        requestId = request.requestId
        const response = await worker.handle(request)
        encoded = encodeWorkerFrame(response)
        shutdown = response.ok && request.type === 'worker.shutdown'
      } catch (error) {
        encoded = encodeWorkerFrame({
          protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
          requestId,
          ok: false,
          error: {
            code: 'invalid_request',
            message: error instanceof RangeError ? '协议帧超限' : '请求帧处理失败',
            retryable: false,
          },
          timestamp: new Date().toISOString(),
        })
      }
      if (!output.write(encoded)) await once(output, 'drain')
      if (shutdown) break
    }
  } finally {
    await worker.drain(options.drainDeadlineMs ?? 5_000)
  }
}
