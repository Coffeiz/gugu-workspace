import { telegramPrivateInteraction } from '../../../packages/gateway/tests/fixtures/telegram-private-interaction.js'
import { qqPrivateInteraction } from '../../../packages/gateway/tests/fixtures/qq-private-interaction.js'
import { expect, it, vi } from 'vitest'
import { createDesktopImCallback } from '../src/main/modules/im/gateway/interactions/callback.js'
import type { IpcHost } from '../src/main/adapters/ipc/types.js'

it('仅将匹配已投递提示和绑定用户的 Telegram 回调提交给原运行', async () => {
  const connection = { platform: 'telegram', ownerId: 'desktop', botId: '1' } as const
  const config = { model: 'synthetic' } as Awaited<ReturnType<Parameters<typeof createDesktopImCallback>[1]['resolveRunModel']>>
  const request = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'im.inbox.prompt') return params?.messageId === String(telegramPrivateInteraction.message.message_id) ? { sessionId: 8, runId: 'run' } : null
    if (method === 'agent.sessions.runModel') return null
    return { runId: 'run', awaitingText: false }
  })
  const callback = createDesktopImCallback({ request: request as IpcHost['request'] }, { resolveRunModel: async () => config })
  const payload = telegramPrivateInteraction
  const user = String(payload.from.id)
  const scope = 'a'.repeat(64)
  expect(await callback(connection, scope, '8', payload, async () => true)).toMatchObject({ accepted: false })
  expect(await callback(connection, scope, user, { ...payload, message: { ...payload.message, message_id: 10 } }, async () => true)).toMatchObject({ accepted: false })
  expect(await callback(connection, scope, user, payload, async () => true)).toMatchObject({ accepted: true })
  expect(request.mock.calls.filter(([method]) => method === 'agent.sessions.respond')).toEqual([
    ['agent.sessions.respond', expect.objectContaining({ id: 8, runId: 'run', promptId: 7, token: 'synthetic-action' })],
  ])
})

it('QQ 无消息 ID 回调仍需绑定用户和已投递的提示', async () => {
  const connection = { platform: 'qq', ownerId: 'desktop', botId: 'app' } as const
  const request = vi.fn(async (method: string, params?: Record<string, unknown>) =>
    method === 'agent.sessions.respond' ? { runId: 'run', awaitingText: false } :
    method === 'im.inbox.prompt' && params?.action === 'lookup' && params?.promptId === 7 ? { sessionId: 8, runId: 'run' } : null)
  const config = { model: 'synthetic' } as Awaited<ReturnType<Parameters<typeof createDesktopImCallback>[1]['resolveRunModel']>>
  const callback = createDesktopImCallback({ request: request as IpcHost['request'] }, { resolveRunModel: async () => config })
  const payload = qqPrivateInteraction
  const user = payload.user_openid
  const scope = 'a'.repeat(64)
  expect(await callback(connection, scope, user, { ...payload, user_openid: 'other' }, async () => true)).toMatchObject({ accepted: false })
  expect(await callback(connection, scope, user, { ...payload, data: { resolved: { button_data: '8:synthetic-action' } } }, async () => true)).toMatchObject({ accepted: false })
  expect(await callback(connection, scope, user, payload, async () => true)).toMatchObject({ accepted: true })
  expect(request.mock.calls.filter(([method]) => method === 'agent.sessions.respond')).toEqual([
    ['agent.sessions.respond', expect.objectContaining({ id: 8, runId: 'run', promptId: 7, token: 'synthetic-action' })],
  ])
  expect(request).toHaveBeenCalledWith('im.inbox.prompt', expect.objectContaining({ platform: 'qq', messageId: null, promptId: 7, token: 'synthetic-action' }))
})

it('QQ 群确认只能由原群中的任务发起人提交', async () => {
  const connection = { platform: 'qq', ownerId: 'desktop', botId: 'app' } as const
  const user = qqPrivateInteraction.user_openid
  const scope = 'a'.repeat(64)
  const request = vi.fn(async (method: string, params?: Record<string, unknown>) =>
    method === 'agent.sessions.respond' ? { runId: 'run', awaitingText: false } :
    method === 'im.inbox.prompt' && params?.initiator === user && params.connectionId === scope
      ? { sessionId: 8, runId: 'run' } : null)
  const config = { model: 'synthetic' } as Awaited<ReturnType<Parameters<typeof createDesktopImCallback>[1]['resolveRunModel']>>
  const callback = createDesktopImCallback({ request: request as IpcHost['request'] }, { resolveRunModel: async () => config })
  const payload = { ...qqPrivateInteraction, group_openid: 'group' }
  const authorize = async () => true
  expect(await callback(connection, scope, user, payload, authorize, 'other-group')).toMatchObject({ accepted: false })
  expect(await callback(connection, scope, 'other-user', { ...payload, user_openid: 'other-user' }, authorize, 'group')).toMatchObject({ accepted: false })
  expect(await callback(connection, scope, user, payload, authorize, 'group')).toMatchObject({ accepted: true })
  expect(request.mock.calls.filter(([method]) => method === 'agent.sessions.respond')).toHaveLength(1)
})

