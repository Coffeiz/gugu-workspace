import { expect, it, vi } from 'vitest'
import { NativeDriverClient } from '../src/server/drivers/native.js'
import { nativeQuestion } from '../src/server/drivers/acp/workbuddy/questions.js'
import { questionnairePrompt } from '../src/server/drivers/acp/minimax/questions.js'
import { choiceRecord, remotePrompt, remoteAnswer } from '../src/server/drivers/questions.js'
import { connectionStatus } from '../src/server/connection-manager.js'

const tool = {
  toolCallId: 'ask', _meta: { 'codebuddy.ai/toolName': 'AskUserQuestion' },
  rawInput: { questions: [
    { question: '颜色', multiSelect: true, options: [{ label: '红', description: '暖色' }, { label: '蓝' }] },
    { question: '方案', options: [{ label: '甲' }, { label: '乙' }] },
  ] },
}
const params = { sessionId: 's', toolCall: tool, options: [{ kind: 'allow_once', optionId: 'allow' }] }
const answer = { answer: JSON.stringify([{ question_id: 'q_0', option_ids: ['1', '0'] }, { question_id: 'q_1', text: '自选' }]) }

it.each(['accepted', 'expired', 'unknown', 'skip'])('WorkBuddy 多题按原编号回传一次，%s 不额外批准权限', async state => {
  const client = new NativeDriverClient('workbuddy', 'full')
  const write = vi.fn()
  const call = vi.fn().mockResolvedValue({ resolved: state !== 'unknown', queued: false })
  const prompt = Promise.withResolvers<{ stopReason: string }>()
  Object.assign(client, { native: 's', instance: 'test', rpc: { write, call, close() {} }, protocol: { prompt: () => prompt.promise } })
  try {
    const turn = await client.send({ runnerId: 'local', driverInstanceId: 'test', nativeSessionId: 's' },
      [{ type: 'text', text: '开始' }])
    const frame = { id: 9, method: 'session/request_permission', params }
    client['receive'](frame)
    client['receive'](frame)
    const iterator = turn.events[Symbol.asyncIterator]()
    const { value } = await iterator.next()
    if (!value || value.type !== 'question.requested') throw new Error('未收到问卷')
    const id = value.interaction.requestId
    expect(write).not.toHaveBeenCalled()
    expect(() => client.respond(id, { answer: answer.answer.replace('"1","0"', '"1","1"') })).toThrow()
    const result = client.respond(id, state === 'skip' ? { optionId: value.interaction.cancelOptionId } : answer, state === 'expired')
    expect(() => client.respond(id, answer)).toThrow()
    if (state === 'unknown') {
      await expect(result).rejects.toThrow()
      expect(write).not.toHaveBeenCalled()
      return
    }
    await result
    if (state === 'accepted') {
      expect(call).toHaveBeenCalledExactlyOnceWith('_codebuddy.ai/resolveInterruption', {
        sessionId: 's', toolCallId: 'ask', decision: 'allow', answers: { q_0: '蓝, 红', q_1: '自选' },
      })
    } else if (state === 'skip') {
      expect(call).toHaveBeenCalledExactlyOnceWith('_codebuddy.ai/resolveInterruption', {
        sessionId: 's', toolCallId: 'ask', decision: 'deny',
      })
    } else expect(call).not.toHaveBeenCalled()
    expect(write).toHaveBeenCalledExactlyOnceWith({ id: 9, result: { outcome: { outcome: 'cancelled' } } })
    expect((await iterator.next()).value).toMatchObject({ type: 'interaction.closed', requestId: id })
  } finally {
    prompt.resolve({ stopReason: 'end_turn' })
    client.close()
  }
})

it('标题和参数不能把授权变成问卷，畸形或敏感问卷拒绝处理', () => {
  expect(nativeQuestion({ ...params, toolCall: { ...tool, title: 'AskUserQuestion', _meta: {} } })).toBeUndefined()
  expect(nativeQuestion({ ...params, toolCall: { ...tool, rawInput: { questions: [{ ...tool.rawInput.questions[0], secret: true }] } } })).toBeNull()
  expect(connectionStatus('dsh').capabilities.question).toBe(false)
  expect(connectionStatus('workbuddy').capabilities.question).toBe(true)
  expect(connectionStatus('minimax').capabilities.question).toBe(true)
})

