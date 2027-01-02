<template>
  <!-- 单一聊天窗口（单一元素，小/大状态通过位置过渡）。窗口外壳、标题栏、展开/收起
       按钮、消息列表与输入框的唯一 DOM 所有权收在这里；GuguChatBindDialog 与
       GuguChatSidebar 通过插槽由父组件填充（它们的 ref 由父组件持有，供 useChatImConnect
       使用）。 -->
  <div class="chat-window" :style="windowStyle" ref="windowEl"
    @mousedown.capture="onRaiseChat"
    @dragenter="onDragEnter" @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop"
    @pointerover="onRefPointerOver" @pointerleave="refDropHover = false">
    <!-- 用透明全窗锚点接收 Runtime 落地，避免把聊天窗口自身当作项目卡的 morph 目标。 -->
    <div ref="chatRefTargetEl" class="chat-ref-target" aria-hidden="true"></div>
    <ConfirmDialog :scope="chatConfirm" />

    <Transition name="chat-drop-fade">
      <ChatDropOverlay v-if="isChatDragging && !dropFilesAsReferences" kind="attachment" />
    </Transition>
    <Transition name="chat-drop-fade">
      <ChatDropOverlay v-if="refDropHover || (isChatDragging && dropFilesAsReferences)" kind="reference" />
    </Transition>

    <!-- 扫码绑定 IM 弹窗 / 侧边栏：由父组件通过插槽填充 -->
    <slot name="bind-dialog" />
    <slot name="sidebar" />

    <!-- 主区域（始终存在，消息列表永不销毁） -->
    <div class="chat-main" :class="{ 'is-expanded': expanded, 'is-resizing': resizing }">
      <div class="chat-header">
        <template v-if="(expanded || embedded) && sessionId && !previewOnly">
          <SessionTitleEdit
            :key="sessionId" class="chat-title"
            header
            :title="currentSessionTitle"
            :on-rename="(t) => onRenameSession(sessionId!, t)"
          />
          <span v-if="currentSessionGoalStatus && persistentUntil === undefined" class="chat-goal-indicator" :class="`is-${currentSessionGoalStatus}`" :title="currentSessionGoalStatus === 'paused' ? t('chat.goalPaused') : t('chat.goalRunning')">
            <i :class="currentSessionGoalStatus === 'paused' ? 'ri-pause-circle-line' : 'ri-focus-3-line'" aria-hidden="true" />
            {{ currentSessionGoalStatus === 'paused' ? t('chat.goalPausedShort') : t('chat.goalRunningShort') }}
          </span>
        </template>
        <span v-else key="chat-placeholder-title" class="chat-title" :class="{ 'is-new-session': (expanded || embedded) && !sessionId }">{{ (expanded || embedded) ? currentSessionTitle : t('chatUi.gugu') }}</span>
        <GuguChatWorkspace v-if="sessionId && currentSessionWorkspaceName && workspaceAccess && !previewOnly"
          :key="sessionId" :session-id="sessionId" :name="currentSessionWorkspaceName"
          :access="workspaceAccess" :disabled="streaming || sessionSettling" @change="(id, name) => emit('workspace-change', id, name)" />
        <span v-else-if="currentSessionWorkspaceName" class="chat-workspace-name" :class="{ 'is-compact': !expanded }">
          · {{ currentSessionWorkspaceName }}
        </span>
        <GuguChatSubagentStatus v-if="!previewOnly" :key="sessionId ?? 'new'" :messages="messages" :session-id="sessionId" />
        <span v-if="!previewOnly && !embedded" class="popup-status" :class="'is-' + presenceKind"
              @click="presenceKind === 'offline' && onPromptConnect()"
              :title="presenceTitle">
          <span class="status-dot" aria-hidden="true" /><span class="popup-status-label">{{ presenceText }}</span>
        </span>
        <div v-if="!embedded" class="btn-group">
          <button v-if="!expanded" class="popup-icon-btn" @click="onEnterExpanded" :title="t('chat.expand')" :aria-label="t('chat.expand')">
            <Icon name="action.expand" :size="13" />
          </button>
          <button v-if="expanded" class="popup-icon-btn" @click="onExitExpanded" :title="t('chat.collapse')" :aria-label="t('chat.collapse')">
            <Icon name="action.collapse" :size="14" />
          </button>
          <button type="button" class="popup-icon-btn chat-close-btn" @click="onClose" :title="t('common.actions.close')" :aria-label="t('common.actions.close')"><Icon name="action.close" :size="14" /></button>
        </div>
      </div>

      <div class="chat-pin-float">
      <PersistentRunIndicator v-if="sessionId && !previewOnly && persistentUntil !== undefined"
        :until="persistentUntil" :paused="currentSessionGoalStatus === 'paused'" />
      <BackgroundTasks v-if="sessionId && !previewOnly" :pins-open="pinsOpen" @open="hidePinsPanel" :key="sessionId" :session-id="sessionId"
        :confirm-stop="description => chatConfirm.confirm({title:t('bg.stop'),message:t('bg.confirm',{description}),confirmText:t('bg.stop'),tone:'danger'})" />
      <div v-if="pinAccess && sessionId && pins.length && !previewOnly"
        @keydown.esc="closePinsPanel($event)">
        <button ref="pinTrigger" type="button" class="chat-pins-toggle"
          :title="t('chatUi.pins')" :aria-label="t('chatUi.pins')"
          :aria-expanded="pinsOpen" @click="togglePinsPanel">
          <RiPushpinLine size="16px" aria-hidden="true" />
        </button>
        <Transition name="chat-pin-pop">
          <section v-if="pinsOpen" class="chat-pin-panel" :aria-label="t('chatUi.pins')">
            <header class="chat-pin-panel-header">
              <h2>{{ t('chatUi.pins') }}</h2>
              <button type="button" class="popup-icon-btn"
                :title="t('common.actions.close')" :aria-label="t('common.actions.close')" @click="closePinsPanel()">
                <Icon name="action.close" :size="14" />
              </button>
            </header>
            <div ref="pinList" class="chat-pin-list scroll-surface" @scroll.passive="savePinScrollPosition">
              <p v-if="pinError" class="chat-pin-status" role="status">{{ t('chatUi.pinFailed') }}</p>
              <article v-for="pin in pins" :key="pin.pin_id">
                <div class="chat-pin-heading">
                  <strong>{{ t(pin.message.source === 'agent' ? 'chatUi.agentMessage' : pin.message.role === 'user' ? 'chatUi.pinSelf' : 'chatUi.gugu') }}</strong>
                  <time :datetime="pin.message.created_at">{{ new Date(pin.message.created_at).toLocaleString() }}</time>
                </div>
                <div class="chat-pin-body">
                  <MarkdownView :text="pin.message.content" :html="renderChatMd(pin.message.content)" chat render-math />
                </div>
                <div class="chat-pin-actions">
                  <button type="button" @click="closePinsPanel(); onRevealPin?.(pin.message_id, pin.event_id || undefined)">
                    <RiArrowRightUpLine size="12px" aria-hidden="true" />
                    {{ t('chatUi.pinSource') }}
                  </button>
                  <button type="button" :disabled="pinBusy" @click="unpin(pin.pin_id)">
                    <RiUnpinLine size="12px" aria-hidden="true" />
                    {{ t('chatUi.unpin') }}
                  </button>
                </div>
              </article>
            </div>
          </section>
        </Transition>
      </div>
      </div>
      <ChatMessageList
        :key="messageListKey"
        ref="messageListRef"
        :messages="messages" :session-id="sessionId" :is-group-session="isGroupSession"
        :interaction-answer-mode="interactionAnswerMode"
        :copied-id="copiedId" :voice-playing-id="voicePlayingId" :voice-bars="voiceBars"
        :expanded="expanded" :resizing="resizing" :streaming="streaming" :status-kind="statusKind" :status-typed="statusTyped"
        :session-settling="sessionSettling"
        :history-state="historyState" :on-load-history="onLoadHistory"
        :can-pin="Boolean(pinAccess && sessionId && !previewOnly)" :pinned-messages="pinnedMessages"
        @pin="toggleMessagePin" @copy="onCopy"  @quote="quoteMessage" @toggle-voice="onToggleVoice"
        @open-file="onOpenFile" @download="onDownload" @action-click="onActionClick"
        @interaction-select="onInteractionSelect" @interaction-text-submit="onInteractionTextSubmit"
        @secret-submit="onSecretSubmit" @secret-cancel="onSecretCancel" @reference-click="onReferenceClick"
      />

      <ChatQueue :pending-queue="pendingQueue" :messages="messages" :session-id="sessionId"
        :streaming="streaming" :expanded="expanded" :on-change-queued="onChangeQueued" :on-open-file="onOpenFile"
        :editing="queueDraftLoading" :editable="!$slots.composer && !recording && !attUploading && !previewOnly"
        @edit-queued="emit('editQueued', $event)"
        @remove-queued="(queueId, key) => emit('removeQueued', queueId, key)"
        @steer-queued="(queueId, key) => emit('steerQueued', queueId, key)" />

      <slot name="conversation-status" />


      <!-- 输入框 -->
      <slot name="composer">
        <ChatComposer
          ref="composerRef"
          v-model="inputTextModel"
          :owner-z="props.ownerZ" :session-id="sessionId"
          :preview-only="previewOnly" :text-only="textOnly" :queue-draft-loading="queueDraftLoading"
          :references="props.references" @update:references="emit('update:references', $event)"
          :pending-att="pendingAtt" :on-open-file="onOpenFile" :att-uploading="attUploading" :standalone-references="dropFilesAsReferences"
          :recording="recording" :record-secs="recordSecs" :record-levels="recordLevels" :voice-input-available="voiceInputAvailable"
          :expanded="expanded || embedded" :streaming="streaming" :can-stop-run="canStopRun" :vw="vw"
          :approval-title="approvalTitle" :approval-temporary="approvalTemporary"
          :automatic-mode-enabled="automaticModeEnabled"
          :automatic-mode-available="automaticModeAvailable"
          :automatic-mode-saving="automaticModeSaving"
          :on-toggle-automatic-mode="onToggleAutomaticMode"
          :on-remove-att="onRemoveAtt"
          :on-start-record="onStartRecord" :on-cancel-record="onCancelRecord" :on-stop-record="onStopRecord"
          :on-file-picked="onFilePicked" :on-paste="onPaste"
          :messages="messages" :on-send="onSend" :on-stop-streaming="onStopStreaming" :on-reference-click="onReferenceClick"
        />
      </slot>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { SessionPin, SessionPinCommand } from '@gugu/core/agent-sessions'
