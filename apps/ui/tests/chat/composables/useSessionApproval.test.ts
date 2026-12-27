import { effectScope, nextTick, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import type { SessionApproval } from '@gugu/core/agent-sessions'
import { useSessionApproval, type ApprovalAccess } from '@/components/common/gugu-chat/sessions/useSessionApproval'

const defaults: SessionApproval = {
  default_mode: 'auto', effective_mode: 'auto', effective_scope: 'default',
  session_mode: null, run_mode: null, version: 'initial',
}
const confirm: SessionApproval = { ...defaults, session_mode: 'confirm', effective_mode: 'confirm', effective_scope: 'session' }

it('账号自动、会话确认时显示确认，任务覆盖和结束时跟随后端，命令只写当前会话', async () => {
  let snapshot = confirm
  const request = vi.fn<ApprovalAccess>(async (_, command) => command.action === 'read' ? snapshot
    : { ...snapshot, effective_mode: command.mode, session_mode: command.mode })
  const scope = effectScope()
  try {
    const streaming = ref(false)
    const ui = scope.run(() => useSessionApproval(request, ref(42), ref(true), streaming, () => 1))!
    await nextTick()
    expect(ui.enabled.value).toBe(false)
    snapshot = { ...confirm, effective_scope: 'run', run_mode: 'auto', effective_mode: 'auto' }
    streaming.value = true
    await nextTick()
    await nextTick()
    expect(ui.temporary.value && ui.enabled.value).toBe(true)
    snapshot = confirm
    streaming.value = false
    await nextTick()
    await nextTick()
    expect(ui.temporary.value || ui.enabled.value).toBe(false)
    await ui.command(' ／ AUTO　On ', 42)!()
    expect(request).toHaveBeenLastCalledWith(42, { action: 'set', version: 'initial', mode: 'auto' })
    expect(ui.enabled.value).toBe(true)
    expect(ui.command('//auto on', 42)).toBeUndefined()
  } finally { scope.stop() }
})

it('草稿不改全局偏好，切换会话后忽略旧请求，管理员禁用时禁止写入', async () => {
  const delayed = Promise.withResolvers<SessionApproval>()
  const id = ref<number | null>(null)
  const request = vi.fn<ApprovalAccess>(async key => key === 1 ? delayed.promise : key === 2
    ? { ...confirm, effective_scope: 'host' } : defaults)
  const scope = effectScope()
  try {
    const ui = scope.run(() => useSessionApproval(request, id, ref(true), ref(false), () => 1))!
    await nextTick()
    await ui.save('confirm')
    expect(ui.draftMode()).toBe('confirm')
    expect(request).toHaveBeenCalledTimes(1)
    id.value = 1
    id.value = 2
    await nextTick()
    delayed.resolve(defaults)
    await delayed.promise
    await nextTick()
    expect(ui.draftMode()).toBeUndefined()
    expect(ui.available.value).toBe(false)
    await expect(ui.save('auto')).rejects.toThrow()
    expect(request.mock.calls.every(([, cmd]) => cmd.action === 'read')).toBe(true)
  } finally { scope.stop() }
})
