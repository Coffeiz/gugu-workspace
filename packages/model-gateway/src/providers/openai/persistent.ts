import type { JsonObject, ProviderConfig, ProviderInvocation, ProviderPolicy, ProviderDriverDependencies } from '../contracts.js'
import { ProviderError } from '../errors.js'
import { lookup } from '../providerlist/catalog.js'
import { array, clone, record, text } from '../values.js'

export function supportsPersistent(config: ProviderConfig, policy: ProviderPolicy) {
  return (config.persistent_reasoning_enabled ?? (typeof process !== 'undefined' && process.env.GUGU_PERSISTENT_REASONING === '1')) && config.provider?.toLowerCase() === 'openai'
    && policy.protocol(config) === 'responses' && policy.baseUrl(config) === 'https://api.openai.com/v1'
    && lookup(config)?.persistent === true && config.capability_overrides?.tools !== false
}

function reject(): never { throw new ProviderError('input_rejected', { retryable: false }) }
function malformed(): never { throw new ProviderError('protocol', { requestStarted: true, retryable: false }) }

const reasoning = { experimental: { persistent: { deadline: '24h' } } }
const allowed = new Set(['reasoning_deadline', 'current_time_reminder', 'clock_call', 'clock_call_output',
  'message', 'reasoning', 'function_call'])

function scopeKey(input: ProviderInvocation, deps: ProviderDriverDependencies, body: JsonObject) {
  const { ownerId, sessionId, runId, modelIdentity, accessScopeHash } = input.scope
  return deps.digest([ownerId, sessionId, runId, modelIdentity, accessScopeHash, input.config.model,
    input.policy.baseUrl(input.config), body.instructions, body.tools])
}

/** 仅供有目标授权的 Responses 请求。私有历史始终来自当前运行的密文引用。 */
export function preparePersistent(input: ProviderInvocation, deps: ProviderDriverDependencies, body: JsonObject) {
  const consent = input.persistent
  const previous = record(input.continuation)
  if (!consent) {
    if (previous.state_kind === 'responses_persistent_v1') reject()
    return
  }
  if (!consent.consentId || consent.approvedUntil > Date.now() + 86_400_000 || !Number.isSafeInteger(consent.approvedUntil) || consent.approvedUntil <= Date.now()
    || input.purpose !== 'chat' || !supportsPersistent(input.config, input.policy)) reject()
  body.store = false
  body.reasoning = clone(reasoning)
  body.include = [...new Set([...array(body.include).map(text), 'reasoning.encrypted_content'])]
  body.tools = [...array(body.tools).filter(tool => record(tool).type !== 'clock') as JsonObject[], { type: 'clock' }]
  for (const key of ['conversation', 'previous_response_id', 'truncation', 'background', 'reasoning_effort']) delete body[key]
  if (!input.continuation) {
    if (input.scope.round !== 1 || consent.renewalId) reject()
    return
  }
  if (previous.state_kind !== 'responses_persistent_v1' || previous.scope !== scopeKey(input, deps, body)
    || !Array.isArray(previous.items) || !Array.isArray(previous.pending)) reject()
  if (previous.consentId !== consent.consentId || typeof previous.until !== 'number') reject()
  if (consent.renewalId) {
    if (consent.renewalId === previous.renewalId || (!previous.expired && Number(previous.until) > Date.now())) reject()
  } else if (previous.expired || previous.until <= Date.now()) reject()
  const pending = new Set(previous.pending)
  const receipts: JsonObject[] = []
  for (const raw of array(body.input)) {
    const item = record(raw)
    if (item.type !== 'function_call_output' || !previous.pending.includes(item.call_id)) continue
    if (!pending.delete(item.call_id)) reject()
    receipts.push(item as JsonObject)
  }
  if (pending.size) reject()
  body.input = [...clone(previous.items), ...receipts]
  if (!previous.pending.length && !consent.renewalId) {
    // 同一目标的内部续轮只允许真实的开发者提醒，不伪造新用户回合。
    if (!array(previous.items).some(item => record(item).type === 'message')) reject()
    body.input.push({ role: 'developer', content: '目标尚未完成。请继续执行剩余步骤，完成全部目标后输出内部完成标记。' })
  }
  if (consent.renewalId) body.input.push({ type: 'configuration_update', reasoning: clone(reasoning) })
}

/** 终帧是唯一回放依据。时钟由上游执行，业务调用必须有唯一的回执身份。 */
export function persistentOutput(input: ProviderInvocation, deps: ProviderDriverDependencies, body: JsonObject, response: Record<string, unknown>) {
  const consent = input.persistent
  if (!consent) return
  const previous = record(input.continuation)
  const expired = response.status === 'incomplete' && record(response.incomplete_details).reason === 'reasoning_deadline_exceeded'
  if (!Array.isArray(response.output) || !['completed', 'incomplete'].includes(text(response.status))) malformed()
  let deadline = typeof previous.deadline === 'number' ? previous.deadline : 0
  const pending: string[] = []
  const clocks = new Set<string>()
  const ids = new Set(array(body.input).map(value => text(record(value).call_id)).filter(Boolean))
  let updated = false
  for (const raw of response.output) {
    const item = record(raw)
    const type = text(item.type)
    if (!allowed.has(type)) malformed()
    if (type === 'reasoning_deadline') {
      const next = Date.parse(text(item.deadline))
      if (!Number.isFinite(next) || !text(item.deadline).endsWith('Z')) malformed()
      if (item.reason === 'updated' && consent.renewalId && !updated && next > deadline) updated = true
      else if (!(item.reason === 'turn_start' && !deadline && !consent.renewalId)
        && (item.reason !== 'activated' || (deadline && next !== deadline))) malformed()
      deadline = next
    }
    if (type === 'clock_call' || type === 'function_call') {
      const id = text(item.call_id)
      if (!id || ids.has(id)) malformed()
      ids.add(id)
      if (type === 'clock_call') clocks.add(id)
      else pending.push(id)
    }
    if (type === 'clock_call_output' && !clocks.delete(text(item.call_id))) malformed()
  }
  if (clocks.size || (!deadline && response.status === 'completed') || (!!consent.renewalId !== updated)) malformed()
  const until = Math.min(deadline, consent.approvedUntil, consent.renewalId ? Infinity : Number(previous.until ?? Infinity))
  return {
    state_kind: 'responses_persistent_v1', scope: scopeKey(input, deps, body),
    consentId: consent.consentId, renewalId: consent.renewalId ?? null, deadline, until, pending,
    expired: expired || (response.status === 'completed' && until <= Date.now()), items: clone([...array(body.input), ...response.output]),
  }
}