import { RiArrowRightUpLine, RiPushpinLine, RiUnpinLine } from '@remixicon/vue'
import MarkdownView from '@/components/common/content/MarkdownView.vue'
import { renderChatMd } from '../messages/markdown'
import { showAppError } from '@/composables/core/useAppToast'
import { createConfirmDialogScope } from '@/composables/core/useConfirmDialog'
import ConfirmDialog from '@/components/common/overlays/ConfirmDialog.vue'
const chatConfirm = createConfirmDialogScope()
import PersistentRunIndicator from '../common/PersistentRunIndicator.vue'
import ChatDropOverlay from './ChatDropOverlay.vue'
import type { ChatHistoryState } from '../sessions/useChatHistoryPagination'
import { ref, computed, onUnmounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import Icon from '@/components/common/icons/Icon.vue'
/**
 * 聊天窗口外壳：窗口 DOM、标题栏、展开/收起按钮、消息列表与输入框的挂载点。
 * 不拥有任何业务状态——messages / inputText / 附件 / 录音 / 流式 / 会话全部由父组件
 * 传入（props）或通过回调（onXxx）通知父组件。
 *
 * 内部持有三个 DOM/组件引用：windowEl（chat-window 本体，供窗口位形动画测量）、messageListRef（ChatMessageList 实例，暴露 el/scrollToIndex）、
 * composerRef（ChatComposer 实例，暴露 focus 等编辑器方法）。通过
 * defineExpose 暴露给父组件，父组件再注入 useChatWindow / useChatSession。
 */
import BackgroundTasks from '../messages/tools/BackgroundTasks.vue'
import { provideShellTasks } from '../messages/tools/background'
import GuguChatSubagentStatus from '../messages/tools/GuguChatSubagentStatus.vue'
import ChatMessageList from '../messages/ChatMessageList.vue'
import ChatComposer from '../composer/ChatComposer.vue'
import ChatQueue from '../queue/ChatQueue.vue'
import GuguChatWorkspace from '../sessions/GuguChatWorkspace.vue'
import SessionTitleEdit from '../sessions/SessionTitleEdit.vue'
import type { ChatMessage, ChatFile, ChatReference, InteractionAnswerMode } from '../chatTypes'
import { CHAT_REF_ACCEPTS, CHAT_REF_SURFACE_ID } from '../chatTypes'
import { runtime } from '@/interaction/runtime'
import type { QueuedMessage } from '../queue/useChatQueue'

const props = defineProps<{
  // 窗口展示
  embedded?: boolean
  previewOnly?: boolean
  textOnly?: boolean
  windowStyle: Record<string, string | number>
  ownerZ: number
  expanded: boolean
  resizing: boolean
  streaming: boolean
  canStopRun?: boolean
  automaticModeEnabled: boolean
  automaticModeAvailable: boolean
  automaticModeSaving: boolean
  approvalTitle?: string
  approvalTemporary?: boolean
  onToggleAutomaticMode: (mode: 'auto' | 'confirm') => void
  isChatDragging: boolean
  dropFilesAsReferences?: boolean
  currentSessionTitle: string
  currentSessionWorkspaceName: string | null
  workspaceAccess?: import('../chatTypes').ChatWorkspaceAccess
  persistentUntil?: number | null
  currentSessionGoalActive: boolean
  currentSessionGoalStatus: 'active' | 'paused' | null
  sessionId: number | null
  interactionAnswerMode: InteractionAnswerMode
  presenceKind: string
  presenceText: string
  presenceTitle: string
  // 消息列表
  onRevealPin?: (id: number, eventId?: string) => Promise<boolean>
  pinAccountKey?: string | number
  pinAccess?: (id: number, command: SessionPinCommand) => Promise<{ items: SessionPin[] }>
  messages: ChatMessage[]
  isGroupSession: boolean
  copiedId: number | null
  voicePlayingId: string | null
  voiceBars: number[]
  statusKind: string
  statusTyped: string
  historyState?: ChatHistoryState
  onLoadHistory?: () => void
  sessionSettling: boolean
  // 排队条：生成中发出的消息在输入框上方排队，排水发送时才落入对话
  pendingQueue: QueuedMessage[]
  queueDraftLoading?: boolean
  onChangeQueued?: (queueId: string, change: import('@gugu/core/agent-sessions').PendingQueueChange) => Promise<boolean>
  // 输入框
  inputText: string
  references: ChatReference[]
  pendingAtt: ChatFile[]
  attUploading: boolean
  recording: boolean
  voiceInputAvailable: boolean
  recordSecs: number
  recordLevels?: number[]
  vw: number
  // 回调
  onRemoveAtt: (a: ChatFile) => void
  onStartRecord: () => void
  onCancelRecord: () => void
  onStopRecord: () => void
  onFilePicked: (e: Event) => void
  onPaste: (e: ClipboardEvent) => void
  onSend: (steer?: boolean) => void
  onStopStreaming: () => void
  onCopy: (msg: ChatMessage) => void
  onToggleVoice: (file: ChatFile) => void
  onOpenFile: (file: ChatFile) => void
  onDownload: (file: ChatFile) => void
  onActionClick: (e: MouseEvent) => void
  onInteractionSelect: (msg: ChatMessage, option: { id: string; label: string; token: string; selectedOptionIds?: string[]; customAnswer?: string }) => void
  onInteractionTextSubmit: (msg: ChatMessage, text: string) => void
  onSecretSubmit: (msg: ChatMessage, values: Record<string, string>) => void
  onSecretCancel: (msg: ChatMessage) => void
  onReferenceClick: (reference: ChatReference) => void
  onPromptConnect: () => void
  onRenameSession: (id: number, title: string) => void
  onEnterExpanded: () => void
  onExitExpanded: () => void
  onClose: () => void
  onRaiseChat: () => void
  onDragEnter: (e: DragEvent) => void
  onDragOver: (e: DragEvent) => void
  onDragLeave: (e: DragEvent) => void
  onDrop: (e: DragEvent) => void
}>()
const { t } = useI18n()
const emit = defineEmits<{
  'workspace-change': [id: number, name: string | null]
  'update:inputText': [value: string]
  'update:references': [value: ChatReference[]]
  editQueued: [item: QueuedMessage]
  removeQueued: [queueId: string, key: number]
  steerQueued: [queueId: string, key: number]
}>()

// inputText 是 props（只读），用 computed 包装成可写的 v-model 桥，把输入变化
// 通过 emit('update:inputText') 回传给父组件（父组件持有真正的 inputText 状态）。
const inputTextModel = computed({
  get: () => props.inputText,
  set: (v: string) => emit('update:inputText', v),
})

const windowEl = ref<HTMLElement | null>(null)
const chatRefTargetEl = ref<HTMLElement | null>(null)

// ── 拖文件卡进聊天 = @ 引用（Runtime 投放目标：整个窗口都是判定区）──
// 消费动作在 ChatComposer（插 chip），这里只负责目标注册与悬停遮罩。
// 投放代理是 pointer-events:none，拖拽悬停时窗口能收到 pointer 事件；
// 主键按下才视为拖拽悬停，普通划过不亮遮罩。松手（window pointerup）即清除，
// 不然松开文件后指针仍在窗口里，遮罩会一直挂着。
const refDropHover = ref(false)
const chatRefSurfaceGeneration = runtime.surfaces.register({
  id: CHAT_REF_SURFACE_ID,
  type: 'chat-composer',
  layout: 'grid',
  accepts: [...CHAT_REF_ACCEPTS],
  element: null,
})
const chatRefTargetGeneration = runtime.targets.register({
  id: `${CHAT_REF_SURFACE_ID}:target`,
  surfaceId: CHAT_REF_SURFACE_ID,
  accepts: [...CHAT_REF_ACCEPTS],
  priority: 5,
  element: null,
})
watch(chatRefTargetEl, (element, previous) => {
  if (element === null && previous) return
  runtime.targets.setElement(`${CHAT_REF_SURFACE_ID}:target`, element)
}, { flush: 'post' })
onUnmounted(() => {
  chatConfirm.cancelAll()
  runtime.targets.unregister(`${CHAT_REF_SURFACE_ID}:target`, chatRefTargetGeneration)
  runtime.surfaces.unregister(CHAT_REF_SURFACE_ID, chatRefSurfaceGeneration)
  window.removeEventListener('pointerup', onRefPointerUp)
})

function onRefPointerOver(event: PointerEvent) {
  // 必须是 Runtime 拖拽中：源卡片上会打 data-runtime-active 标记。
  // 只判主键按下会把「框选文字」误判成拖拽（同样按着左键划过窗口）。
  if (!props.previewOnly && (event.buttons & 1) && document.querySelector('[data-runtime-active]')) refDropHover.value = true
}
// capture 阶段监听：源卡片处理器可能 stopPropagation，冒泡到不了 window。
function onRefPointerUp() { refDropHover.value = false }
window.addEventListener('pointerup', onRefPointerUp, true)
window.addEventListener('pointerup', onRefPointerUp)
const messageListRef = ref<InstanceType<typeof ChatMessageList> | null>(null)
// 与外部会话（SessionDetailPane）对齐：切换真实会话时重建虚拟列表实例，防止旧 scrollOffset / 测量缓存串到新会话。
// 新对话首条消息获得正式 sessionId 时保持同一个实例，避免发送瞬间闪烁。
const messageListKey = ref(props.sessionId == null ? 'new' : String(props.sessionId))
watch(() => props.sessionId, (id, previous) => {
  if (id != null && previous == null && !props.sessionSettling && props.streaming) return
  if (id !== previous) messageListKey.value = id == null ? 'new' : String(id)
}, { flush: 'sync' })
provideShellTasks(props)
const composerRef = ref<InstanceType<typeof ChatComposer> | null>(null)


const pins = ref<SessionPin[]>([])
const pinsOpen = ref(false)
const pinList = ref<HTMLElement | null>(null)
const pinScrollTop = defineModel<number>('pinScrollTop', { default: 0 })
const pinTrigger = ref<HTMLButtonElement | null>(null)
const pinError = ref(false)
const pinBusy = ref(false)
const pinnedMessages = computed(() => new Set(pins.value.map(pin => pin.event_id ? `event:${pin.event_id}` : `message:${pin.message_id}`)))
let pinRevision = 0

async function updatePins(command: SessionPinCommand) {
  const id = props.sessionId
  if (!id || !props.pinAccess || props.previewOnly) return
  const revision = ++pinRevision
  pinBusy.value = true
  pinError.value = false
  try {
    const result = await props.pinAccess(id, command)
    if (revision === pinRevision) {
      pins.value = result.items
      if (!result.items.length) pinsOpen.value = false
    }
  } catch {
    if (revision === pinRevision) {
      pinError.value = true
      if (command.operation !== 'list') showAppError(t('chatUi.pinFailed'))
    }
  } finally {
    if (revision === pinRevision) pinBusy.value = false
  }
}

watch(() => [props.sessionId, props.pinAccountKey, props.pinAccess] as const, () => {
  pinRevision++
  pins.value = []
  pinsOpen.value = false
  pinError.value = false
  pinBusy.value = false
  void updatePins({ operation: 'list' })
}, { immediate: true })

watch(pinList, list => {
  if (list) list.scrollTop = pinScrollTop.value
}, { flush: 'post' })

function savePinScrollPosition() {
  if (pinsOpen.value && pinList.value) pinScrollTop.value = pinList.value.scrollTop
}

function hidePinsPanel() {
  savePinScrollPosition()
  pinsOpen.value = false
}

function closePinsPanel(event?: KeyboardEvent) {
  if (!pinsOpen.value) return
  event?.stopPropagation()
  hidePinsPanel()
  pinTrigger.value?.focus()
}

function togglePinsPanel() {
  if (pinsOpen.value) {
    closePinsPanel()
    return
  }
  pinsOpen.value = true
  if (!pinBusy.value) void updatePins({ operation: 'list' })
}

watch(() => props.streaming, (streaming, wasStreaming) => {
  if (wasStreaming && !streaming && !pinBusy.value) void updatePins({ operation: 'list' })
})

async function unpin(pinId: string) {
  const id = props.sessionId
  const revision = pinRevision
  if (pinBusy.value || !await chatConfirm.confirm({
    title: t('chatUi.unpin'), message: t('chatUi.unpinConfirm'), confirmText: t('chatUi.unpin'),
  })) return
  if (id === props.sessionId && revision === pinRevision && !pinBusy.value) await updatePins({ operation: 'unpin', pinId })
}

function toggleMessagePin(msg: ChatMessage) {
  if (!msg.dbId || pinBusy.value) return
  const eventId = msg._syncKey?.startsWith('event:') ? msg._syncKey.slice(6) : ''
  const pin = pins.value.find(item => item.message_id === msg.dbId && item.event_id === eventId)
  if (pin) void unpin(pin.pin_id)
  else void updatePins({ operation: 'pin', messageId: msg.dbId, ...(eventId ? { eventId } : {}) })
}

function quoteMessage(msg: ChatMessage) {
  composerRef.value?.insertMessageQuote(msg.text, msg.role === 'user')
}

defineExpose({
  el: windowEl,
  messageListRef,
  composerRef,
})
</script>

<style scoped src="../messages/chat-bubbles.css"></style>
<style scoped src="./chatFloat.css"></style>
<style scoped>
.chat-main > .chat-pin-float { inset-block-start: calc(var(--gugu-chat-header-height) + var(--space-md)); }
.chat-pin-panel-header, .chat-pin-heading, .chat-pin-actions {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
}
.chat-pin-panel-header {
  justify-content: space-between;
  padding: var(--space-sm) var(--space-md);
  background: var(--surface-card-solid);
  border-bottom: 1px solid var(--gugu-chat-header-border);
}
.chat-pin-panel-header h2 { margin: 0; font-size: var(--font-size-md); font-weight: var(--font-weight-semibold); }
.chat-pin-list {
  display: grid;
  gap: var(--space-sm);
  max-block-size: min(42vh, 360px);
  padding: var(--space-sm);
  overflow: auto;
  overscroll-behavior: contain;
  background: var(--surface-base);
}
.chat-pin-list article {
  min-inline-size: 0;
  padding: var(--space-sm) var(--space-md);
  border: 1px solid var(--gugu-chat-assistant-border);
  border-radius: var(--radius-sm);
  background: var(--surface-raised);
}
.chat-pin-status { margin: 0; padding: var(--space-sm); font-size: var(--font-size-sm); }
.chat-pin-heading strong { font-size: var(--font-size-sm); font-weight: var(--font-weight-semibold); }
.chat-pin-heading time { color: var(--content-secondary); font-size: var(--font-size-xs); }
.chat-pin-body { margin-block: var(--space-sm); font-size: var(--font-size-ui); line-height: 1.6; overflow-wrap: anywhere; }
.chat-pin-body :deep(.md-view) { font-size: inherit; line-height: inherit; }
.chat-pin-body :deep(.md-view > :first-child) { margin-block-start: 0; }
.chat-pin-body :deep(.md-view > :last-child) { margin-block-end: 0; }
.chat-pin-actions {
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-xs);
  padding-block-start: var(--space-xs);
  border-top: 1px solid var(--gugu-chat-header-border);
}
.chat-pin-actions button {
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
  padding: var(--space-xs);
  border: 0;
  border-radius: var(--space-xs);
  background: transparent;
  color: var(--content-secondary);
  font: inherit;
  font-size: var(--font-size-sm);
  cursor: pointer;
  transition: background-color 150ms ease, color 150ms ease;
}
.chat-pin-actions button:hover:not(:disabled) { background: var(--gugu-chat-quoted-chip-bg-hover); color: var(--action-primary); }
.chat-pin-pop-enter-active, .chat-pin-pop-leave-active { transition: opacity 150ms ease, transform 150ms ease; }
.chat-pin-pop-enter-from, .chat-pin-pop-leave-to { opacity: 0; transform: translateY(calc(-1 * var(--space-xs))); }
@media (prefers-reduced-motion: reduce) {
  .chat-pin-pop-enter-active, .chat-pin-pop-leave-active, .chat-pins-toggle, .chat-pin-actions button { transition: none; }
}
/* ── 单一聊天窗口 ── */
.chat-window {
  position: fixed;
  /* z-index 由 :style 动态(统一窗口带,点谁谁上) */
  border: 1px solid rgba(255,255,255,0.7);
  border-radius: 20px;
  overflow: hidden;
  box-shadow: 0 24px 64px rgba(20,25,50,0.18);
  isolation: isolate;   /* 独立层叠上下文：z-index/合成跟页面其余部分互不干扰，展开/收起动画时不牵连外部重绘 */
}
.chat-window--standalone {
  inset: var(--space-xs);
  top: var(--native-chat-top, var(--space-xs));
  left: var(--native-chat-left, var(--space-xs));
  width: var(--native-chat-width, auto);
  height: var(--native-chat-height, auto);
}
.chat-window--standalone:focus { outline: none; }
.chat-window--embedded {
  position: relative;
  inset: auto;
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  border: 0;
  border-radius: inherit;
  box-shadow: none;
  overflow: hidden;
}
.chat-window--embedded .chat-main {
  --chat-assistant-bubble-max-width: 90%;
  --chat-message-inset: var(--space-md);
  height: 100%;
  min-height: 0;
  overflow: hidden;
}
.chat-window--embedded::after { display: none; }
.chat-window::after {
  content: '';
  position: absolute; inset: 0;
  border-radius: 20px;
  box-shadow: inset 0 1px 0 rgba(255,255,255,0.95), inset 1px 0 0 rgba(255,255,255,0.55), inset 0 -1px 0 rgba(255,255,255,0.3);
  pointer-events: none;
  z-index: 100;
}
.chat-ref-target {
  position: absolute;
  inset: 0;
  background: transparent;
  border: 0;
  box-shadow: none;
  pointer-events: none;
}

