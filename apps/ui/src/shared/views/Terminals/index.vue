<template>
  <SkeletonGate v-if="loading" preserve-shell v-slot="{ visible }">
    <TerminalSkeleton :show-content="visible" />
  </SkeletonGate>
  <div v-else class="terminals-page">
    <section v-if="!enabled" class="terminal-state terminal-panel glass-card empty-state-viewport">
      <div v-if="error" class="terminal-page-error" role="alert">{{ error }}</div>
      <FirstUseEmptyState v-if="!error" :title="t('terminals.unavailable')">
        <template #icon><Icon name="admin.terminal" :size="22" /></template>
      </FirstUseEmptyState>
    </section>
    <template v-else>
      <div v-if="error && !selected" class="terminal-page-error" role="alert">{{ error }}</div>
      <aside class="terminal-list terminal-panel glass-card">
        <div v-for="item in terminals" :key="item.id" class="terminal-item selectable-list-card"
          :class="{ selected: item.id === selectedId }" @click="select(item.id)">
          <button type="button" class="terminal-item-icon" :aria-label="item.name" :aria-pressed="item.id === selectedId">
            <Icon name="admin.terminal" :size="15" />
          </button>
          <div class="terminal-item-copy">
            <SessionTitleEdit :title="item.name" :max-length="200" :on-rename="renameHandler(item.id)" />
            <small>
              <OverflowFadeText :title="terminalDescription(item)">{{ terminalDescription(item) }}</OverflowFadeText>
            </small>
          </div>
          <span class="terminal-status" :class="item.status"></span>
          <button type="button" class="terminal-toggle" :class="{ 'is-start': stopped(item) }"
            :disabled="toggleDisabled(item)" :aria-busy="pending.has(item.id)"
            :title="toggleLabel(item)" :aria-label="toggleLabel(item) + ' ' + item.name"
            @mousedown.prevent @click.stop="toggleTerminal(item)">
            <Icon :name="pending.has(item.id) ? 'status.loading' : stopped(item) ? 'action.play' : 'action.stop'" :size="12" />
          </button>
          <button type="button" class="exp-session-del" :title="t('terminals.delete')" :aria-label="t('terminals.deleteTitle') + ' ' + item.name"
            @click.stop="deleteTerminal(item)"><Icon name="action.delete" :size="12" /></button>
        </div>
        <ActionButton class="terminal-add" variant="secondary" fit :disabled="!ptyEnabled" @click="createTerminal">
          <Icon class="terminal-add-icon" name="action.add" :size="20" />{{ t('terminals.add') }}
        </ActionButton>
      </aside>
      <main class="terminal-main terminal-panel glass-card">
        <ConfirmDialog v-if="draft" :scope="runDialog" teleport-to="body" :confirm-disabled="!draftOption || !ptyEnabled">
          <div class="shell-draft">
            <code dir="ltr">{{ draft }}</code>
            <div class="shell-draft-actions">
              <span>{{ t('terminalUi.directory') }}</span>
              <WorkspaceSelectPopup :groups="directories.groups.value" :model-value="draftDirectory"
                :selected-label="draftOption?.label" :placeholder="t('terminalUi.directory')" :aria-label="t('terminalUi.directory')"
                @open="directories.refresh" @update:model-value="draftDirectory = $event"
                @add-workspace="addDraftDirectory" @add-error="showAppError(t('terminalUi.directoryError'))" />
            </div>
            <small v-if="draftDirectory.startsWith('project:')">{{ t('terminalUi.projectWarning') }}</small>
          </div>
        </ConfirmDialog>
        <div v-if="selected" class="terminal-main-head">
          <div class="terminal-title">
            <div class="terminal-heading">
              <h2>
                <SessionTitleEdit :key="selected.id" header :title="selected.name" :max-length="200"
                  tabindex="0" :aria-label="t('terminals.rename')" :on-rename="renameHandler(selected.id)" />
              </h2>
              <WorkspaceSelectPopup
                v-if="selected.source === 'user' && selected.mode === 'interactive-pty' && !selected.sessionId && !selected.runId"
                class="chat-workspace-picker terminal-directory"
                :groups="directories.groups.value"
                :model-value="directories.value(selected)"
                :selected-label="directories.label(selected)"
                :aria-label="t('terminalUi.directory')"
                auto-flip
                :disabled="directories.saving.value || !ptyEnabled"
                :busy="directories.saving.value"
                @open="directories.refresh"
                @update:model-value="directories.change(selected, $event)"
                @add-workspace="directories.bindAddedWorkspace(selected, $event)"
                @add-error="showAppError(t('terminalUi.directoryError'))"
              />
            </div>
            <span v-if="!desktop">{{ selected.mode === 'agent-events' ? t('terminals.agentEvents') : `${selected.shellMode} · ${selected.networkProfile}` }} · {{ selected.outputChars }} {{ t('terminalUi.characters') }}</span>
            <small v-if="selected.sessionId || selected.runId" class="terminal-associations">{{ t('terminals.session') }} {{ selected.sessionId ?? '—' }} · Run {{ selected.runId ?? '—' }}</small>
          </div>
          <div class="terminal-actions" :inert="desktop && !ptyEnabled">
            <ActionButton variant="secondary" fit :disabled="toggleDisabled(selected)" @click="toggleTerminal(selected)">
              <Icon :name="pending.has(selected.id) ? 'status.loading' : stopped(selected) ? 'action.play' : 'action.stop'" :size="16" />
              {{ toggleLabel(selected) }}
            </ActionButton>
            <ActionButton variant="secondary" fit :disabled="pending.has(selected.id)" @click="resetSelected"><Icon name="action.refresh" :size="14" />{{ t('terminals.reset') }}</ActionButton>
          </div>
        </div>
        <InteractivePtyTerminal v-for="item in mountedPtys" v-show="item.id === selectedId" :key="item.id"
          :desktop="desktop" :directory-id="item.directoryId" :active="item.id === selectedId" :terminal-id="item.id"
          :take-command="takeInitialCommand" :paused="stopped(item)" :restart-token="ptyRevisions[item.id] ?? 0"
          @status="handlePtyStatus" @exit="handlePtyExit" @error="error = $event" />
        <FirstUseEmptyState v-if="selected?.mode === 'interactive-pty' && !ptyEnabled" :title="t(desktop ? 'terminalUi.desktopNative' : 'terminalUi.ptyUnavailable')">
          <template #icon><Icon name="admin.terminal" :size="22" /></template>
        </FirstUseEmptyState>
        <div v-if="selected && selected.mode !== 'interactive-pty'" ref="outputRef" class="terminal-output">
          <div v-if="error" class="terminal-output-error" role="alert">[{{ t('terminalUi.errorLabel') }}] {{ error }}</div>
          <div v-for="event in events" :key="event.localId ?? event.sequence" class="terminal-event" :class="{ 'is-pending': event.state === 'running', 'is-failed': event.state === 'failed' }">
            <div v-if="event.type === 'command'" class="terminal-command"><span>$</span> {{ event.command }}</div>
            <div v-else class="terminal-command terminal-status-event">{{ t('terminals.statusUpdated') }}</div>
            <pre v-if="event.stdout">{{ event.stdout }}</pre>
            <pre v-if="event.stderr" class="stderr">{{ event.stderr }}</pre>
            <small v-if="event.state === 'running'" class="terminal-event-state">{{ t('terminals.running') }} <ActionButton v-if="event.runId" class="terminal-cancel" variant="secondary" fit @click="cancelEvent(event)">{{ t('terminals.stop') }}</ActionButton></small>
            <small v-else-if="event.state === 'cancelled'" class="terminal-event-state">{{ t('terminals.cancelled') }} · {{ formatTime(event.occurredAt) }}</small>
            <small v-else-if="event.state === 'failed'" class="terminal-event-state">{{ t('terminals.failed') }} · {{ formatTime(event.occurredAt) }}</small>
            <small v-else-if="event.type === 'command'"><span>{{ event.exitCode === 0 ? t('terminals.completed') : t('terminals.failed') }} · {{ formatTime(event.occurredAt) }}</span><span v-if="event.exitCode !== null" class="terminal-exit-code">{{ event.exitCode }}</span></small>
            <small v-else>{{ t('terminals.stateUpdated') }} · {{ formatTime(event.occurredAt) }}</small>
          </div>
          <FirstUseEmptyState v-if="!events.length && !error" :title="t('terminals.waitingOutput')">
            <template #icon><Icon name="admin.terminal" :size="22" /></template>
          </FirstUseEmptyState>
        </div>
        <FirstUseEmptyState v-else-if="!selected && !error" :title="t('terminals.select')">
          <template #icon><Icon name="admin.terminal" :size="22" /></template>
        </FirstUseEmptyState>
        <form v-if="selected && selected.mode === 'agent-events' && selected.status !== 'terminated' && selected.status !== 'exited'" class="terminal-input" @submit.prevent="submitCommand">
          <input ref="commandInput" v-model="command" :placeholder="t('terminals.commandPlaceholder')" autocomplete="off" />
          <ActionButton fit type="submit" :disabled="!command.trim()"><Icon name="action.send" :size="14" />{{ t('terminals.execute') }}</ActionButton>
        </form>
      </main>
    </template>
  </div>
