import assert from 'node:assert/strict'
import test from 'node:test'
import { createImTextChoiceConsumer, handleImTextChoice, submitImChoice, type ImPreflightScope } from '../dist/index.js'

const signal = new AbortController().signal
const base: ImPreflightScope = { ownerId: 'owner', botId: '1', platformUserId: 'sender',
  platform: 'qq', chatType: 'c2c', chatId: null, eventId: 'message' }
const options = [{ id: 'cancel', token: 'deny', label: '取消' }, { id: 'confirm', token: 'allow', label: '确认' }]
const card = { promptId: 9, sessionId: 7, kind: 'confirm', secret: false, allowTextInput: false,
  customInputActive: false, scope: base, options }

for (const platform of ['qq','feishu','telegram','wechat'] as const) {
  for (const chatType of ['c2c','group'] as const) {
    if (platform === 'wechat' && chatType === 'group') continue
    test(`${platform} ${chatType} 按原卡顺序消费，投递结果未知后重放不再回复`, async () => {
      const scope = { ...base, platform, chatType, chatId: chatType === 'group' ? 'room' : null,
        botMentioned: chatType === 'group' }
      for (const [text, token, expected] of [['１','deny','已取消本次操作。'],['2','allow','已确认，咕咕会继续处理。']] as const) {
        const calls: string[] = []
        const replies: string[] = []
        const consume = createImTextChoiceConsumer({
          find: async current => calls.length ? { replayed: true } : [{ ...card, scope: current }],
          authorize: async () => true,
          service: {
            async resumeText() { throw new Error('不应进入自由输入') },
            async respond(_owner, prompt, selected, event) {
              calls.push(selected)
              assert.equal(event, scope.eventId)
              return { prompt_id: prompt, session_id: 7, result: { status: selected === 'allow' ? 'confirmed' : 'cancelled' } }
            },
          },
        })
        const run = (current: ImPreflightScope) => handleImTextChoice({ scope: current, signal, text, consume,
          authorize: async () => true, reply: async message => { replies.push(message); throw new Error('模拟发送响应丢失') } })
        if (chatType === 'group') assert.equal(await run({ ...scope, botMentioned: false }), null)
        assert.equal((await run(scope))?.status, 'selected')
        assert.equal((await run(scope))?.status, 'replay')
        assert.deepEqual(calls, [token])
        assert.deepEqual(replies, [expected])
      }
    })
  }
}

test('多卡、动作过期、提交异常和提交时发现重放都不能误报成功', async () => {
  for (const mode of ['ambiguous','unavailable','unknown','duplicate'] as const) {
    let submits = 0
    const replies: string[] = []
    const consume = createImTextChoiceConsumer({
      authorize: async () => true,
      find: async () => mode === 'ambiguous' ? [card,{ ...card, promptId:10 }]
        : mode === 'unavailable' ? [{ ...card, options: [{ ...options[0]!, token:null },options[1]!] }] : [card],
      async consumeText() { throw new Error('不应进入自由输入') },
      async consumeOption() {
        submits++
        if (mode === 'unknown') throw new Error('synthetic-secret')
        return { session_id:7, prompt_id:9, duplicate:true, result:{ status:'confirmed' } }
      },
    })
    const result = await handleImTextChoice({ scope:base, signal, text:'2', consume,
      authorize: async () => true, reply: async text => replies.push(text) })
    assert.equal(submits, mode === 'unknown' || mode === 'duplicate' ? 1 : 0)
    assert.equal(result?.status, mode === 'duplicate' ? 'replay' : 'error')
    assert.equal(result?.reason, mode === 'duplicate' ? undefined : mode)
    assert.equal(replies.length, mode === 'duplicate' ? 0 : 1)
    assert.doesNotMatch(replies.join(''), /已确认|synthetic-secret/)
  }
})

test('原生动作与数字确认在提交前复核授权，并拒绝错会话回执', async () => {
  let submits = 0
  const submit = async () => {
    submits++
    return { session_id:8, prompt_id:9, result:{status:'confirmed'} }
  }
  assert.equal(await submitImChoice(card, async () => false, submit), null)
  assert.equal(submits, 0)
  await assert.rejects(submitImChoice(card, async () => true, submit), /作用域/)
  assert.equal(submits, 1)
})
