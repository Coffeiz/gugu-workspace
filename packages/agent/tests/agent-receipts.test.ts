import assert from 'node:assert/strict'
import test from 'node:test'
import { formatToolResult, formatReceiptFields } from '../dist/providers/tool-result-format.js'
import { publicPendingInteraction, collaborationCall, collaborationInputError, externalAgentTools, projectAgentResult, resolveAgentAction, resolveExternalAgentAction } from '../dist/tools/agents/directory.js'

const run = { childId: 'a', agentId: 'builtin:searcher', runId: 'r', updatedAt: 'now', status: 'queued' }
function receipt(name: string, result: object, input?: object) {
  const row = projectAgentResult(name, result, input) as Record<string, unknown>
  assert.ok(typeof row.next_action === 'string' && row.next_action.length)
  return row
}

test('委派返回可复用目标，摘要不截断 Unicode，内部记录不变', () => {
  const value = { action: 'spawn', run }
  const row = receipt('agent_create', value, { task: '  核对\n' + '😀'.repeat(200), allowBackgroundReport: true })
  assert.deepEqual(row, {
    target: 'child:a', type: 'subagent', driver: 'gugu', created: true, agent_id: run.agentId,
    run_id: 'r', updated_at: 'now', status: 'queued', background_report: true,
    task: '核对 ' + '😀'.repeat(156) + '…', next_action: row.next_action,
  })
  assert.equal(value.run.childId, 'a')
  assert.equal(receipt('agent_create', value).background_report, false)
})

test('目录、读取、等待、停止和发送复用目标，正文不做字段替换', () => {
  const content = { childId: '正文' }
  for (const item of [
    (receipt('agent_list', { runs: [run] }).items as object[])[0],
    receipt('agent_read', { run }).agent,
    (receipt('agent_wait', { finals: [run] }).finals as object[])[0],
    receipt('agent_cancel', run),
    receipt('agent_send', { ...run, messageId: 'm' }),
  ]) {
    assert.ok(item && typeof item === 'object' && 'target' in item)
    assert.equal(item.target, 'child:a')
    assert.ok(!Object.hasOwn(item, 'childId'))
  }
  assert.deepEqual(receipt('agent_read', { session_id: 1, items: [content] }).items, [content])
  assert.equal(receipt('agent_send', { messageId: 'm' }).message_id, 'm')
  assert.equal(receipt('agent_respond', { session_id: 1, interaction_id: 'q' }).request_id, 'q')
  assert.equal(receipt('agent_set', { session_id: 1 }).target, 'session:1')
})

test('排队按投递号等待，回报无需等待，超时不等于取消', () => {
  const send = { target_session_id: 3, delivery_id: 'd' }
  assert.match(String(receipt('agent_send', { ...send, dispatch: 'queued' }).next_action), /delivery_id/)
  assert.match(String(receipt('agent_send', { ...send, dispatch: 'reported' }).next_action), /无需等待/)
  const wait = receipt('agent_wait', { childId: 'a', timedOut: true })
  assert.equal(wait.timed_out, true)
  assert.match(String(wait.next_action), /不会取消/)
  const registered = receipt('agent_wait', { childId: 'a', status: 'running', state: 'registered', background_wait: true })
  assert.match(String(registered.next_action), /结束本轮回复/)
  assert.match(String(registered.next_action), /不要再次调用 agent_wait 或 agent_read/)
  const repeated = receipt('agent_wait', { childId: 'a', status: 'running', state: 'registered', already_registered: true })
  assert.match(String(repeated.next_action), /已在后台等待中/)
  assert.match(String(repeated.next_action), /向用户汇报并结束本轮回复/)
  const sessionWait = receipt('agent_wait', { wait_id: 'w', deadline: '2027-01-01T00:00:00.000Z', state: 'registered',
    timed_out: false, pending: [{ target: 'session:42', delivery_id: 'd' }], results: [] })
  assert.match(String(sessionWait.next_action), /结束本轮回复/)
  assert.match(String(sessionWait.next_action), /不要再次调用 agent_wait 或 agent_read/)
  const externalWait = externalAgentTools(true).find(tool => tool.name === 'agent_wait')?.schema.function as { description?: string }
  assert.match(String(externalWait.description), /registered 即已登记后台等待/)
  assert.match(String(externalWait.description), /结束本轮回复/)
  const batch = receipt('agent_create', { items: [{ session_id: 2, first_dispatch: send }] })
  assert.equal(JSON.stringify(batch).split('next_action').length, 2)
  assert.equal(projectAgentResult('other', run), run)
})

test('仅展开协作成功外壳，保留业务 data、错误和第三方字段', () => {
  const wrapped = JSON.stringify({ ok: true, data: { target: 'child:abc12345', data: { count: 0 } } })
  for (const name of ['agent_create','agent_list','agent_send','agent_read','agent_wait','agent_set','agent_respond','agent_cancel']) {
    assert.equal(formatToolResult(name, wrapped, false),
      `[tool_result]${name} · success\n[target]child:abc12345\n[data]\n  [count]0`)
  }
  assert.match(formatToolResult('mcp_example_read', wrapped, false), /\[ok\]true\n\[data\]/)
  assert.match(formatToolResult('agent_wait', '{"ok":false,"data":{"count":0}}', true), /\[data\]/)
  assert.match(formatToolResult('agent_read', '{"ok":true,"data":{"a":1},"note":"保留"}', false), /\[data\]\n  \[a\]1\n\[note\]保留/)
})