/* 主区域使用静态主题面，不采样页面背后的内容；聊天窗口覆盖项目页时避免大面积重绘。 */
.chat-main {
  background: var(--gugu-chat-main-bg);
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}

/* Web 和桌面端共用从右下角展开和收起的过渡。 */
.chat-window.chat-open-enter-active {
  transition: opacity 0.22s ease, transform 0.36s cubic-bezier(0.16, 1, 0.3, 1);
  transform-origin: right bottom;
}
.chat-window.chat-open-leave-active {
  transition: opacity 0.18s ease-in, transform 0.22s cubic-bezier(0.7, 0, 0.84, 0);
  transform-origin: right bottom;
}
.chat-window.chat-open-enter-from, .chat-window.chat-open-leave-to { opacity: 0; transform: scale(0.78); }

/* ── 拖入附件遮罩 ── */
.chat-drop-fade-enter-active, .chat-drop-fade-leave-active { transition: opacity 0.15s ease; }
.chat-drop-fade-enter-from, .chat-drop-fade-leave-to { opacity: 0; }

/* ── 单一布局 ── */
.chat-window { display: flex; }
.chat-main { position: relative; --chat-assistant-bubble-max-width: 100%; flex: 1; min-width: 0; display: flex; flex-direction: column; }

.chat-header {
  min-height: var(--gugu-chat-header-height);
  box-sizing: border-box;
  display: flex; align-items: center; gap: var(--space-sm);
  padding: 0 var(--space-sm) 0 14px;
  border-bottom: 1px solid var(--gugu-chat-header-border, rgba(255,255,255,0.5));
  flex-shrink: 0;
}
.chat-window :deep(.chat-header:has(.subagent-popovers)) {
  position: relative;
  z-index: calc(var(--scrollbar-overlay-z-index) + 1);
}
.chat-main.is-expanded .chat-header { padding: 0 var(--space-sm) 0 20px; }
.chat-title { display:inline-flex; align-items:center; font-size: var(--font-size-ui); font-weight: var(--font-weight-medium); }
.chat-title.is-new-session { display: inline-flex; padding: 2px 6px; }
.chat-main.is-expanded .chat-title { font-size: var(--font-size-md); font-weight: var(--font-weight-medium); }
.chat-workspace-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--theme-content-tertiary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
}
.chat-workspace-name.is-compact { flex: 0 1 auto; }
.chat-goal-indicator {
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
  flex: 0 0 auto;
  max-width: 130px;
  padding: 3px 7px;
  border: 1px solid var(--action-primary);
  border-radius: var(--radius-pill, 999px);
  background: var(--action-soft);
  color: var(--action-primary);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  line-height: 1.2;
  white-space: nowrap;
}
.chat-goal-indicator i { font-size: var(--font-size-ui); }
.chat-goal-indicator.is-paused {
  border-color: var(--border-subtle);
  background: var(--surface-soft);
  color: var(--content-secondary);
}
/* 让 im 状态 + 按钮组始终靠右，标题按内容收缩；不再用 flex: 1 撑大标题，避免把右侧元素挤变形 */
.popup-status { margin-left: auto; flex-shrink: 0; white-space: nowrap; }
.popup-status { font-size: var(--font-size-xs); color: var(--color-success); display: flex; align-items: center; gap: var(--space-xs); line-height: var(--line-height-ui); }
.status-dot { display: block; flex: 0 0 6px; width: 6px; height: 6px; border-radius: 50%; background: var(--color-success); transition: background .15s, box-shadow .15s; }
.popup-status-label { display: inline-flex; align-items: center; line-height: var(--line-height-ui); }
/* 离线：克制的暗示——灰点、弱化文字、可点；只在 hover 才微微亮起（点用暖色 + 细光环），平时不抢眼 */
.popup-status.is-offline { color: var(--text-secondary); cursor: pointer; opacity: .85; transition: color .15s, opacity .15s; }
.popup-status.is-offline .status-dot { background: var(--text-secondary); }
.popup-status.is-offline:hover { opacity: 1; color: var(--text-primary); }
.popup-status.is-offline:hover .status-dot { background: var(--color-warning); box-shadow: 0 0 0 3px rgba(176, 120, 88, 0.22); }
.btn-group { display: flex; align-items: center; gap: var(--option-gap); margin-inline-start: auto; }
.popup-status + .btn-group { margin-inline-start: 0; }

