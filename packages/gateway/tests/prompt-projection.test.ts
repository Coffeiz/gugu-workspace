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

test('私聊编号只能定位指定确认，不能消费另一张卡、过期动作或秘密请求', async () => {
  const { selectImTextChoice, parseImDecision } = await import('../dist/runtime/interactions/text-choice.js')
  const prompt = { promptId:73, kind:'confirm', secret:false, allowTextInput:false, customInputActive:false,
    options:[{id:'confirm', label:'确认', token:'synthetic'},{id:'cancel',label:'取消',token:null}] }
  assert.deepEqual(selectImTextChoice(prompt,'#73 确认'), {action:'option', token:'synthetic'})
  assert.equal(selectImTextChoice(prompt,'#74 确认'), null)
  assert.equal(selectImTextChoice(prompt,'#73 取消'), null)
  assert.equal(selectImTextChoice({...prompt,secret:true},'#73 confirm'), null)
  assert.equal(parseImDecision('引用 #73 确认'),null)
  assert.equal(parseImDecision('#2147483648 确认'),null)
})