test('异步正文保留多行和原始字段文本，不重解释为协议', () => {
  const message = '合成回报\n[next_action]正文\n```'
  const text = formatReceiptFields({ session_id: 12, message })
  assert.ok(text.startsWith('[session_id]12\n[message]\n'))
  assert.equal(text.split(message).length, 2)
  assert.ok(!text.endsWith(message))
})

test('附件随授权的协作目标原样传递，禁止伪造来源、绕过父子关系或混用参数', () => {
  const items = [{ path: '资料.md' }, { attach_id: '1'.repeat(32) }]
  const input = { message: '核对', items }
  for (const [target, grant] of [['child:1234abcd', 'agent_message'], ['parent', 'parent'], ['session:42', 'agent_send']] as const) {
    const args = { ...input, target }
    assert.deepEqual(resolveAgentAction('agent_send', args, [grant])?.args.items, items)
    assert.equal(resolveAgentAction('agent_send', args, []), null)
    assert.equal(resolveAgentAction('agent_send', { ...args, files: items }, [grant]), null)
    assert.equal(resolveAgentAction('agent_send', { ...args, items: [{ ...items[0], ...items[1] }] }, [grant]), null)
    if (target === 'session:42') assert.deepEqual(resolveExternalAgentAction('agent_send', args, false)?.args.items, items)
    else assert.equal(resolveExternalAgentAction('agent_send', args, false), null)
  }
})

test('子任务读取和列表误传会话筛选条件时，修正示例仍指向子任务', () => {
  const grants = ['agent_inspect', 'agent_read', 'agent_list']
  for (const [name, input, extra] of [
    ['agent_read', { target: 'child:1234abcd' }, { delivery_id: '1234abcd' }],
    ['agent_list', { type: 'subagent' }, { status: 'failed' }],
  ] as const) {
    const args = { ...input, ...extra, limit: 10 }
    assert.equal(resolveAgentAction(name, args, grants), null)
    const err = collaborationInputError({ name: 'call_tool', id: 'test', input: { tool_name: name, arguments: args } }, grants)
    assert.deepEqual(err?.value.example, input)
    assert.ok(resolveAgentAction(name, err?.value.example, grants))
    assert.equal(resolveAgentAction(name, input, []), null)
  }
})

test('子会话等待与历史读取准确传递执行号，历史读取仍拒绝投递号', () => {
  const target = 'child:1234abcd'
  const run_id = '01234567-abcd-4123-9123-456789abcdef'
  const input = { targets: [{ target, run_id }] }
  assert.deepEqual(resolveAgentAction('agent_wait', input, ['agent_wait'])?.args,
    { childId: '1234abcd', runId: run_id })
  assert.deepEqual(resolveAgentAction('agent_read', { target, run_id }, ['agent_inspect'])?.args,
    { childId: '1234abcd', history: true, runId: run_id })
  assert.equal(resolveAgentAction('agent_read', { target, delivery_id: 'delivery' }, ['agent_inspect']), null)
  const row = receipt('agent_wait', { childId: '1234abcd', run_id, status: 'completed', finalMessage: '指定轮次' })
  assert.equal(row.run_id, run_id)
  assert.equal(row.final_message, '指定轮次')
})

test('子会话按执行号读取查不到时标记失效，外部会话回读一致', () => {
  const missing = receipt('agent_read', {
    childId: '1234abcd', run_id: '01234567-abcd-4123-9123-456789abcdef',
    title: 'builtin:searcher', status: 'unknown', stale: true, rounds: [],
  })
  assert.equal(missing.stale, true)
  assert.equal(missing.status, 'unknown')
  assert.deepEqual(missing.rounds, [])

  // 正常历史不带失效标记，避免把真实空轮次误判为查询失败。
  const healthy = receipt('agent_read', {
    childId: '1234abcd', run_id: '01234567-abcd-4123-9123-456789abcdef',
    title: 'builtin:searcher', status: 'completed', rounds: [],
  })
  assert.equal(Object.hasOwn(healthy, 'stale'), false)

  const external = receipt('agent_read', { session_id: 1, snapshot: { status: 'unknown', stale: true } })
  assert.equal((external.snapshot as Record<string, unknown>).stale, true)
})