</template>

<script setup lang="ts">
import WorkspaceSelectPopup from '@/components/common/controls/WorkspaceSelectPopup.vue'
import { showAppError } from '@/composables/core/useAppToast'
import { takeShellCommand } from './shellCommand'
import { useTerminalDirectories } from './useTerminalDirectories'
import FirstUseEmptyState from '@/components/common/layout/FirstUseEmptyState.vue'
import SkeletonGate from '@/components/common/feedback/skeleton/SkeletonGate.vue'
import TerminalSkeleton from './components/TerminalSkeleton.vue'
import { computed, onDeactivated, inject, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import Icon from '@/components/common/icons/Icon.vue'
import OverflowFadeText from '@/components/common/OverflowFadeText.vue'
import SessionTitleEdit from '@/components/common/chat/sessions/SessionTitleEdit.vue'
import InteractivePtyTerminal from './components/InteractivePtyTerminal.vue'
import { replaceOrAppendTerminalEvent, type TerminalEventView } from './terminalEvents'
import ConfirmDialog from '@/components/common/overlays/ConfirmDialog.vue'
import { confirmDialog, createConfirmDialogScope } from '@/composables/core/useConfirmDialog'
import { terminalsApi, type TerminalEventItem, type TerminalItem } from '@/services/api'
import { useLiveStore } from '@/stores/live'
import { InteractionSync } from '@/interaction/sync/InteractionSync'
import { upsertById } from '@/utils/reconcileById'
import { useI18n } from 'vue-i18n'
import { localPtyAccessKey } from './localPtyAccess'

const router = useRouter()
const localPtyAvailable = Boolean(inject(localPtyAccessKey, null))
const props = defineProps({ desktop: Boolean })
const terminals = ref<TerminalItem[]>([])
const selectedId = ref<string | null>(null)
const events = ref<TerminalEventView[]>([])
const enabled = ref(false)
const loading = ref(true)
const ptyEnabled = ref(false)
const error = ref('')
const outputRef = ref<HTMLElement | null>(null)
const commandInput = ref<HTMLInputElement | null>(null)
const command = ref('')
const ptyRevisions = ref<Record<string, number>>({})
let streamGeneration = 0
let eventsAbortController: AbortController | null = null
const route = useRoute()
const live = useLiveStore()
const { t, locale } = useI18n()

const directories = useTerminalDirectories(props.desktop, terminals, selectedId, bumpPtyRevision)
const selected = computed(() => terminals.value.find(item => item.id === selectedId.value) ?? null)

const draft = ref('')
const draftDirectory = ref('personal')
const draftOption = computed(() => directories.options.value.find(row => row.value === draftDirectory.value))
const runDialog = createConfirmDialogScope()
let initial: { id: string; command: string } | undefined
function takeInitialCommand(id: string) {
  if (initial?.id !== id) return
  const command = initial.command
  initial = undefined
  return command
}
watch(() => route.query.shellDraft, key => {
  draft.value = takeShellCommand(router, key)
  draftDirectory.value = 'personal'
}, { immediate: true })
onDeactivated(() => { draft.value = ''; initial = undefined })
watch([draft, loading], ([command, busy], _, cleanup) => {
  if (!command || busy) return
  if (!enabled.value || !ptyEnabled.value) {
    showAppError(t('terminalUi.ptyUnavailable'))
    draft.value = ''
    return
  }
  cleanup(() => runDialog.cancelAll())
  void runDraft(command)
}, { flush: 'post' })
async function addDraftDirectory(id: string) {
  await directories.refresh()
  draftDirectory.value = id
}

async function runDraft(command: string) {
  const key = route.query.shellDraft
  const confirmed = await runDialog.confirm({
    title: t('terminalUi.reviewCode'), message: t('terminalUi.runWarning'), tone: 'warning',
    confirmText: t('terminalUi.confirmRun'),
  })
  if (disposed || route.query.shellDraft !== key || command !== draft.value) return
  const option = draftOption.value
  draft.value = ''
  if (!confirmed || !option || !ptyEnabled.value) return
  const valid = () => !disposed && route.query.shellDraft === key && ptyEnabled.value
  try {
    let item: TerminalItem
    if (props.desktop) {
      item = { ...newDesktopTerminal('idle'), directoryId: option.value }
    } else {
      item = await terminalsApi.create({ name: t('terminalUi.defaultName', { number: terminals.value.length + 1 }), mode: 'interactive-pty' })
      if (!valid() || item.mode !== 'interactive-pty' || item.source !== 'user' || connectedIds.value.has(item.id)) throw new Error()
      if (option.value !== 'personal') item = await terminalsApi.bindDirectory(item.id, option.value)
      if (!valid() || connectedIds.value.has(item.id)) throw new Error()
    }
    initial = { id: item.id, command }
    terminals.value = upsertById(terminals.value, item)
    select(item.id)
    await nextTick()
    if (initial) showAppError(t('terminalUi.startFailed'))
  } catch { showAppError(t('terminalUi.startFailed')) }
  finally { initial = undefined }
}

async function load(options: { autoOpen?: boolean } = {}) {
  try {
    const data = await terminalsApi.list()
    enabled.value = data.enabled
    ptyEnabled.value = data.ptyEnabled
    terminals.value = data.items
    const requestedId = typeof route.query.terminalId === 'string' ? route.query.terminalId : null
    if (requestedId && terminals.value.some(item => item.id === requestedId)) selectedId.value = requestedId
    else if (!selectedId.value || !terminals.value.some(item => item.id === selectedId.value)) selectedId.value = draft.value ? null : terminals.value[0]?.id ?? null
    const current = selected.value
    if (options.autoOpen && current?.source === 'user' && current.mode === 'interactive-pty' && ['terminated', 'exited'].includes(current.status)) {
      try {
        const reopened = await terminalsApi.reopen(current.id)
        const index = terminals.value.findIndex(item => item.id === reopened.id)
        if (index >= 0) terminals.value[index] = reopened
        bumpPtyRevision(current.id)
      } catch (cause) {
        error.value = cause instanceof Error ? cause.message : t('terminalUi.autoStartError')
      }
    }
    // 事件流持续监听，不属于一次性页面加载，不能等待它结束。
    if (selectedId.value) void loadEvents(selectedId.value, true)
  } catch (cause) {
    const status = (cause as { status?: number }).status
    if (status === 401 || status === 403) {
      enabled.value = false
      ptyEnabled.value = false
      terminals.value = []
      selectedId.value = null
      await router.replace('/projects')
      return
    }
    error.value = cause instanceof Error ? cause.message : t('terminalUi.readError')
  } finally {
    loading.value = false
  }
}

async function loadEvents(id: string, reset = false, controller?: AbortController) {
  if (selected.value?.mode === 'interactive-pty') return
  if (reset) {
    eventsAbortController?.abort()
    eventsAbortController = new AbortController()
  }
  const activeController = controller ?? eventsAbortController ?? new AbortController()
  eventsAbortController = activeController
  const generation = ++streamGeneration
  if (reset) { events.value = [] }
  const cursor = reset ? 0 : (events.value.at(-1)?.sequence ?? 0)
  try {
    await terminalsApi.events(id, cursor, activeController.signal, event => {
      if (generation !== streamGeneration || id !== selectedId.value) return
      if (events.value.some(item => item.sequence === event.sequence)) return
      replaceOrAppendEvent(event)
      void nextTick(() => { if (outputRef.value) outputRef.value.scrollTop = outputRef.value.scrollHeight })
    })
    if (generation !== streamGeneration || id !== selectedId.value) return
    if (activeController.signal.aborted || selected.value?.status === 'terminated' || selected.value?.status === 'exited') return
    await loadEvents(id, false, activeController)
  } catch (cause) {
    if (activeController.signal.aborted || (cause instanceof DOMException && cause.name === 'AbortError')) return
    if (generation === streamGeneration && id === selectedId.value) error.value = cause instanceof Error ? cause.message : t('terminalUi.eventsError')
  }
}

function select(id: string) { selectedId.value = id; void loadEvents(id, true) }

function replaceOrAppendEvent(event: TerminalEventItem) {
  replaceOrAppendTerminalEvent(events.value, event)
}

function bumpPtyRevision(id: string) {
  ptyRevisions.value = { ...ptyRevisions.value, [id]: (ptyRevisions.value[id] ?? 0) + 1 }
}

function updateTerminalStatus(id: string, status: TerminalItem['status']) {
  const index = terminals.value.findIndex(item => item.id === id)
  if (index >= 0 && terminals.value[index].status !== status) {
    terminals.value[index] = { ...terminals.value[index], status }
  }
}

function handlePtyStatus(payload: { terminalId: string }) {
  updateTerminalStatus(payload.terminalId, 'running')
}

function handlePtyExit(terminalId: string) {
  updateTerminalStatus(terminalId, 'exited')
}

// 终端输出优先消费统一业务事件；切换终端和断线时仍用 sequence API 补拉，避免 Redis pub/sub 丢消息。
watch(() => live.resourceEvent, (event) => {
  if (event?.resource === 'projects' || event?.resource === 'files') void directories.refresh()
  if (props.desktop || !event || event.resource !== 'terminals') return
  if (InteractionSync.isOwnEvent(event.origin)) return
  const payload = event.payload && typeof event.payload === 'object' ? event.payload as Record<string, any> : null
  const terminalId = String(event.entity_id ?? payload?.terminal_id ?? '')
  if (event.operation === 'refresh') {
    void load()
    return
  }
  if (event.operation === 'delete') {
    removeTerminal(terminalId)
    return
  }
  const terminal = payload?.terminal as TerminalItem | undefined
  if (terminal) {
    const index = terminals.value.findIndex(item => item.id === terminal.id)
    if (event.operation === 'create' && index < 0) terminals.value.unshift(terminal)
    else if (index >= 0) terminals.value[index] = terminal
    if (payload?.reset === true) bumpPtyRevision(terminal.id)
  }
  const terminalEvent = payload?.event as TerminalEventItem | undefined
  if (event.operation === 'append' && terminalEvent && terminalId === selectedId.value
      && !events.value.some(item => item.sequence === terminalEvent.sequence)) {
    replaceOrAppendEvent(terminalEvent)
    void nextTick(() => { if (outputRef.value) outputRef.value.scrollTop = outputRef.value.scrollHeight })
  }
})
const renameHandler = (id: string) => (name: string) => renameTerminal(id, name)
async function renameTerminal(id: string, name: string) {
  try {
    const saved = props.desktop ? name : (await terminalsApi.rename(id, name)).name
    // 只改名称，保留请求期间收到的进程状态和目录变更。
    const item = terminals.value.find(row => row.id === id)
    if (item) item.name = saved
  } catch { showAppError(t('terminals.renameError')) }
}
async function submitCommand() {
  if (!selected.value || !command.value.trim() || selected.value.status === 'terminated' || selected.value.status === 'exited') return
  const submittedCommand = command.value.trim()
  command.value = ''
  error.value = ''
  const pending: TerminalEventView = {
    localId: `pending-${Date.now()}`,
    sequence: -Date.now(), type: 'command', source: 'user', runId: selected.value.runId,
    command: submittedCommand, stdout: '', stderr: '', exitCode: null,
    occurredAt: new Date().toISOString(), state: 'running',
  }
  events.value.push(pending)
  void nextTick(() => { if (outputRef.value) outputRef.value.scrollTop = outputRef.value.scrollHeight })
  const targetId = selected.value.id
  try {
    const data = await terminalsApi.input(targetId, { command: submittedCommand })
    const index = terminals.value.findIndex(value => value.id === data.terminal.id)
    if (index >= 0) terminals.value[index] = data.terminal
    const pendingIndex = events.value.findIndex(item => item.localId === pending.localId)
    if (pendingIndex >= 0) events.value[pendingIndex] = { ...events.value[pendingIndex], runId: data.requestId }
    replaceOrAppendEvent(data.event)
    // 输入接口会发布 append 事件，现有 SSE 会增量更新输出；不要重置或重建事件流，
    // 否则会清空输出列表并让终端内容短暂闪空。
  } catch (cause) {
    const pendingIndex = events.value.findIndex(item => item.localId === pending.localId)
    if (pendingIndex >= 0) events.value[pendingIndex] = { ...events.value[pendingIndex], state: 'failed', stderr: t('terminals.commandSubmitFailed') }
    error.value = cause instanceof Error ? cause.message : t('terminals.commandFailed')
    if (!command.value) command.value = submittedCommand
  }
  finally {
    await nextTick(() => {
      if (selected.value?.status !== 'terminated' && selected.value?.status !== 'exited') commandInput.value?.focus()
    })
  }
}
async function cancelEvent(event: TerminalEventView) {
  if (!selected.value || !event.runId || event.state !== 'running') return
  try {
    await terminalsApi.cancel(selected.value.id, event.runId)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : t('terminalUi.cancelError')
  }
}
function newDesktopTerminal(status: TerminalItem['status']): TerminalItem {
  const now = new Date().toISOString()
  return {
    id: crypto.randomUUID(), source: 'user', mode: 'interactive-pty', status,
    name: t('terminalUi.defaultName', { number: ++desktopTerminalNumber }),
    shellMode: 'system', networkProfile: 'system', sessionId: null, workspaceId: null,
    runId: null, lastSequence: 0, outputChars: 0, createdAt: now, updatedAt: now, closedAt: null,
  }
}
let desktopTerminalNumber = 0

async function createTerminal() {
  if (props.desktop) {
    const item = newDesktopTerminal('idle')
    terminals.value.push(item)
    select(item.id)
    return
  }
  try {
    const item = await terminalsApi.create({ name: t('terminalUi.defaultName', { number: terminals.value.length + 1 }), mode: 'interactive-pty' })
    // 兼容实时事件先于 HTTP 响应到达的顺序，按服务端 id 做最终幂等对账。
    terminals.value = upsertById(terminals.value, item)
    select(item.id)
  } catch (cause) { error.value = cause instanceof Error ? cause.message : t('terminalUi.createError') }
}
// Web 仅连接访问过或主动启动的终端。切换时保留原实例，后台启停也能收到属性更新。
const connectedIds = ref(new Set<string>())
const pending = ref(new Set<string>())
watch(selectedId, id => { if (id && !props.desktop) connectedIds.value.add(id) })
const mountedPtys = computed(() => ptyEnabled.value ? terminals.value.filter(item =>
  item.mode === 'interactive-pty' && (props.desktop || connectedIds.value.has(item.id))) : [])

function stopped(item: TerminalItem) {
  return item.status === 'terminated' || item.status === 'exited'
}
function toggleLabel(item: TerminalItem) {
  return t(stopped(item) ? 'terminals.start' : 'terminals.stop')
}
function toggleDisabled(item: TerminalItem) {
  return pending.value.has(item.id) || (item.mode === 'interactive-pty' && !ptyEnabled.value && (props.desktop || stopped(item)))
}
async function toggleTerminal(item: TerminalItem) {
  if (toggleDisabled(item)) return
  const { id } = item
  const start = stopped(item)
  pending.value.add(id)
  try {
    if (props.desktop) {
      updateTerminalStatus(id, start ? 'running' : 'terminated')
    } else {
      const result = start ? await terminalsApi.reopen(id) : await terminalsApi.terminate(id)
      if (!terminals.value.some(row => row.id === id)) return
      updateTerminalStatus(id, result.status)
      if (start && item.mode === 'interactive-pty') connectedIds.value.add(id)
      if (item.mode !== 'interactive-pty' && selectedId.value === id) {
        if (start) void loadEvents(id)
        else eventsAbortController?.abort()
      }
    }
    if (start) bumpPtyRevision(id)
    await nextTick()
  } catch {
    showAppError(t(start ? 'terminals.startError' : 'terminals.stopError'))
  } finally {
    pending.value.delete(id)
  }
}
async function resetSelected() {
  if (!selected.value) return
  const target = selected.value
  if (!await confirmDialog({
    title: t('terminals.resetTitle'),
    message: t(props.desktop ? 'terminalUi.desktopResetMessage' : 'terminals.resetMessage', { name: target.name }),
    tone: 'danger',
    confirmText: t('terminals.reset'),
  })) return
  error.value = ''
  try {
    if (props.desktop) {
      updateTerminalStatus(target.id, 'running')
      bumpPtyRevision(target.id)
      return
    }
    const item = await terminalsApi.reset(target.id)
    const index = terminals.value.findIndex(value => value.id === item.id)
    if (index >= 0) terminals.value[index] = item
    bumpPtyRevision(item.id)
  } catch (cause) { error.value = cause instanceof Error ? cause.message : t('terminals.resetError') }
}
function removeTerminal(id: string) {
  terminals.value = terminals.value.filter(item => item.id !== id)
  connectedIds.value.delete(id)
  delete ptyRevisions.value[id]
  if (selectedId.value !== id) return
  eventsAbortController?.abort()
  events.value = []
  const next = props.desktop ? terminals.value.at(-1) : terminals.value[0]
  if (next) select(next.id)
  else selectedId.value = null
}
async function deleteTerminal(target: TerminalItem) {
  if (!await confirmDialog({
    title: t('terminals.deleteTitle'),
    message: t(props.desktop ? 'terminalUi.desktopDeleteMessage' : 'terminals.deleteMessage', { name: target.name }),
    tone: 'danger',
    confirmText: t('terminals.delete'),
  })) return
  try {
    if (!props.desktop) await terminalsApi.delete(target.id)
    removeTerminal(target.id)
  } catch { showAppError(t('terminals.deleteError')) }
}
function terminalDescription(item: TerminalItem) {
  const directory = item.source === 'agent' ? t('terminals.agentSource') : directories.label(item)
  return `${directory} · ${statusLabel(item.status)}`
}
function statusLabel(status: string) { return t(`terminals.statuses.${status}`, status) }
function formatTime(value: string) { return new Date(value).toLocaleTimeString(locale.value, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) }
let closingCurrentTerminal = false
function closeCurrentTerminal() {
  const current = selected.value
  if (closingCurrentTerminal || !current || current.source !== 'user' || current.mode !== 'interactive-pty') return
  if (['terminated', 'exited'].includes(current.status)) return
  closingCurrentTerminal = true
  void terminalsApi.terminate(current.id).catch(() => {
    // 路由离开时请求可能被浏览器取消，后端 detached TTL 仍会回收 PTY。
  })
}
let disposed = false
let directoryTimer: ReturnType<typeof setInterval> | undefined
onMounted(async () => {
  if (!props.desktop) {
    void directories.refresh()
    void load({ autoOpen: !draft.value })
    return
  }
  await directories.refresh()
  if (disposed) return
  desktopTerminalNumber = terminals.value.length
  if (!terminals.value.length) terminals.value = [newDesktopTerminal('terminated')]
  selectedId.value = terminals.value[0]!.id
  directoryTimer = setInterval(() => {
    if (terminals.value.some(item => item.directoryId && item.directoryId !== 'personal')) void directories.refresh()
  }, 15000)
  enabled.value = true
  ptyEnabled.value = localPtyAvailable
  loading.value = false
})
onUnmounted(() => {
  disposed = true
  clearInterval(directoryTimer)
  streamGeneration++
  eventsAbortController?.abort()
  if (!props.desktop) closeCurrentTerminal()
})
</script>

<style scoped src="@/components/common/chat/sessions/workspace-picker.css"></style>
<style scoped src="@/components/common/chat/sessions/session-row-actions.css"></style>
<style scoped src="./terminal-layout.css"></style>
<style scoped>
.terminals-page:has(.terminal-page-error):not(:has(.terminal-state)) { grid-template-rows:auto minmax(0, 1fr); }
.terminal-state, .terminal-page-error { grid-column:1 / -1; }
.terminal-list .terminal-item, .terminal-list .terminal-add {
  width:100%;
  height:auto;
  min-height:50px;
  flex-shrink:0;
}
.terminal-item {
  --status-dot:8px;
  --action-width:22px;
  /* 圆点隐藏后仍占位，按钮只需额外让出差额。 */
  --row-action-space:calc(3 * var(--action-width) + var(--space-xs) - var(--status-dot) - var(--space-sm));
  display:flex; align-items:center; gap:var(--space-sm); padding:var(--space-sm);
}
.terminal-add {
  gap:var(--space-sm);
  font-size:var(--font-size-sm);
  font-weight:var(--font-weight-medium);
}
.terminal-add.app-action-button.is-secondary {
  border:1px solid var(--inline-action-border);
  border-radius:var(--radius-sm);
  background:var(--inline-action-bg);
  color:var(--inline-action-fg);
}
.terminal-add.app-action-button.is-secondary:hover:not(:disabled) {
  border-color:var(--inline-action-border-hover);
  background:var(--inline-action-bg-hover);
  color:var(--inline-action-fg-hover);
  filter:none;
}
.terminal-add-icon { opacity:.5; }
.terminal-item-icon { border:0; padding:0; cursor:pointer; display:grid; place-items:center; width:28px; height:28px; flex:none; border-radius:var(--radius-compact); background:var(--surface-soft); color:var(--selection-fg); }
.terminal-item-copy { position:static; min-width:0; flex:1; display:flex; flex-direction:column; gap:var(--space-xs); }
.terminal-item-copy :deep(.exp-session-title) { font-weight:var(--font-weight-medium); }
.terminal-item :deep(.exp-session-rename-btn) { right:calc(var(--space-sm) + var(--action-width)); }
.terminal-item .terminal-toggle { inset-inline-end:calc(var(--space-sm) + 2 * var(--action-width)); }
.terminal-toggle.is-start { color:var(--success-fg); }
.terminal-toggle:enabled:hover { background:var(--surface-soft); }
.terminal-toggle:disabled { cursor:default; }
.terminal-item:is(:hover,:has(:focus-visible),:has(.is-editing)) .terminal-status { opacity:0; }
.terminal-item:is(:hover,:has(:focus-visible)) small { padding-inline-end:var(--row-action-space); }
@media (hover:none) {
  .terminal-item .terminal-status { opacity:0; }
  .terminal-item :deep(.exp-session-title-wrap), .terminal-item small { padding-inline-end:var(--row-action-space); }
  .terminal-item :deep(.exp-session-rename-btn), .terminal-item .exp-session-del, .terminal-item .terminal-toggle { opacity:1; pointer-events:auto; }
}
.terminal-item-copy small { color:var(--content-tertiary); font-size:var(--font-size-xs); }
.terminal-status { box-sizing:border-box; width:var(--status-dot); height:var(--status-dot); flex:none; border-radius:50%; background:var(--content-tertiary); }
.terminal-status.running { background:var(--status-success); filter:saturate(2.5); }
.terminal-status:is(.terminated,.exited) { background:transparent; border:1.5px solid var(--content-tertiary); }
.terminal-status.waiting_confirm { background:var(--status-warning); }
.terminal-status.failed { background:var(--danger-fg); }
.terminal-page-error { margin:0 0 var(--space-md); padding:var(--space-sm) var(--space-md); color:var(--danger-fg); font:var(--font-size-sm)/1.5 ui-monospace,SFMono-Regular,Menlo,monospace; }
.shell-draft { display:grid; gap:var(--space-sm); min-width:0; }
.shell-draft code { white-space:pre-wrap; overflow-wrap:anywhere; max-height:25vh; overflow:auto; background:var(--surface-soft); border-radius:var(--radius-compact); padding:var(--space-sm); }
.shell-draft-actions { display:flex; align-items:center; gap:var(--space-sm); flex-wrap:wrap; }
.terminal-main-head h2 { display:flex; align-items:center; min-width:0; max-width:100%; margin:0; }
.terminal-title > span { color:var(--content-tertiary); font-size:var(--font-size-xs); }
.terminal-output { min-height:0; flex:1; display:flex; flex-direction:column; overflow:auto; padding:var(--page-content-inset); background:#101319; color:#e7edf7; font:var(--font-size-ui)/1.7 ui-monospace,SFMono-Regular,Menlo,monospace; letter-spacing:.01em; }
.terminal-output-empty { color:#778196; }
.terminal-output-empty { flex:1; min-height:0; display:grid; place-items:center; }
.terminal-output-error { padding:0 0 var(--space-md); margin-bottom:var(--space-md); border-bottom:1px solid color-mix(in srgb,var(--danger-fg) 32%,transparent); color:var(--danger-fg); font:inherit; white-space:pre-wrap; overflow-wrap:anywhere; }
.terminal-event { padding-bottom:var(--space-md); margin-bottom:var(--space-md); border-bottom:1px solid var(--divider-line); }
.terminal-command { color:var(--selection-fg); white-space:pre-wrap; overflow-wrap:anywhere; }
.terminal-command span { color:var(--success-fg); }
.terminal-event pre { margin:var(--space-xs) 0 0; white-space:pre-wrap; overflow-wrap:anywhere; font:inherit; }
.terminal-event pre.stderr { color:var(--danger-fg); }
.terminal-event small { display:block; margin-top:var(--space-sm); color:#aab4c5; font:var(--font-size-xs)/1.4 var(--font-sans); }
.terminal-event-state { color:var(--content-tertiary); }
.terminal-cancel { margin-left:var(--space-sm); }
.terminal-exit-code { margin-left:var(--space-sm); color:var(--content-tertiary); }
.terminal-title { display:flex; align-items:center; flex-wrap:wrap; gap:var(--space-xs) var(--space-sm); min-width:0; max-width:100%; }
.terminal-heading { min-width:0; max-width:100%; display:flex; align-items:center; flex-wrap:wrap; gap:var(--space-sm); }
.terminal-directory-heading {
  padding:var(--space-xs) 10px;
  color:var(--popup-item-fg-muted);
  font-size:var(--font-size-xs);
  font-weight:var(--font-weight-medium);
}
.terminal-directory { max-width:min(220px,100%); font-size:var(--font-size-sm); }
.terminal-input input { min-width:0; flex:1; border:1px solid var(--input-border); border-radius:var(--input-radius); outline:none; background:var(--input-bg); color:var(--input-fg); padding:var(--space-sm) var(--space-sm); font:var(--font-size-sm) ui-monospace,SFMono-Regular,Menlo,monospace; transition:background-color var(--motion-hover-control) var(--motion-ease-standard), border-color var(--motion-hover-control) var(--motion-ease-standard), box-shadow var(--motion-hover-control) var(--motion-ease-standard); }
.terminal-input input:focus { background:var(--input-bg-focus); border-color:var(--input-border-focus); }

.terminal-input input::selection { background:var(--selection-bg); color:var(--selection-fg); }
.terminal-associations { color:var(--content-tertiary); font-size:var(--font-size-xs); overflow-wrap:anywhere; }

@media (max-width:700px) {
  .terminals-page:has(.terminal-page-error):not(:has(.terminal-state)) {
    grid-template-columns:minmax(0, 1fr);
    grid-template-rows:none;
    height:auto;
    min-height:100%;
  }
  .terminal-state { min-height:180px; }
}
</style>
