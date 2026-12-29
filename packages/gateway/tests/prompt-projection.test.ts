import assert from 'node:assert/strict'
import { test } from 'node:test'
import { projectImChoiceButtons } from '../dist/runtime/delivery/prompt.js'

test('共享投影保留权限确认和自定义回复的有效动作', () => {
  const options = [
    { id: 'approve', label: '允许', token: 'synthetic-approve' },
    { id: 'expired', label: '已失效', token: '' },
    { id: '__custom_reply__', label: '自定义回复', token: 'synthetic-custom' },
  ]
  assert.deepEqual(projectImChoiceButtons({ kind: 'confirm', options })?.options, [options[0], options[2]])
  assert.match(projectImChoiceButtons({ kind: 'choice', body: '示例', options }, true).body, /点击「自定义回复」后发送文字/)
  assert.equal(projectImChoiceButtons({ kind: 'confirm', options, resolved: true }), null)
  assert.equal(projectImChoiceButtons({ kind: 'confirm', options, secret_fields: [{}] }), null)
  assert.equal(projectImChoiceButtons({ kind: 'choice', options, selection_mode: 'multiple' }), null)
})

test('只接受原卡数字，不接受旧指令、失效动作和秘密请求', async () => {
  const { selectImTextChoice } = await import('../dist/runtime/interactions/text-choice.js')
  const prompt = { promptId:73, kind:'confirm', secret:false, allowTextInput:false, customInputActive:false,
    options:[{id:'confirm', label:'确认', token:'synthetic'},{id:'cancel',label:'取消',token:null}] }
  assert.deepEqual(selectImTextChoice(prompt,'1'), {action:'option', token:'synthetic'})
  for (const text of ['#73 确认','#73 cancel','确认','2']) assert.equal(selectImTextChoice(prompt,text),null)
  assert.equal(selectImTextChoice({...prompt,secret:true},'1'), null)
})

test('群确认只显示一次数字选项，明确拒绝才退到文字，撤权和送达未知不得重发', async () => {
  const { deliverImConfirmation, formatImChoiceText } = await import('../dist/runtime/delivery/prompt.js')
  const prompt = projectImChoiceButtons({ kind: 'confirm', tool_name:'session_set', prompt_id: 19, body: '敏感命令内容', options: [
    { id: 'confirm', token: 'synthetic-confirm' }, { id: 'cancel', token: 'synthetic-cancel' },
  ] }, true, true)!
  const expected = '请确认操作\n智能体设置，请在咕咕客户端核对详情。\n\n1. 确认\n2. 取消\n\n请发起人 @机器人 回复序号。'
  assert.equal(formatImChoiceText(prompt,true),expected)
  assert.doesNotMatch(prompt.body, /私聊|synthetic|敏感命令内容/)
  for (const outcome of ['accepted', 'unknown', 'rejected', 'revoked']) {
    let allowed = true
    const messages: string[] = []
    const result = await deliverImConfirmation(prompt, true, async () => allowed, async () => {
      allowed = outcome !== 'revoked'
      return { outcome: allowed ? outcome : 'rejected', platformMessageIds: outcome === 'accepted' ? ['native'] : [] }
    }, async text => {
      messages.push(text)
      return { outcome: 'accepted', platformMessageIds: ['receipt'] }
    })
    assert.equal(result, outcome === 'accepted' ? 'native' : outcome === 'rejected' ? 'text:receipt' : null)
    assert.equal(messages.length, outcome === 'rejected' ? 1 : 0)
    if (messages.length) assert.equal(messages[0], expected)
  }
})