.popup-icon-btn {
  width: 28px; height: 28px; flex: 0 0 28px; border-radius: 7px; border: none;
  background: none; color: var(--text-secondary);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; transition: background 0.12s, color 0.12s;
}

.popup-icon-btn svg { display: block; }
:is(.popup-icon-btn, .exp-icon-btn):hover:not(:disabled) {
  background: var(--action-soft);
  color: var(--control-fg-strong);
}

.popup-icon-btn.chat-close-btn:hover:not(:disabled) { background: var(--close-button-danger-bg); color: var(--close-button-danger-fg); }
/* 消息列表基础布局由 ChatMessageList.vue 自有，这里只按折叠/展开档位覆写水平留白与字号。 */
.chat-main { --chat-message-inset: var(--space-sm); }
.chat-main.is-expanded { --chat-assistant-bubble-max-width: 90%; --chat-message-inset: var(--space-md); }
.chat-main.is-expanded :deep(.chat-messages .msg:is(.ai, .member) .msg-bubble) { font-size: var(--font-size-md); }
.chat-main.is-expanded :deep(.chat-messages .msg-quoted) { max-width: 72%; font-size: var(--font-size-md); }

/* 收起按钮（窗口头部，不在侧栏里） */
.exp-icon-btn {
  width: 28px; height: 28px; border-radius: 8px; border: none;
  background: none; color: var(--text-secondary);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; transition: background 0.12s, color 0.12s; flex-shrink: 0;
}
.exp-icon-btn svg { display: block; }