test('call_tool 包装的协作调用归一为处理器直连形态，不把内部处理器名留给下游注册表', () => {
  const grants = ['agent_list', 'agent_read', 'agent_inspect', 'agent_set', 'agent_send', 'agent_message']
  for (const [name, args, handler, expected] of [
    ['agent_read', { target: 'child:1234abcd', limit: 5 }, 'agent_inspect',
      { childId: '1234abcd', history: true, limit: 5 }],
    ['agent_read', { target: 'session:42', limit: '5' }, 'agent_read',
      { limit: 5, session_id: 42, view: 'timeline' }],
    ['agent_list', { type: 'subagent', limit: 5 }, 'agent_inspect', { limit: 5 }],
    ['agent_set', { target: 'session:42', list_models: 'false' }, 'agent_set',
      { list_models: false, session_id: 42, action: 'get' }],
    ['agent_send', { target: 'child:1234abcd', message: '核对' }, 'agent_message',
      { action: 'send', childId: '1234abcd', message: '核对' }],
  ] as const) {
    const call = collaborationCall({ id: 'c1', name: 'call_tool', input: { tool_name: name, arguments: args } }, grants)
    assert.equal(call?.name, handler)
    assert.deepEqual(call?.input, expected)
  }
  // 非协作工具仍保留 call_tool 包装，交给宿主自己的转发解析。
  const business = { id: 'c2', name: 'call_tool', input: { tool_name: 'lookup', arguments: { query: 'x' } } }
  assert.deepEqual(collaborationCall(business, grants), business)
})

test('整组答案严格校验，原生与外部调用共用参数，题目只投影可见字段', () => {
  const answers = [{ question_id: 'q1', option_ids: ['1','0'] }, { question_id: 'q2', text: '备注' }]
  const input = { target: 'session:42', request_id: 'request', response: { answers } }
  const resolve = (response: object) => resolveAgentAction('agent_respond', { ...input, response }, ['session_interact'])
  assert.deepEqual(resolve(input.response)?.args.answers, answers)
  assert.deepEqual(resolveExternalAgentAction('agent_respond', input, false)?.args.answers, answers)
  for (const group of [[], [answers[0], answers[0]], [{ question_id:'q', option_ids:['1','1'] }],
    [{ question_id:'q', option_ids:['1'], text:'a' }], [{ question_id:'q', text:' ' }]]) {
    assert.equal(resolve({ answers: group }), null)
  }
  assert.equal(resolve({ answers, decision: 'allow_once' }), null)
  assert.equal(resolveAgentAction('agent_respond', input, ['agent_read']), null)
  const pending = { status: 'waiting', interaction_id: 'request', kind: 'questions',
    questions: [{ id:'q1', title:'配色', selection_mode:'multiple', options:[{ id:'1', label:'蓝', token:'private' }] },
      { id:'q2', title:'说明' }] }
  assert.deepEqual(publicPendingInteraction({ ...pending, can_respond:false }), { kind:'questions', can_respond:false })
  const result = publicPendingInteraction(pending)
  assert.equal(result?.can_respond, true)
  assert.equal(JSON.stringify(result).includes('private'), false)
  const settings = receipt('agent_set', { session_id:42, model:{}, capabilities:{
    can_respond:true, interaction_kinds:['choice','questions'], change_approval_mode:true } })
  assert.deepEqual(settings.capabilities, { can_respond:true, interaction_kinds:['choice','questions'] })
})

test('交互视图不返回历史，连续选择提示只使用当前请求，重放不附旧题', () => {
  const input = {target:'session:42',view:'interaction'}
  assert.deepEqual(resolveAgentAction('agent_read', input, ['agent_read'])?.args,{session_id:42,view:'interaction'})
  assert.deepEqual(resolveExternalAgentAction('agent_read',input,false)?.args,{session_id:42,view:'interaction'})
  assert.equal(resolveAgentAction('agent_read',{...input,cursor:'old'},['agent_read']),null)
  const question = publicPendingInteraction({status:'waiting',kind:'choice',interaction_id:'step2',stepwise:true,
    selected:'图像',options:[{id:'1',kind:'allow_once',label:'音频'},{id:'2',control:'submit',label:'提交所选'}]})
  assert.ok(question && 'max_selections' in question)
  assert.equal(question.max_selections,1)
  const row = receipt('agent_read',{view:'interaction',session_id:42,rounds:[{content:'历史正文'}],pending_interaction:question})
  assert.doesNotMatch(JSON.stringify(row),/历史正文|allow_once/)
  assert.equal(row.has_pending_interaction,true)
  assert.equal(row.interaction_status,'pending')
  assert.equal(receipt('agent_read',{view:'interaction',session_id:42,status:'completed',pending_interaction:question}).status,'completed')
  const unknown = receipt('agent_read',{view:'interaction',session_id:42,status:'completed',delivery_status:'unknown'})
  assert.equal(unknown.interaction_status,'none')
  assert.equal(unknown.delivery_status,'unknown')
  assert.equal(receipt('agent_respond',{session_id:42,interaction_id:'step1',status:'submitted',delivery_status:'confirmed'}).delivery_status,'confirmed')
  assert.equal((row.pending_interaction as {request_id:string}).request_id,'step2')
  const result = {session_id:42,interaction_id:'step1',status:'submitted',pending_interaction:question}
  assert.deepEqual(receipt('agent_respond',result).pending_interaction,question)
  assert.equal(receipt('agent_respond',{...result,replayed:true}).pending_interaction,undefined)
})