it('历史回放按会话和工具编号配对，不从普通正文猜测问答', () => {
  for (const driver of ['workbuddy', 'antigravity'] as const) {
    const client = new NativeDriverClient(driver)
    Object.assign(client, { loading: 's' })
    function emit(update: Record<string, unknown>, sessionId = 's') {
      client['receive']({ method: 'session/update', params: { sessionId, update } })
    }
    const text = { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: '蓝' } }
    emit(text)
    if (driver === 'workbuddy') {
      emit({ ...tool, sessionUpdate: 'tool_call', status: 'pending' })
      const done = { sessionUpdate: 'tool_call_update', toolCallId: 'ask', status: 'completed', rawOutput: ' · 颜色 → 蓝\n · 方案 → 乙' }
      emit(done, 'other')
      emit({ ...done, toolCallId: 'other' })
      emit(done)
      emit(done)
    } else {
      emit({ sessionUpdate: 'tool_call', name: 'ask_question', status: 'pending', toolCallId: 'ask',
        rawInput: { questions: [{ question: '颜色', options: ['红', '蓝'] }] } })
      emit(text)
    }
    emit(text)
    const records = client['replay'].flatMap(m => m.questionRecord?.items ?? [])
    expect(records).toEqual([{ question: '颜色', answer: '蓝' },
      ...(driver === 'workbuddy' ? [{ question: '方案', answer: '乙' }] : [])])
    client.close()
  }
})

it('MiniMax 多选续步以原生已选内容合并，提交、跳过和拒绝不作为答案', () => {
  const step = questionnairePrompt({
    toolCall: { toolCallId: 'ask:step:1', kind: 'other', title: '颜色 (Selected: 红)' },
    options: [
      { optionId: 'questionnaire:ask:step:1:done', name: 'Submit (1 selected)', kind: 'allow_once' },
      { optionId: 'questionnaire:ask:step:1:blue', name: '蓝', kind: 'allow_once' },
      { optionId: 'questionnaire:ask:step:1:skip', name: 'Skip', kind: 'allow_once' },
      { optionId: 'questionnaire:ask:step:1:cancel', name: 'Cancel', kind: 'reject_once' },
    ],
  })!
  expect(step.answerGroup?.id).toBe('ask:step')
  const card = { ...step, requestId: 'r', deliveryId: 'd', createdAt: '', title: '答题', kind: 'question' as const }
  const choose = (id: string) => choiceRecord(card, { optionId: 'questionnaire:ask:step:1:' + id })
  expect(choose('blue')).toEqual([{ question: '颜色', answer: '红, 蓝' }])
  expect(choose('done')).toEqual([{ question: '颜色', answer: '红' }])
  expect(choose('skip')).toBeUndefined()
  expect(choose('cancel')).toBeUndefined()
})

it('Antigravity 等原生轮结束再出卡，选项只续发到原会话一次', async () => {
  const client = new NativeDriverClient('antigravity')
  const first = Promise.withResolvers<{ stopReason: string }>()
  const prompt = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue({ stopReason: 'end_turn' })
  Object.assign(client, { native: 's', instance: 'test', rpc: { close() {} }, protocol: { prompt } })
  try {
    const turn = await client.send({ runnerId: 'local', driverInstanceId: 'test', nativeSessionId: 's' },
      [{ type: 'text', text: '开始' }])
    client['receive']({ method: 'session/update', params: { sessionId: 's', update: {
      name: 'ask_question', sessionUpdate: 'tool_call', status: 'pending', toolCallId: 'ask',
      rawInput: { questions: [{ question: '颜色', options: ['红', '蓝'] }] },
    } } })
    const iterator = turn.events[Symbol.asyncIterator]()
    expect((await iterator.next()).value).toMatchObject({ type: 'tool.updated' })
    expect(prompt).toHaveBeenCalledTimes(1)
    first.resolve({ stopReason: 'end_turn' })
    const { value } = await iterator.next()
    if (!value || value.type !== 'question.requested') throw new Error('未收到提问')
    const id = value.interaction.requestId
    client.respond(id, { optionId: '1' })
    expect(() => client.respond(id, { optionId: '0' })).toThrow()
    expect(prompt).toHaveBeenCalledTimes(2)
    expect(prompt).toHaveBeenLastCalledWith('s', [{ type: 'text', text: '蓝' }])
    expect((await iterator.next()).value).toMatchObject({ type: 'interaction.closed', requestId: id })
    expect((await iterator.next()).value).toMatchObject({ type: 'run.completed' })
  } finally { client.close() }
})

