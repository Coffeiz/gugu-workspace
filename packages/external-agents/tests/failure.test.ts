import {it, expect} from 'vitest'
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {classifyRunFailure} from '@gugu/model-gateway/run-failure'
import {workBuddyFailure} from '../src/server/drivers/acp/workbuddy/failure.js'

it.each([
  ['rate_limit_exceeded','rate_limited'], ['insufficient_quota','quota_exhausted'],
  ['contextWindowExceeded','context_exceeded'], ['invalid_api_key','authentication_failed'],
  ['permission denied','permission_denied'], ['ECONNRESET','connection_lost'],
  ['Internal error','internal_error'], ['503','provider_unavailable'],
])('原生错误 %s 只输出固定摘要', (message,code) => {
  const result = classifyRunFailure({message:message+' 私密资料', data:{prompt:'额度不足'}})
  expect(result.code).toBe(code)
  expect(JSON.stringify(result)).not.toContain('私密资料')
})

it('普通错误文本和通用 RPC 编号不能冒充 WorkBuddy 业务码', () => {
  expect(classifyRunFailure({code:11134, message:'11134'})).toMatchObject({code:'internal_error',retryable:false})
})

it('WorkBuddy 只采纳当前进程、当前会话、本次请求的诊断码', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(),'wb-diag-')))
  const dir = join(root,'logs','2025-02-03')
  const session = crypto.randomUUID()
  const time = new Date(2025,1,3,12,0,0,123).getTime()
  try {
    mkdirSync(dir,{recursive:true})
    const line = '[2025/02/03 12:00:00.123] [Warning] [pid=123] [cbc-kw=ACP] Prompt failed: sessionId='+session+', rpcCode=-32603, httpStatus=400, bizCode=11134, category=internal'
    writeFileSync(join(dir,'test.log'),line+'\n')
    expect(await workBuddyFailure(root,123,session,time-1,time+1)).toMatchObject({code:'provider_unavailable',provider_code:'11134',retryable:true})
    expect(await workBuddyFailure(root,124,session,time-1,time+1)).toBeUndefined()
    expect(await workBuddyFailure(root,123,crypto.randomUUID(),time-1,time+1)).toBeUndefined()
    expect(await workBuddyFailure(root,123,session,time+1,time+2)).toBeUndefined()
  } finally { rmSync(root,{recursive:true,force:true}) }
})
