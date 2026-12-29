// 原生异常仅用于本地归类。展示、持久化和工具输出都从固定目录重建，禁止透传异常正文。
const catalog = {
  provider_unavailable: ['模型服务暂时不可用，请稍后重试或切换模型。', true, 'generation'],
  rate_limited: ['请求过于频繁，请稍后重试。', true, 'generation'],
  quota_exhausted: ['模型额度不足，请检查余额或套餐。', false, 'generation'],
  authentication_failed: ['登录或凭据已失效，请重新连接。', false, 'authentication'],
  context_exceeded: ['上下文超出模型限制，请缩短内容或新建会话。', false, 'generation'],
  permission_denied: ['操作未获授权，请检查权限。', false, 'permission'],
  connection_lost: ['智能体连接中断，请先核对任务执行结果。', true, 'connection'],
  execution_limit: ['已达到原生执行限制。', false, 'generation'],
  refusal: ['原生客户端拒绝了请求。', false, 'generation'],
  internal_error: ['智能体内部运行异常，请在目标会话中核对详情。', false, 'unknown'],
} as const
type Code = keyof typeof catalog
function failure(code: Code, provider = false) {
  const [message, retryable, stage] = catalog[code]
  return { code, message, retryable, stage, ...(provider && code === 'provider_unavailable' && { provider_code: '11134' }) }
}
export type RunFailure = ReturnType<typeof failure>
export function publicRunFailure(value: unknown): RunFailure | undefined {
  if (!value || typeof value !== 'object' || !('code' in value) ||
      typeof value.code !== 'string' || !Object.hasOwn(catalog, value.code)) return
  return failure(value.code as Code, 'provider_code' in value && value.provider_code === '11134')
}

export function classifyRunFailure(value: unknown): RunFailure {
  const fields: string[] = []
  let unavailable = false
  // 只检查协议错误字段，不遍历工具输入、会话正文或嵌套请求。
  function collect(input: unknown, depth: number) {
    if (typeof input === 'string' || typeof input === 'number') fields.push(String(input).slice(0, 1024))
    else if (depth && input && typeof input === 'object') {
      const row = input as Record<string, unknown>
      if (Object.hasOwn(row, 'bizCode') && (row.bizCode === 11134 || row.bizCode === '11134')) unavailable = true
      for (const key of ['code','status','statusCode','httpStatus','bizCode','message','data','error','codexErrorInfo'])
        if (Object.hasOwn(row, key)) collect(row[key], depth - 1)
    }
  }
  collect(value, 3)
  const text = fields.join(' ').toLowerCase().replace(/[_-]/g, ' ')
  if (unavailable) return failure('provider_unavailable', true)
  if (/insufficient (quota|balance|credits)|quota ?exceeded|quota exhausted|insufficientquota|out of credits|billing hard limit|余额不足|额度不足/.test(text)) return failure('quota_exhausted')
  if (/context ?(length|window) ?exceeded|context exceeded|context length limit|maximum context|prompt too long|上下文过长/.test(text)) return failure('context_exceeded')
  if (/\b401\b|unauthori[sz]ed|authentication (failed|required)|authenticationfailed|invalid api key|invalid token|token expired|not logged in|登录已失效/.test(text)) return failure('authentication_failed')
  if (/\b403\b|permission ?denied|access denied|forbidden|权限不足/.test(text)) return failure('permission_denied')
  if (/\b429\b|rate ?limit|too many requests|usagelimitexceeded|请求过于频繁/.test(text)) return failure('rate_limited')
  if (/\b(502|503|504)\b|provider unavailable|temporarily unavailable|server ?overloaded|service unavailable|服务暂时不可用/.test(text)) return failure('provider_unavailable')
  if (/econnreset|econnrefused|connection (lost|closed|reset)|streamdisconnected|连接中断/.test(text)) return failure('connection_lost')
  if (fields.includes('refusal')) return failure('refusal')
  if (fields.some(f => ['max_tokens','max_turn_requests'].includes(f))) return failure('execution_limit')
  return failure('internal_error')
}