/* 用户气泡 MD 排版（.user-md）：md-view 默认把标题/加粗/引用映射到深色文字
   token，紫底上对比不足，重映射到气泡前景。行内代码叠半透明前景，代码块用
   近实心亮面板——hljs token 色是按浅底调的，透在紫底上会看不清。 */
:deep(.msg-bubble.user-md h1), :deep(.msg-bubble.user-md h2), :deep(.msg-bubble.user-md h3),
:deep(.msg-bubble.user-md h4), :deep(.msg-bubble.user-md h5), :deep(.msg-bubble.user-md h6),
:deep(.msg-bubble.user-md strong), :deep(.msg-bubble.user-md blockquote) { color: inherit; }
:deep(.msg-bubble.user-md a) { color: inherit; }
:deep(.msg-bubble.user-md code) {
  background: color-mix(in srgb, var(--gugu-chat-user-fg) 16%, transparent);
  color: inherit;
}
:deep(.msg-bubble.user-md pre) {
  background: color-mix(in srgb, var(--gugu-chat-user-fg) 92%, transparent);
}
/* 亮色下面板色必须提到整个代码块容器：只给 pre 的话，md-code-header 悬在
   强调底气泡上，10% 紫叠在 100% 紫上头部条完全隐形（用户实测反馈）。
   暗色由下方 :global 规则换成 assistant 表面契约。 */
