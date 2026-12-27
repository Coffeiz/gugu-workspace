import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import type { ApprovalMode, SessionApproval, SessionApprovalCommand } from '@gugu/core/agent-sessions'
import { parseAgentCommand } from '@gugu/agent/commands/menu'
import { i18n } from '@/i18n'
import type { ResolveChatCommand } from '../composer/chatCommands'

export type ApprovalAccess = (id: number, command: SessionApprovalCommand) => Promise<SessionApproval>

export function useSessionApproval(request: ApprovalAccess, id: Ref<number | null>, open: Ref<boolean>,
  streaming: Ref<boolean>, generation: () => number) {
  const t = i18n.global.t
  const state = ref<SessionApproval>()
  const saving = ref(false)
  const draft = ref<{ generation: number; mode: ApprovalMode }>()
  const draftMode = () => draft.value?.generation === generation() ? draft.value.mode : undefined
  const effective = computed(() => id.value == null && state.value?.effective_scope !== 'host'
    ? draftMode() ?? state.value?.effective_mode : state.value?.effective_mode)
  const temporary = computed(() => state.value?.effective_scope === 'run')
  const title = computed(() => {
    const scope = id.value == null && draftMode() ? 'session' : state.value?.effective_scope
    return t(effective.value === 'auto' ? 'chatComposer.auto' : 'chatComposer.confirm') + ' · ' +
      t(scope === 'run' ? 'chat.approvalRun' : scope === 'session' ? 'chat.approvalSession'
        : scope === 'host' ? 'chat.approvalHost' : 'chat.approvalDefault')
  })
  let ticket = 0
  let reading = false
  async function refresh() {
    if (!open.value || saving.value) return
    const current = ++ticket
    reading = true
    try {
      const result = await request(id.value ?? 0, { action: 'read' })
      if (ticket === current) state.value = result
    } catch {
      if (ticket === current) state.value = undefined
    } finally {
      if (ticket === current) reading = false
    }
  }
  watch([id, open], () => {
    ++ticket
    saving.value = reading = false
    state.value = undefined
    if (id.value != null) draft.value = undefined
    void refresh()
  }, { immediate: true, flush: 'sync' })
  watch(streaming, refresh)
  // 其他窗口及跨会话工具也能修改权限，只在可见对话中核对。
  const poll = window.setInterval(() => {
    if (id.value && !document.hidden && !reading) void refresh()
  }, 5000)
  window.addEventListener('focus', refresh)
  onScopeDispose(() => {
    ++ticket
    window.clearInterval(poll)
    window.removeEventListener('focus', refresh)
  })
  async function save(mode: ApprovalMode) {
    if (!state.value || saving.value || state.value.effective_scope === 'host')
      throw new Error('当前会话不可修改权限')
    if (id.value == null) {
      draft.value = { generation: generation(), mode }
      return
    }
    const current = ++ticket
    reading = false
    saving.value = true
    try {
      const result = await request(id.value, { action: 'set', mode, version: state.value.version })
      if (current === ticket) state.value = result
    } catch (error) {
      if (current === ticket) {
        saving.value = false
        await refresh()
      }
      throw error
    } finally {
      if (current === ticket) saving.value = false
    }
  }
  const command: ResolveChatCommand = text => {
    const parsed = parseAgentCommand(text)
    if (!parsed?.recognized || parsed.name !== 'auto') return
    return async () => {
      const arg = parsed.argument.toLowerCase()
      if (!['', 'status', 'on', 'off'].includes(arg)) return { text: t('chat.automaticModeCommandUsage') }
      const original = generation()
      if (!state.value || !arg || arg === 'status') await refresh()
      if (original !== generation() || !state.value) return { text: t('chat.approvalUnavailable') }
      if (state.value.effective_scope !== 'host' && (arg === 'on' || arg === 'off'))
        await save(arg === 'on' ? 'auto' : 'confirm')
      return { text: title.value }
    }
  }
  return { title, temporary, saving, save, command, draftMode, refresh,
    enabled: computed(() => effective.value === 'auto'),
    available: computed(() => !!state.value && state.value.effective_scope !== 'host') }
}
