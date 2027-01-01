import assert from 'node:assert/strict'
import test from 'node:test'
import { buildAgentStaticPrompt } from '../dist/context/prompt-format.js'
import { projectImPromptFacts } from '../dist/scenes/im/prompt.js'

const base = { base: '基础', persona: '人格', skills: '', skillIndex: '', policy: '', timezone: 'UTC', now: new Date(),
  smartView: '仅应用可用', imGroupRules: '仅群聊可见', scene: 'im' as const }

test('渠道、发言人及格式变更不会复用上一轮提示，也不泄露底层事件', () => {
  for (const platform of ['qq', 'feishu', 'telegram', 'wechat'] as const) {
    for (const chatType of ['group', 'c2c'] as const) {
      if (platform === 'wechat' && chatType === 'group') continue
      for (const role of ['owner', 'member'] as const) {
        for (const mode of ['markdown', 'compat'] as const) {
          const actor = { platform, chatType, role, verifiedOwner: role === 'owner', chatId: 'private-chat-id', platformUserId: 'private-speaker' }
          const imFacts = projectImPromptFacts(actor, mode)
          const input = { ...base, imFacts, groupChat: chatType === 'group' }
          const prompt = buildAgentStaticPrompt(input)
          assert.doesNotMatch(JSON.stringify(imFacts), /private-/)
          assert.doesNotMatch(prompt, /仅应用可用|private-/)
          assert.ok(prompt.includes({ qq: 'QQ', feishu: '飞书', telegram: 'Telegram', wechat: '微信' }[platform]))
          assert.equal(prompt.includes('仅群聊可见'), chatType === 'group')
          assert.equal(prompt.includes('已验证的主人'), role === 'owner')
          assert.equal(prompt.includes('Markdown：未启用'), platform === 'wechat' || platform === 'qq' && mode === 'compat')
          // 渠道切换时不能把命名链接带进纯文本消息，也不能把完整网址插在正文中间。
          if (imFacts.format === 'plain') {
            assert.match(prompt, /换行.*完整网址/)
            assert.doesNotMatch(prompt, /命名链接/)
          } else assert.match(prompt, /要点末尾.*命名链接/)
          if (role === 'member' || platform === 'wechat') assert.match(prompt, /不提供主人操作确认/)
          else if (platform === 'qq' && mode === 'compat') assert.match(prompt, /数字回复/)
          const local = buildAgentStaticPrompt({ ...input, scene: 'default' })
          assert.doesNotMatch(local, /仅群聊可见|当前发言人/)
          assert.match(local, /仅应用可用/)
        }
      }
    }
  }
})

test('未验证的主人不获得主人提示，非法配置不按启用处理', () => {
  const actor = { platform: 'qq', chatType: 'group', role: 'owner', verifiedOwner: false } as const
  assert.equal(projectImPromptFacts(actor, 'compat').speaker, 'unknown')
  assert.throws(() => projectImPromptFacts(actor, 'invalid'), TypeError)
})

test('群聊能力与私聊隔离，非 QQ 平台不采纳 QQ 设置', () => {
  const actor = { platform: 'feishu', chatType: 'group', role: 'owner', verifiedOwner: true } as const
  const imFacts = projectImPromptFacts(actor, 'compat')
  assert.equal(imFacts.groupCharts, true)
  assert.equal(imFacts.format, 'feishu')
  assert.throws(() => buildAgentStaticPrompt({ ...base, groupChat: false, imFacts }), TypeError)
  assert.equal(projectImPromptFacts({ ...actor, chatType: 'c2c' }).groupCharts, false)
})