:deep(.msg-bubble.user-md .md-code-block) {
  background: color-mix(in srgb, var(--gugu-chat-user-fg) 92%, transparent);
}
/* 行内 code 的半透明底只能给行内用：这条若误伤 pre code，暗色下每行代码
   都会拖一条「被选中」的浅色底条。 */
:deep(.msg-bubble.user-md pre code) { background: none; color: var(--text-primary); }
/* 暗色下用户气泡代码块借用咕咕（assistant）气泡的面板契约：block 底=assistant
   表面、边框=assistant 描边，header 交给 MarkdownView 的暗色白 5% 叠层，观感
   与 AI 气泡里的代码块一致。近黑硬面板被否（用户反馈太暗、与气泡割裂）。
   注意整个选择器必须 :global——html[data-theme] 前缀会让 scoped 属性落到
   html 上导致规则永不匹配。 */
:global(html[data-theme='dark'] div.msg-bubble.user-md pre) {
  background: transparent;
}
:global(html[data-theme='dark'] div.msg-bubble.user-md .md-code-block) {
  background: var(--gugu-chat-assistant-bg);
  border-color: var(--gugu-chat-assistant-border);
}
:deep(.msg-speaker) {
  font-size: var(--font-size-xs); color: var(--text-secondary); margin: 0 2px 3px;
  font-weight: var(--font-weight-medium);
}
:deep(.msg-speaker-subagent) {
  display: flex; align-items: center; gap: var(--space-1);
  margin-block-end: var(--space-1);
  font-size: var(--font-size-sm);
}
:deep(button.msg-speaker-subagent) {
  margin-block-end: 0;
  border: 0; background: transparent; padding: 0; cursor: pointer;
  border-radius: var(--radius-xs);
}
:deep(button.msg-speaker-subagent:hover) { color: var(--content-primary); }
:deep(button.msg-speaker-subagent:focus-visible) { outline: 2px solid var(--border-focus); }
:deep(.msg-speaker-bird) {
  flex: none; inline-size: 16px; block-size: 16px;
  background: currentColor;
  mask: url('/brand/bird-solid.svg') center / contain no-repeat;
}
:deep(.msg-speaker-subagent-duration) {
  color: var(--text-tertiary);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  font-variant-numeric: tabular-nums;
}
:deep(.msg-quoted-thumb) {
  display: block; width: 112px; height: 112px; margin-top: 5px; object-fit: cover;
  border-radius: 8px; cursor: pointer; border: 1px solid color-mix(in srgb, var(--action-primary) 18%, transparent);
}
/* 非图片引用文件 chip：surface 走 token（主题契约禁止本文件硬编码 background），
   描边与缩略图同族蓝灰。inline-block 自身做省略，长文件名截断不撑破引用条。 */