it.each(['qq','telegram','feishu'] as const)('%s 群内数字确认只从直接提及进入，恢复前再查授权', async platform => {
  const { consumeDesktopImText } = await import('../src/main/modules/im/gateway/interactions/text.js')
  const scope = { ownerId: 'desktop', platform, botId: 'bot', platformUserId: 'owner', chatId: 'room', chatType: 'group' } as const
  const event = { version: 1, kind: 'message.received', scope, eventId: 'event', botMentioned: true, text: '@咕咕 1' } as const
  const config = { model: 'synthetic' } as Awaited<ReturnType<Parameters<typeof createDesktopImCallback>[1]['resolveRunModel']>>
  const request = vi.fn(async (method: string, params?: { action?:string }) =>
    params?.action === 'confirmation-options' ? {promptId:17,sessionId:8,runId:'run',available:['confirm','cancel'],options:['confirm','cancel']} :
      method === 'agent.sessions.respond' ? { runId:'run', awaitingText:false } :
      method === 'im.inbox.prompt' && params?.action === 'numbered' ? { sessionId: 8, runId: 'run', token: 'synthetic' } : null)
  const consume = (mentioned: boolean, authorize: () => Promise<boolean>) => consumeDesktopImText(
    { request: request as IpcHost['request'] }, { resolveRunModel: async () => config },
    { ...event, botMentioned: mentioned, quotedText:'引用内容 #91 取消', text: mentioned ? event.text : '1' }, 'connection', 'event-key', authorize)
  expect(await consume(false, async () => true)).toBeNull()
  expect(request).not.toHaveBeenCalledWith('agent.sessions.respond', expect.anything())
  request.mockClear()
  expect(await consume(true, vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false))).toEqual({ status: 'error' })
  expect(request).toHaveBeenCalledTimes(1)
  expect(await consume(true, async () => true)).toMatchObject({ status: 'selected' })
  expect(request).toHaveBeenCalledWith('im.inbox.prompt', expect.objectContaining({ initiator: 'owner', promptId: 17, option: 'confirm' }))
  expect(request).toHaveBeenLastCalledWith('agent.sessions.respond', expect.objectContaining({ id: 8, runId: 'run', token: 'synthetic' }))
  for (const [text, option] of [['1','confirm'],['2','cancel']]) {
    request.mockClear()
    expect(await consumeDesktopImText({ request:request as IpcHost['request'] }, { resolveRunModel:async () => config },
      { ...event, text:'@咕咕 '+text, quotedText:'请确认操作 #17 确认或 #17 取消' }, 'connection', 'event-key', async () => true))
      .toMatchObject({status:'selected'})
    expect(request).toHaveBeenCalledWith('im.inbox.prompt',expect.objectContaining({action:'numbered',promptId:17,option,initiator:'owner'}))
  }
})

it.each(['group','c2c'] as const)('数字确认与取消在提交后反馈一次，重放和撤权不反馈（%s）', async chatType => {
  const { consumeDesktopImText } = await import('../src/main/modules/im/gateway/interactions/text.js')
  const config = { model: 'synthetic' } as Awaited<ReturnType<Parameters<typeof createDesktopImCallback>[1]['resolveRunModel']>>
  const scope = { ownerId: 'desktop', platform: 'qq', botId: 'bot', platformUserId: 'owner', chatId: chatType === 'group' ? 'group' : null, chatType } as const
  for (const mode of ['confirm', 'cancel', 'replay', 'previousCard', 'revoked', 'feedbackFailed'] as const) {
    let authorized = true
    const calls: string[] = []
    const request = async (method: string, params?: {action?: string; eventKey?: string}) => {
      if (params?.action === 'confirmation-options') {
        expect(params.eventKey).toBe('event-key')
        return mode === 'previousCard' ? { replayed: true } : { promptId: 17, sessionId: 8, runId: 'run', available: ['confirm','cancel'], options: ['confirm','cancel'] }
      }
      if (params?.action === 'numbered') return { sessionId: 8, runId: 'run', token: 'synthetic' }
      if (method === 'agent.sessions.respond') {
        calls.push('提交')
        if (mode === 'revoked') authorized = false
        return { runId: 'run', awaitingText: false, replayed: mode === 'replay' }
      }
      return null
    }
    const result = await consumeDesktopImText({request:request as IpcHost['request']}, { resolveRunModel:async () => config },
      { version: 1, kind: 'message.received', scope, eventId: 'event', botMentioned: chatType === 'group',
        text: mode === 'cancel' ? '2' : '1', quotedText:'原确认提示' }, 'connection','event-key', async () => authorized,
      undefined, async text => {
        calls.push(text)
        if (mode === 'feedbackFailed') throw new Error('模拟回执丢失')
      })
    if (mode === 'previousCard') {
      expect(result?.status).toBe('replay')
      expect(calls).toEqual([])
      continue
    }
    expect(result?.status).toBe(mode === 'replay' ? 'replay' : 'selected')
    expect(calls).toEqual(mode === 'replay' || mode === 'revoked' ? ['提交']
      : ['提交', mode === 'cancel' ? '已取消本次操作。' : '已确认，咕咕会继续处理。'])
  }
})
