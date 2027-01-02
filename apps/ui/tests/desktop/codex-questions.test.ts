// @vitest-environment jsdom
import { createApp, h, nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import { i18n } from '@/i18n'
import Card from '@desktop/external-agents/components/InteractionPromptCard.vue'
import type { ExternalInteraction } from '@desktop/external-agents/types'

function mount(batch = false) {
  const root = document.createElement('div')
  const respond = vi.fn().mockResolvedValue(true)
  const options = ['选项 A', '选项 B', '选项 C']
  const interaction: ExternalInteraction = {
    kind: 'question', requestId: 'r', deliveryId: 'd', title: '需要回答', description: '请选择', createdAt: '',
    questions: [{ id: '0', title: '请选择', options, allowCustom: !batch }],
  }
  if (batch) interaction.questions!.push({ id: '1', title: '备注', options: [], allowCustom: true })
  else interaction.options = options.map((label, i) => ({ label, id: String(i), kind: 'allow_once' }))
  const app = createApp(() => h(Card, { interaction, respond, driverId: 'codex' })).use(i18n)
  app.mount(root)
  return { root, respond, app }
}

it('Codex 三个原生选项可以直接点选，连点只提交一次', async () => {
  const { root, respond, app } = mount()
  try {
    const rows = root.querySelectorAll<HTMLButtonElement>('.interaction-option')
    expect(rows).toHaveLength(4)
    expect(rows[1]!.textContent).toContain('选项 B')
    rows[1]!.click()
    rows[1]!.click()
    await nextTick()
    expect(respond).toHaveBeenCalledTimes(1)
    expect(respond).toHaveBeenCalledWith({ requestId: 'r', optionId: '1' })
  } finally { app.unmount() }
})

it('多题逐步填写，受限单选不显示自定义，全部填写才提交', async () => {
  const { root, respond, app } = mount(true)
  try {
    expect(root.querySelector('.is-custom-choice')).toBeNull()
    root.querySelector<HTMLButtonElement>('.interaction-option')!.click()
    await nextTick()
    const form = root.querySelector('form')!
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    await nextTick()
    expect(respond).not.toHaveBeenCalled()
    const input = root.querySelector('textarea')!
    input.value = '备注内容'
    input.dispatchEvent(new Event('input'))
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(JSON.parse(respond.mock.calls[0]![0].answer)).toEqual([
      { question_id: '0', option_ids: ['0'] }, { question_id: '1', text: '备注内容' },
    ])
  } finally { app.unmount() }
})

it('Codex 自定义回答走本次提问，不走取消后补发', async () => {
  const { root, respond, app } = mount()
  try {
    root.querySelector<HTMLButtonElement>('.is-custom-choice')!.click()
    await nextTick()
    expect(respond).not.toHaveBeenCalled()
    const input = root.querySelector('textarea')!
    input.value = '另一个方案'
    input.dispatchEvent(new Event('input'))
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(respond).toHaveBeenCalledWith({ requestId: 'r', answer: '另一个方案' })
  } finally { app.unmount() }
})

it('WorkBuddy 单题多选在确认前不提交，提交携带原问题和选项编号', async () => {
  const root = document.createElement('div')
  const respond = vi.fn().mockResolvedValue(true)
  const interaction: ExternalInteraction = {
    kind: 'question', requestId: 'multi', deliveryId: 'd', title: '需要回答', description: '选择颜色', createdAt: '',
    questions: [{ id: 'q_0', title: '选择颜色', options: ['红', '蓝'], allowCustom: true, multiple: true }],
  }
  const app = createApp(() => h(Card, { interaction, respond, driverId: 'workbuddy' })).use(i18n)
  app.mount(root)
  try {
    const options = root.querySelectorAll<HTMLButtonElement>('[role=checkbox]')
    options[0]!.click()
    options[1]!.click()
    await nextTick()
    expect(respond).not.toHaveBeenCalled()
    const form = root.querySelector('form')!
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(respond).toHaveBeenCalledTimes(1)
    expect(respond).toHaveBeenCalledWith({ requestId: 'multi',
      answer: JSON.stringify([{ question_id: 'q_0', option_ids: ['0', '1'] }]) })
  } finally { app.unmount() }
})

it('问卷明确提供取消时，选择取消只回传当前编号，不续发文本', async () => {
  const root = document.createElement('div')
  const respond = vi.fn().mockResolvedValue(true)
  const interaction: ExternalInteraction = {
    kind: 'question', requestId: 'cancel', deliveryId: 'd', title: '需要回答', description: '选择颜色', createdAt: '',
    cancelOptionId: 'stop', options: [{ id: 'red', label: '红', kind: 'allow_once' }, { id: 'stop', label: '取消', kind: 'deny' }],
  }
  const app = createApp(() => h(Card, { interaction, respond, driverId: 'minimax' })).use(i18n)
  app.mount(root)
  try {
    const rows = root.querySelectorAll<HTMLButtonElement>('.interaction-option')
    expect(rows).toHaveLength(2)
    rows[1]!.click()
    await nextTick()
    expect(respond).toHaveBeenCalledWith({ requestId: 'cancel', optionId: 'stop' })
  } finally { app.unmount() }
})