:deep(.msg-quoted-file) {
  display: inline-block; margin-top: 5px; margin-right: 6px; padding: 3px var(--space-sm);
  max-width: 100%; box-sizing: border-box;
  font-size: var(--font-size-sm); line-height: 1.5; color: var(--text-secondary);
  background: var(--gugu-chat-quoted-chip-bg); border: 1px solid color-mix(in srgb, var(--action-primary) 18%, transparent);
  border-radius: 6px; cursor: pointer;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
:deep(.msg-quoted-file:hover) { background: var(--gugu-chat-quoted-chip-bg-hover); }
:deep(.msg-quoted-file svg) { vertical-align: -0.18em; margin-inline-end: var(--space-xs); }
/* send_link_buttons 复用 ask_user 的气泡与按钮契约：链接仍是普通导航，不产生交互回调。 */
:deep(.msg-link-buttons) {
  inline-size: var(--chat-assistant-bubble-max-width); max-inline-size: 100%; min-inline-size: 0;
  box-sizing: border-box; margin: 6px 0 0; padding: 14px;
  border: 1px solid var(--border-default); border-radius: var(--card-radius);
  background: var(--surface-card-solid); color: var(--content-primary);
  box-shadow: inset 0 1px 0 var(--highlight-soft), var(--elevation-card);
}
:deep(.msg-link-buttons:first-child) { margin-top: 0; }
:deep(.msg-link-buttons .interaction-body) {
  margin-top: 0; color: var(--content-secondary); font-size: var(--font-size-sm);
  line-height: var(--line-height-body); white-space: pre-wrap; overflow-wrap: anywhere;
}
:deep(.msg-link-buttons .interaction-actions) {
  display: flex; flex-wrap: wrap; gap: var(--space-xs); min-width: 0; max-width: 100%;
  margin-top: 13px; padding-top: 11px; border-top: 1px solid var(--content-divider);
}
:deep(.msg-link-buttons .interaction-option) {
  flex: 1 1 auto; min-width: 0; max-width: 100%; height: auto; min-height: 34px;
  white-space: normal; word-break: normal; overflow-wrap: anywhere;
  line-height: var(--line-height-body);
}
:deep(.msg-link-buttons .interaction-option .app-action-button-content) {
  display: block; min-width: 0; max-width: 100%; white-space: normal; overflow-wrap: anywhere;
}
:deep(.msg-files:has(.artifact-file)) {
  flex-flow: row wrap;
  inline-size: 88%;
}
:deep(.msg.user .msg-files:has(.artifact-file)) { justify-content: flex-end; }
/* 语音条保留独立的迷你播放布局。 */
:deep(.msg-voice) {
  display: inline-flex; align-items: center; gap: var(--space-sm); padding: var(--space-sm) 13px; cursor: pointer;
  max-width: 100%; box-sizing: border-box; user-select: none;
  background: var(--gugu-chat-voice-bg); border: 1px solid var(--gugu-chat-voice-border);
  border-radius: 14px; border-bottom-left-radius: 5px;
  box-shadow: inset 0 1px 0 var(--gugu-chat-voice-highlight), var(--elevation-card);
}
:deep(.msg-voice .mv-btn) {
  flex-shrink: 0; width: 28px; height: 28px; flex: 0 0 28px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center; color: var(--gugu-chat-user-fg);
  background: var(--gugu-chat-voice-button-bg); box-shadow: var(--elevation-card);
}
:deep(.msg-voice .mv-wave) { display: flex; align-items: center; gap: 2px; height: 18px; }
:deep(.msg-voice .mv-wave i) { width: 2.5px; border-radius: 2px; background: var(--gugu-chat-voice-wave); transition: height 320ms ease-out, background 0.2s; }
:deep(.msg-voice.playing .mv-wave i) { transition: height 70ms linear, background 0.2s; }
:deep(.msg-voice .mv-dur) { font-size: var(--font-size-ui); color: var(--gugu-chat-voice-duration); font-variant-numeric: tabular-nums; flex-shrink: 0; }
/* 用户(右侧)发的附件卡：气泡尾巴翻到右下、左下回正常圆角、容器右对齐 */
:deep(.msg.user .msg-voice) { border-bottom-left-radius: 14px; border-bottom-right-radius: 5px; }
/* .mini-player 与 .mp-开头的样式已随 GuguChatMiniPlayer.vue 迁移 */
</style>
