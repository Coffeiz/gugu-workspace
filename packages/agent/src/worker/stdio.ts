import { createInterface } from 'node:readline'
import {
  AGENT_WORKER_PROTOCOL_VERSION,
  decodeWorkerRequest,
  encodeWorkerFrame,
  type WorkerResponseEnvelope,
} from '../protocol/index.js'
import { createAgentWorker, type AgentWorkerPorts } from './index.js'

export interface AgentWorkerStdioOptions {
  input?: NodeJS.ReadableStream
  output?: NodeJS.WritableStream
  drainDeadlineMs?: number
}

/** 显式启动基于 stdio JSONL 的 Agent Worker 传输循环；仅在宿主子进程入口调用。 */
export function runAgentWorkerStdio(
  ports: AgentWorkerPorts,
  options: AgentWorkerStdioOptions = {},
): Promise<void> {
  const input = options.input ?? process.stdin
  const output = options.output ?? process.stdout
  const worker = createAgentWorker(ports)
  const rl = createInterface({ input, crlfDelay: Infinity })
  let closing = false
  let pending = Promise.resolve()

  const writeResponse = (response: WorkerResponseEnvelope) => {
    output.write(encodeWorkerFrame(response))
  }

  return new Promise<void>(resolve => {
    rl.on('line', line => {
      if (!line.trim() || closing) return
      pending = pending.then(async () => {
        let requestId = 'unknown'
        try {
          const request = decodeWorkerRequest(line)
          requestId = request.requestId
          const response = await worker.handle(request)
          writeResponse(response)
          if (request.type === 'worker.shutdown') {
            closing = true
            rl.close()
          }
        } catch (error) {
          writeResponse({
            protocolVersion: AGENT_WORKER_PROTOCOL_VERSION,
            requestId,
            ok: false,
            error: {
              code: 'invalid_request',
              message: error instanceof RangeError ? '请求帧超限' : '请求帧解析失败',
              retryable: false,
            },
            timestamp: new Date().toISOString(),
          })
        }
      })
    })

    rl.on('close', () => {
      void pending
        .then(() => worker.drain(options.drainDeadlineMs ?? 5_000))
        .finally(() => resolve())
    })
  })
}