it('远程问卷沿用桌面原题校验，单题多选保留编号，敏感选项不可远程展示', () => {
  const card = { ...nativeQuestion(params)!.prompt, deliveryId: 'd' }
  const answers = [{question_id:'q_0',option_ids:['2','1']},{question_id:'q_1',text:'自选'}]
  const group = remoteAnswer(card, { answers })
  expect(group.payload).toEqual(answer)
  expect(group.proposed).toContain('蓝, 红')
  expect(remotePrompt(card).visible.kind).toBe('questions')
  expect(() => remoteAnswer(card, { answers: answers.slice().reverse() })).toThrow()
  expect(() => remoteAnswer(card, { answer: answer.answer })).toThrow()
  expect(() => remoteAnswer(card, { answers, decision:'allow_once' })).toThrow()
  const one = { ...card, questions: card.questions!.slice(0, 1) }
  expect(remotePrompt(one).visible.kind).toBe('multi_choice')
  expect(remoteAnswer(one, { option_ids:['1','2'] }).proposed).toBe('红, 蓝')
  expect(() => remoteAnswer(one, { option_ids:['1','1'] })).toThrow()
  card.questions![1]!.options.push('填写验证码')
  expect(remotePrompt(card).restricted).toBe(true)
})

it('MiniMax 合成数据题首步只收一项，三次误传都给出对应修法，控制项不伪装成授权', () => {
  const step = questionnairePrompt({
    toolCall:{ toolCallId:'ask_sample', kind:'other', title:'以下哪些属于合成数据？' },
    options:['image','audio','real','cancel'].map((name,i) => ({
      optionId:'questionnaire:ask_sample:opt_'+name, kind:i === 3 ? 'reject_once' : 'allow_once',
      name:['AI 生成的图像','语音合成的音频','真实拍摄的照片','Reply in chat instead'][i],
    })),
  })!
  const card = { ...step, requestId:'r', deliveryId:'d', createdAt:'', title:'需要回答', kind:'question' as const }
  const { visible } = remotePrompt(card)
  expect(visible).toMatchObject({kind:'choice',stepwise:true,options:[
    {id:'1'},{id:'2'},{id:'3'},{id:'4',control:'reply_in_chat'},
  ]})
  expect(JSON.stringify(visible)).not.toMatch(/allow_once|deny|questionnaire:/)
  const original = step.options.slice(0,2).map(o => o.id)
  expect(() => remoteAnswer(card,{option_ids:original})).toThrow(/一个选项/)
  for (const prefix of ['', 'questionnaire:']) {
    expect(() => remoteAnswer(card,{answers:[{question_id:prefix+'ask_sample',option_ids:original}]})).toThrow(/单题/)
  }
  expect(remoteAnswer(card,{option_ids:['1']}).payload).toEqual({optionId:original[0]})
  expect(() => remoteAnswer(card,{option_ids:['01']})).toThrow()
})

it('Codex 无选项时按自由文本题处理，不根据提示猜选项', () => {
  const card = {requestId:'q',deliveryId:'d',createdAt:'',kind:'question' as const,title:'需要回答',
    description:'你现在处于哪种状态？',questions:[{id:'0',title:'你现在处于哪种状态？',options:[],allowCustom:true}]}
  expect(remotePrompt(card).visible).toMatchObject({kind:'text',options:[]})
  expect(() => remoteAnswer(card,{option_ids:['1']})).toThrow(/response.text/)
  expect(remoteAnswer(card,{answer:'测试中'}).payload).toEqual({answer:'测试中'})
})
