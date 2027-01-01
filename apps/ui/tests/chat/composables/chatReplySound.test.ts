// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createBackgroundNotices, createChatReplySound, refreshNotificationPermission, requestNotificationPermission, setReplyEnabled } from '@/utils/chatReplySound'

it('聊天内聚焦静音，切出、收起和后台会话各提醒一次，重复事件不补响', () => {
  const play = vi.fn()
  const notify = createChatReplySound(play)
  const panel = document.createElement('div')
  const input = panel.appendChild(document.createElement('input'))
  document.body.append(panel)
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  try {
    input.focus()
    notify('read', true, panel)
    input.blur()
    notify('read', true, panel)
    notify('detached', true, panel, true)
    expect(play).not.toHaveBeenCalled()
    notify('outside', true, panel)
    notify('outside', true, panel)
    notify('closed', false, null)
    input.focus()
    notify('other-session', false, panel)
    expect(play).toHaveBeenCalledTimes(3)
    focus.mockReturnValue(false)
    notify('background', true, panel, true)
    expect(play).toHaveBeenCalledTimes(4)
  } finally {
    panel.remove()
    focus.mockRestore()
  }
})

it('桌面端站内通知经主进程投递，权限状态从原生宿主刷新，拒绝时不投递', async () => {
  let state: 'default' | 'granted' | 'denied' = 'default'
  const notifyInbox = vi.fn()
  const permission = vi.fn(async (action?: 'status' | 'request') => {
    if (action === 'request' && state === 'default') state = 'granted'
    return state
  })
  ;(window as Window & { guguChatFabHost?: unknown }).guguChatFabHost = { notifyInbox, notificationPermission: permission }
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  try {
    expect(await refreshNotificationPermission()).toBe('default')
    const show = createBackgroundNotices('inbox')
    show(1, '站内通知', vi.fn())
    await vi.waitFor(() => expect(permission).toHaveBeenCalledWith('status'))
    expect(notifyInbox).not.toHaveBeenCalled()
    expect(await requestNotificationPermission()).toBe('granted')
    show(2, '站内通知', vi.fn())
    await vi.waitFor(() => expect(notifyInbox).toHaveBeenCalledWith(expect.any(String)))
    setReplyEnabled('system', false)
    show(3, '站内通知', vi.fn())
    await Promise.resolve()
    expect(notifyInbox).toHaveBeenCalledOnce()
  } finally {
    focus.mockRestore()
    setReplyEnabled('system', true)
    delete (window as Window & { guguChatFabHost?: unknown }).guguChatFabHost
  }
})

it('同轮消息与失败互斥，失败遵守聚焦和静音设置，不触发回复通知或暴露运行标识', () => {
  const play = vi.fn(), notifyReply = vi.fn()
  const notify = createChatReplySound(play)
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
  const reply = { id: 1, locale: 'zh-CN', open: vi.fn() }
  const fail = (id: string) => notify(id, true, null, true, reply, 'error')
  vi.stubGlobal('guguChatFabHost', { notifyReply })
  try {
    setReplyEnabled('sound', true)
    setReplyEnabled('system', true)
    notify('private-success', false, null)
    fail('private-success')
    fail('private-error')
    fail('private-error')
    notify('private-error', false, null, false, reply)
    focus.mockReturnValue(true)
    fail('private-focused')
    focus.mockReturnValue(false)
    setReplyEnabled('sound', false)
    fail('private-muted')
    expect(play.mock.calls).toEqual([['message'], ['error']])
    expect(notifyReply).not.toHaveBeenCalled()
    expect(JSON.stringify(debug.mock.calls)).not.toContain('private-')
    notify.clear()
    setReplyEnabled('sound', true)
    fail('private-error')
    expect(play.mock.calls).toEqual([['message'], ['error'], ['error']])
  } finally {
    localStorage.clear()
    vi.unstubAllGlobals()
    focus.mockRestore()
    debug.mockRestore()
  }
})
