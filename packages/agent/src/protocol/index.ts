import { z } from 'zod'
import { BusinessContractErrorCodeSchema } from '@gugu/business-contracts'

/** Agent Worker 协议版本。 */
export const AGENT_WORKER_PROTOCOL_VERSION = 1 as const

/** Worker 生命周期状态（与迁移手册 §9.1 对齐）。 */
export const AgentWorkerLifecycleStateSchema = z.enum([
  'starting',
  'initializing',
  'recovering',
  'ready',
  'running',
  'draining',
  'stopped',
])
export type AgentWorkerLifecycleState = z.infer<typeof AgentWorkerLifecycleStateSchema>

/** Run 事件序号与标识：断连后以最后确认序号续订。 */
export const AgentWorkerRunEventSchema = z.strictObject({
  runId: z.string().min(1).max(128),
  sessionId: z.string().min(1).max(64),
  ownerId: z.string().min(1).max(64),
  generation: z.number().int().positive().safe(),
  sequence: z.number().int().positive().safe(),
  eventId: z.string().min(1).max(160),
  kind: z.enum([
    'run.accepted',
    'run.delta',
    'tool.requested',
    'tool.completed',
    'interaction.required',
    'run.completed',
    'run.cancelled',
    'run.failed',
  ]),
  payload: z.unknown(),
  timestamp: z.string().min(1).max(64),
})
export type AgentWorkerRunEvent = z.infer<typeof AgentWorkerRunEventSchema>

export const WorkerRequestEnvelopeSchema = z.strictObject({
  protocolVersion: z.literal(AGENT_WORKER_PROTOCOL_VERSION),
  requestId: z.string().trim().min(1).max(128),
  ownerId: z.string().trim().min(1).max(64).optional(),
  sessionId: z.string().trim().min(1).max(64).optional(),
  runId: z.string().trim().min(1).max(128).optional(),
  timestamp: z.string().min(1).max(64),
  type: z.enum([
    'worker.handshake',
    'worker.health',
    'worker.drain',
    'worker.shutdown',
    'run.start',
    'run.cancel',
    'run.resume',
    'events.subscribe',
  ]),
  payload: z.unknown().default({}),
})
export type WorkerRequestEnvelope = z.infer<typeof WorkerRequestEnvelopeSchema>

export const WorkerHandshakePayloadSchema = z.strictObject({
  minProtocolVersion: z.number().int().positive().safe(),
  maxProtocolVersion: z.number().int().positive().safe(),
  hostKind: z.enum(['desktop', 'web-host', 'saas']),
  workerId: z.string().trim().min(1).max(128),
  capabilities: z.array(z.string().trim().min(1).max(64)).max(64).default([]),
})
export type WorkerHandshakePayload = z.infer<typeof WorkerHandshakePayloadSchema>

export const WorkerRunStartPayloadSchema = z.strictObject({
  generation: z.number().int().positive().safe(),
  input: z.string().min(1).max(100_000),
  operationId: z.string().trim().min(1).max(128),
})
export type WorkerRunStartPayload = z.infer<typeof WorkerRunStartPayloadSchema>

export const WorkerSubscribePayloadSchema = z.strictObject({
  runId: z.string().trim().min(1).max(128),
  afterSequence: z.number().int().nonnegative().safe().default(0),
})
export type WorkerSubscribePayload = z.infer<typeof WorkerSubscribePayloadSchema>

export const WorkerResponseEnvelopeSchema = z.strictObject({
  protocolVersion: z.literal(AGENT_WORKER_PROTOCOL_VERSION),
  requestId: z.string().min(1).max(128),
  ok: z.boolean(),
  result: z.unknown().optional(),
  error: z.strictObject({
    code: BusinessContractErrorCodeSchema,
    message: z.string().min(1).max(512),
    retryable: z.boolean().default(false),
  }).optional(),
  timestamp: z.string().min(1).max(64),
})
export type WorkerResponseEnvelope = z.infer<typeof WorkerResponseEnvelopeSchema>

/** 纯编解码：每行一个 JSON 帧，限制单帧最大字节数以防内存放大。 */
export const MAX_WORKER_FRAME_BYTES = 1024 * 1024

export function encodeWorkerFrame(message: WorkerRequestEnvelope | WorkerResponseEnvelope): string {
  const encoded = JSON.stringify(message)
  if (Buffer.byteLength(encoded) > MAX_WORKER_FRAME_BYTES) throw new RangeError('Worker 协议帧超过最大允许长度')
  return encoded + '\n'
}

export function decodeWorkerRequest(raw: string): WorkerRequestEnvelope {
  if (Buffer.byteLength(raw) > MAX_WORKER_FRAME_BYTES) throw new RangeError('Worker 请求帧超过最大允许长度')
  const parsed: unknown = JSON.parse(raw)
  return WorkerRequestEnvelopeSchema.parse(parsed)
}

export function decodeWorkerResponse(raw: string): WorkerResponseEnvelope {
  if (Buffer.byteLength(raw) > MAX_WORKER_FRAME_BYTES) throw new RangeError('Worker 响应帧超过最大允许长度')
  const parsed: unknown = JSON.parse(raw)
  return WorkerResponseEnvelopeSchema.parse(parsed)
}
