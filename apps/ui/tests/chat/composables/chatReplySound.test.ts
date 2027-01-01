// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createBackgroundNotices, createChatReplySound, refreshNotificationPermission, requestNotificationPermission, setReplyEnabled } from '@/utils/chatReplySound'

const target = { id: 1, locale: 'zh-CN', open: () => {} }

it('先收到事件的浮窗也识别正聚焦的内嵌会话，同一运行切出后不补响', () => {
  const play = vi.fn()
  const panel = document.createElement('div')
  const input = panel.appendChild(document.createElement('input'))
  document.body.append(panel)
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  let current = 1, standalone = false, open = true
  const notify = createChatReplySound(play, { view: () => null })
  const active = createChatReplySound(play, { view: () => open ? { id: current, panel, standalone } : null })
  const other = createChatReplySound(play, { ownerScope: () => 'another' })
  try {
    input.focus()
    notify('read', target)
    input.blur()
    active('read', target)
    standalone = true
    active('detached', target)
    expect(play).not.toHaveBeenCalled()
    standalone = false
    notify('outside', target)
    active('outside', target)
    input.focus()
    open = false
    notify('closed', target)
    open = true
    current = 2
    notify('other-session', target)
    expect(play).toHaveBeenCalledTimes(3)
    current = 1
    other('read', target)
    notify('read', { ...target, platform: 'codex' })
    expect(play).toHaveBeenCalledTimes(5)
    focus.mockReturnValue(false)
    notify('background', target)
    expect(play).toHaveBeenCalledTimes(6)
    focus.mockReturnValue(true)
    active.dispose()
    notify('after-unmount', target)
    expect(play).toHaveBeenCalledTimes(7)
  } finally {
    active.dispose()
    other.dispose()
    notify.dispose()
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
  const notify = createChatReplySound(play, { view: () => ({ id: 1, standalone: true }) })
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
  const reply = { id: 1, locale: 'zh-CN', open: vi.fn() }
  const fail = (id: string) => notify(id, reply, 'error')
  vi.stubGlobal('guguChatFabHost', { notifyReply })
  try {
    setReplyEnabled('sound', true)
    setReplyEnabled('system', true)
    setReplyEnabled('system', false)
    notify('private-success', reply)
    setReplyEnabled('system', true)
    fail('private-success')
    fail('private-error')
    fail('private-error')
    notify('private-error', reply)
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
    notify.dispose()
    debug.mockRestore()
  }
})

it('多个面板共享提醒资格，重新挂载不补响，账号切换后独立判定', async () => {
  const { beginAccountBoundary } = await import('@/utils/accountBoundary')
  const play = vi.fn()
  setReplyEnabled('sound', true)
  const a = createChatReplySound(play)
  const b = createChatReplySound(play)
  a('synthetic-shared', target)
  b('synthetic-shared', target)
  a.dispose()
  createChatReplySound(play)('synthetic-shared', target)
  expect(play).toHaveBeenCalledTimes(1)
  beginAccountBoundary()
  createChatReplySound(play)('synthetic-shared', target)
  expect(play).toHaveBeenCalledTimes(2)
  b.clear()
  localStorage.clear()
})

it('同源重复提醒经锁串行认领，跨面板共享的存储只保留指纹', async () => {
  const { webcrypto } = await import('node:crypto')
  const play = vi.fn()
  const run = 'synthetic-multiple-tabs'
  const first = createChatReplySound(play)
  const second = createChatReplySound(play)
  const claim = vi.fn(async (_key: string, callback: () => boolean) => callback())
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('navigator', { locks: { request: claim } })
  try {
    setReplyEnabled('sound', true)
    first(run, target)
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1))
    first.clear()
    second(run, target)
    await vi.waitFor(() => expect(claim).toHaveBeenCalledTimes(2))
    expect(play).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('gugu:reply:recent')).not.toContain(run)
  } finally {
    second.clear()
    localStorage.clear()
    vi.unstubAllGlobals()
  }
})

it('同名投递按账号、平台、会话和交互标识分开，重复结果与销毁后的回调不播', () => {
  const play = vi.fn()
  let owner = 'synthetic-owner'
  const notify = createChatReplySound(play, { ownerScope: () => owner })
  const reply = { id: 1, locale: 'zh-CN', open: vi.fn() }
  const send = (extra = {}) => notify('shared-delivery', { ...reply, ...extra })
  setReplyEnabled('sound', true)
  send()
  send()
  send({ id: 2 })
  send({ platform: 'codex' })
  send({ interactionId: 'a' })
  send({ interactionId: 'b' })
  send({ interactionId: 'a' })
  owner = 'synthetic-other'
  send()
  notify.dispose()
  send({ id: 3 })
  expect(play).toHaveBeenCalledTimes(6)
  localStorage.clear()
})

it('跨标签排队认领期间切换账号，旧账号不播放也不抢占新账号的机会', async () => {
  const { webcrypto } = await import('node:crypto')
  const { beginAccountBoundary } = await import('@/utils/accountBoundary')
  const play = vi.fn()
  const notify = createChatReplySound(play)
  const gate = Promise.withResolvers<void>()
  const claim = vi.fn(async (_key: string, callback: () => boolean) => { await gate.promise; return callback() })
  vi.stubGlobal('crypto', webcrypto)
  vi.stubGlobal('navigator', { locks: { request: claim } })
  try {
    notify('late-account', target)
    await vi.waitFor(() => expect(claim).toHaveBeenCalledOnce())
    beginAccountBoundary()
    gate.resolve()
    await vi.waitFor(() => expect(claim.mock.settledResults[0]?.value).toBe(false))
    expect(play).not.toHaveBeenCalled()
    expect(localStorage.getItem('gugu:reply:recent')).toBeNull()
  } finally {
    gate.resolve()
    notify.clear()
    vi.unstubAllGlobals()
    localStorage.clear()
  }
})
