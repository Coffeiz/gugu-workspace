<template>
  <!-- 单一消息列表：真虚拟列表（@tanstack/vue-virtual），任何时刻只挂载视口 ± overscan
       内的消息 DOM，其余用下面这段按测量/估算高度撑出来的占位空间代替，滚动条始终代表
       整个会话的真实长度。messagesEl 是真实可滚动容器，虚拟列表只管它内部挂多少 DOM。 -->
  <div class="chat-message-viewport" data-markdown-table-overlay-host>
  <DocumentFindBar v-if="findOpen" ref="findBar" v-model="findQuery" keyboard-only open
    :placeholder="t('viewerUi.findInChat')" :current="findCurrent" :total="findTotal" @step="stepFind" @close="closeFind" />
  <div class="chat-messages" :class="{ 'is-session-settling': sessionSettling, 'is-switch-buffered': positioning }" :inert="positioning" ref="messagesEl" @pointerdown.capture="onSelectionPointerDown" @contextmenu="openChatFileMenu" @gugu-collapse-settled="onCollapseSettled">
    <div v-if="historyState?.hasMore && nearHistoryTop && !sessionSettling" class="chat-history-status">
      <button type="button" :disabled="historyState.loading" @click="onLoadHistory?.()">
        {{ t(historyState.loading ? 'chatUi.loadingEarlier' : historyState.error ? 'chatUi.loadEarlierFailed' : 'chatUi.loadEarlier') }}
      </button>
    </div>
    <div class="msg-virtual-spacer" :class="{ 'is-gathering': isGathering }" :style="{
      height: Math.max(0, virtualTotalSize - statusHeight) + 'px',
      paddingTop: (virtualRows[0]?.start ?? 0) + 'px',
    }">
      <!-- 只定位连续窗口的首行，后续行按实际高度排版，测量前也不覆盖下一条消息。 -->
      <div v-for="{ row, entry, msg, messageIndex, tools, timestamp, elapsedMs, generatedImageRatio } in rowsWithMsg" :key="String(row.key)" :data-index="row.index" :data-turn-index="entry.kind === 'row' ? entry.projectedIndex : undefined"
           :data-message-id="entry.kind === 'summary' ? `turn:${entry.key}` : String(msg.id)" @vue:mounted="measureRow"
           :class="['msg-virtual-row', { 'is-tool-row': entry.kind === 'summary' || msg.role === 'tool', 'is-interaction-row': entry.kind === 'row' && msg.role === 'interaction' }]">
        <template v-if="entry.kind === 'summary'">
          <TurnWorkSummary
            collapsible-content
            :initial-height="turnCollapse.get(entry.key)?.height"
            :elapsed-ms="entry.elapsedMs"
            :expanded="expandedTurnKeys.has(entry.key)"
            @toggle="toggleTurnSummary(entry.key)"
          >
            <template v-for="(sub, index) in entry.rows.slice(turnCollapse.get(entry.key)?.skip)" :key="String(sub.msg.id)">
              <template v-if="!entry.artifactCardIds.has(String(sub.msg.id))">
                <div v-if="sub.tools" :data-turn-source="sourceIndex(entry, index)">
                  <ChatToolActivity
                    class="msg tool" :data-db-id="sub.msg.dbId || ''" :tools="sub.tools" :session-id="sessionId" :subagent-names="projection.subagentNames"
                    :expanded="expandedActivityIds.has(sub.msg.id)" :expanded-tools="expandedToolMessageIds"
                    :awaiting-reply="false" :elapsed-ms="sub.elapsedMs"
                    :image-result-keys="projection.imageResultKeys"
                    hide-viewed-images
                    hide-image-generation-status
                    @open-file="$emit('openFile', $event)" @reference-click="$emit('referenceClick', $event, sub.msg)"
                    @toggle="toggleActivity(sub.msg.id)" @detail="setToolExpanded"
                  />
                </div>
                <div v-else-if="sub.msg.role === 'context_compacted'" :data-turn-source="sourceIndex(entry, index)" class="chat-context-compacted">
                  {{ t('chatUi.contextCompacted') }}
                </div>
                <div v-else-if="sub.msg.role === 'system'" :data-turn-source="sourceIndex(entry, index)" class="chat-context-compacted ea-msg-system">
                  {{ sub.msg.text }}
                </div>
                <div v-else :class="['msg', sub.msg.agentMessage ? 'member' : sub.msg.role]" :data-turn-source="sourceIndex(entry, index)" :data-db-id="sub.msg.dbId || ''" :data-subagent-id="sub.msg.subagentChildId || undefined">
                  <ChatMessageRow
                    :subagent-expanded="sub.msg.subagentOutput && expandedActivityIds.has(sub.msg.id)" @toggle-subagent="toggleActivity(sub.msg.id)"
                    :msg="sub.msg" :email-tool="emailTools.get(sub.msg.interaction?.toolCallId ?? '')" :timestamp="sub.msg.time"
                    :sources="sourceByMessage.get(sub.msg.id)" :has-following-message="true" :session-id="sessionId" :scope-key="effectiveScopeKey"
                    :is-group-session="isGroupSession" :interaction-answer-mode="interactionAnswerMode"
                    :copied-id="copiedId" :voice-playing-id="voicePlayingId" :voice-bars="voiceBars"
                    @copy="$emit('copy', $event)" @quote="$emit('quote', $event)" @pin="$emit('pin', $event)"
                    :can-pin="canPin && Boolean(sub.msg.dbId) && (sub.msg.role === 'user' || sub.msg._syncKey === `message:${sub.msg.dbId}` || Boolean(sub.msg._syncKey?.startsWith('event:')))"
                    :pinned="Boolean(pinnedMessages?.has(messagePinKey(sub.msg)))" @toggle-voice="$emit('toggleVoice', $event)"
                    @open-file="$emit('openFile', $event)" @download="$emit('download', $event)" @action-click="$emit('actionClick', $event)"
                    @interaction-select="(selectedMsg, option) => $emit('interactionSelect', selectedMsg, option)"
                    @interaction-text-submit="(selectedMsg, text) => $emit('interactionTextSubmit', selectedMsg, text)"
                    @secret-submit="(selectedMsg, values) => $emit('secretSubmit', selectedMsg, values)"
                    @secret-cancel="selectedMsg => $emit('secretCancel', selectedMsg)"
                    @reference-click="$emit('referenceClick', $event, sub.msg)"
                  />
                </div>
              </template>
            </template>
          </TurnWorkSummary>
          <TurnArtifacts
            v-if="entry.artifacts.length"
            :artifacts="entry.artifacts"
            @open-file="$emit('openFile', $event)"
            @download="$emit('download', $event)"
            @reference-click="$emit('referenceClick', $event)"
          />
        </template>
        <div v-else-if="tools">
          <ChatToolActivity
            class="msg tool" :data-db-id="msg.dbId || ''" :tools="tools" :session-id="sessionId" :subagent-names="projection.subagentNames"
            :expanded="expandedActivityIds.has(msg.id)" :expanded-tools="expandedToolMessageIds"
            :awaiting-reply="streaming && statusKind !== 'compaction' && entry.projectedIndex === projection.openGroupIndex" :elapsed-ms="elapsedMs"
            :image-result-keys="projection.imageResultKeys"
            :reply-status="statusKind === 'model' ? statusTyped : undefined"
            @open-file="$emit('openFile', $event)" @reference-click="$emit('referenceClick', $event, msg)"
            @toggle="toggleActivity(msg.id)" @detail="setToolExpanded"
          />
        </div>
        <div v-else-if="msg.role === 'context_compacted'" class="chat-context-compacted">
          {{ t('chatUi.contextCompacted') }}
        </div>
        <div v-else-if="msg.role === 'system'" class="chat-context-compacted ea-msg-system">
          {{ msg.text }}
        </div>
        <div v-else :class="['msg', msg.agentMessage ? 'member' : msg.role]" :data-db-id="msg.dbId || ''" :data-subagent-id="msg.subagentChildId || undefined"
           v-memo="[timestamp, canPin, msg.dbId, msg._syncKey, pinnedMessages?.has(messagePinKey(msg)), msg.role, msg.agentMessage, msg.subagentOutput, msg.subagentElapsedMs, msg.subagentOutput && expandedActivityIds.has(msg.id),  msg.speakerLabel, msg.text, msg.html, msg.streaming, msg._revealOnArrival, messageIndex < messages.length - 1, msg.references, msg.roundId, msg.runOutcome, msg.linkButtons, msg.generatedImageToolCallId, generatedImageRatio, sourceByMessage.get(msg.id), msg.interaction?.resolved, msg.interaction?.expired, msg.interaction?.selectedOptionId, msg.interaction?.selectedOptionIds, msg.interaction?.customAnswer, msg.interaction?.emailCompose, msg.interaction?.questions, msg.interaction?.questionAnswers, emailTools.get(msg.interaction?.toolCallId ?? ''), msg.interaction?.selectionMode, msg.interaction?.allowTextInput, msg.interaction?.customInputActive, msg.interaction?.taskPaused, msg.interaction?.submitting, msg.interaction?.responseText, msg.interaction?.secretFields, interactionAnswerMode, msg.files?.length, msg.files?.map(f => `${f.referenceId ?? f.file_path ?? ''}:${f.attach_id ?? ''}:${f.ext ?? ''}:${f.transcript ?? ''}:${f.transcript_status ?? ''}:${f.transcript_origin ?? ''}`).join(','), msg.quotedText, copiedId === msg.id, voicePlayingId && msg.files?.some(f => f.attach_id === voicePlayingId), voicePlayingId && msg.files?.some(f => f.attach_id === voicePlayingId) ? voiceBars.join(',') : '']">
          <ChatMessageRow
            :subagent-expanded="msg.subagentOutput && expandedActivityIds.has(msg.id)" @toggle-subagent="toggleActivity(msg.id)"
            :msg="msg" :generated-image-ratio="generatedImageRatio" :email-tool="emailTools.get(msg.interaction?.toolCallId ?? '')" :timestamp="timestamp" :sources="sourceByMessage.get(msg.id)" :has-following-message="messageIndex < messages.length - 1" :session-id="sessionId" :scope-key="effectiveScopeKey" :is-group-session="isGroupSession" :interaction-answer-mode="interactionAnswerMode"
            :copied-id="copiedId" :voice-playing-id="voicePlayingId" :voice-bars="voiceBars"
            @copy="$emit('copy', $event)" @quote="$emit('quote', $event)" @pin="$emit('pin', $event)"
            :can-pin="canPin && Boolean(msg.dbId) && (msg.role === 'user' || msg._syncKey === `message:${msg.dbId}` || Boolean(msg._syncKey?.startsWith('event:')))"
            :pinned="Boolean(pinnedMessages?.has(messagePinKey(msg)))"  @toggle-voice="$emit('toggleVoice', $event)"
            @open-file="$emit('openFile', $event)" @download="$emit('download', $event)" @action-click="$emit('actionClick', $event)"
            @interaction-select="(selectedMsg, option) => $emit('interactionSelect', selectedMsg, option)"
            @interaction-text-submit="(selectedMsg, text) => $emit('interactionTextSubmit', selectedMsg, text)"
            @secret-submit="(selectedMsg, values) => $emit('secretSubmit', selectedMsg, values)"
            @secret-cancel="selectedMsg => $emit('secretCancel', selectedMsg)"
            @reference-click="$emit('referenceClick', $event, msg)"
          />
        </div>
      </div>
    </div>
    <div v-if="statusKind && (statusKind === 'compaction' || !(streaming && projection.openGroupIndex !== undefined))" ref="statusEl" class="chat-generation-status">
      <ChatActivityLine :label="statusTyped || t('chatUi.preparingReply')"
        :indicator="statusKind === 'dots' || statusKind === 'model' ? 'dots' : 'running'" />
    </div>
    <slot name="after-messages" />
  </div>
    <FileBrowserContextMenu :show="Boolean(fileMenu)" :x="fileMenu?.x" :y="fileMenu?.y" @close="fileMenu = undefined">
      <button type="button" class="popup-menu-item" @click="runFileMenu(false)">
        <Icon name="action.expand" :size="13" />{{ t('filesUi.openFile') }}
      </button>
      <button v-if="fileMenu?.file || fileMenu?.libraryHref || fileMenu?.attachmentPath" type="button" class="popup-menu-item" @click="runFileMenu(true)">
        <Icon name="file.folder-open" :size="13" />{{ t('filesUi.revealPreviewFolder') }}
      </button>
    </FileBrowserContextMenu>
    <PageLoadingState v-if="loadingHistory" class="chat-switch-loading" />
    <slot v-if="$slots.empty && !messages.length && !loadingHistory" name="empty" />
    <ChatEmptyHero v-else-if="showEmptyHero" class="chat-empty-overlay" :title="emptyHeroTitle">
      <template #icon>
        <span class="chat-empty-gugu-mark" />
      </template>
    </ChatEmptyHero>
    <ChatScrollToBottom :visible="showScrollToBottom && !positioning" @jump="scrollToBottom" />
  </div>
</template>

<script setup lang="ts">
/**
 * 虚拟列表、滚动容器和消息行排列的唯一所有权：真实可滚动 DOM（messagesEl）、
 * @tanstack/vue-virtual 实例和逐行测量都收在这里。不拥有发送请求或消息数据本身——
 * messages 由 GuguChat.vue 持有并作为 prop 传入，这里只读取展示、不重新赋值整个数组
 * （html 懒渲染回填除外：那是纯展示缓存，不是业务字段）。
 *
 * 父组件仍需要拿到真实滚动容器（scrollTop/scrollHeight/addEventListener）和
 * virtualizer 的 scrollToIndex（流式跟随滚动、切会话定位、搜索跳转高亮），
 * 通过 defineExpose 暴露 el 和 scrollToIndex，不把这些操作重新实现一遍。
 */
import PageLoadingState from '@/components/common/feedback/PageLoadingState.vue'
import type { ChatHistoryState } from '../sessions/useChatHistoryPagination'
import { getAccountBoundaryEpoch } from '@/utils/accountBoundary'
import { externalScrollKey, waitForMessageLayout, type SessionScrollAnchor } from '../sessions/sessionLifecycle'
import { ref, computed, inject, provide, watch, watchEffect, nextTick, onActivated, onDeactivated, onMounted, onBeforeUnmount, onUnmounted, type VNode } from 'vue'
import { useI18n } from 'vue-i18n'
import { defaultRangeExtractor, elementScroll, observeElementOffset, observeElementRect, useVirtualizer } from '@tanstack/vue-virtual'
import ChatActivityLine from './tools/ChatActivityLine.vue'
import ChatToolActivity from './tools/ChatToolActivity.vue'
import TurnArtifacts from './tools/TurnArtifacts.vue'
import { type TurnArtifactItem, extractTurnArtifacts, needsSentFileDetails } from './tools/turnArtifacts'
import { useTurnCollapse } from './tools/useTurnCollapse'
import TurnWorkSummary from './tools/TurnWorkSummary.vue'
import { planTurnWorkSummaries, resolveTurnSummaryRole, shouldKeepAssistantVisible, type TurnSummaryCandidate } from './tools/turnSummary'
import { isSteeredMessage } from '../queue/steeredMessage'
import { useChatSources } from '../sessions/useChatSources'
import type { ChatSource } from '../sessions/chatSources'
import { agentApi } from '@/services/api'
import { chatSubagentLinkKey, chatToolDetailsKey } from '../messages/chatPresentationAccess'
import { imageGenerationCallKey, needsSubagentDetails, projectChatRows } from './tools/toolActivity'
import ChatMessageRow from './ChatMessageRow.vue'
import ChatEmptyHero from './ChatEmptyHero.vue'
import { chatViewportKey, useChatViewport } from './useChatViewport'
import ChatScrollToBottom, { SCROLL_TO_BOTTOM_THRESHOLD } from './ChatScrollToBottom.vue'
import Icon from '@/components/common/icons/Icon.vue'
import type { ChatMessage, ChatFile, ChatReference, InteractionAnswerMode } from '../chatTypes'
import DocumentFindBar from '../../viewers/DocumentFindBar.vue'
import { useChatFind } from './useChatFind'
import FileBrowserContextMenu from '@/components/common/file-browser/FileBrowserContextMenu.vue'
import { useOpenContainingFolder } from '@/composables/files/useOpenContainingFolder'
import { errorMessage, showAppError, showAppNotice } from '@/composables/core/useAppToast'
import { libraryLinkPattern, useChatFileTargets } from '../messages/useChatFileTargets'

const props = defineProps<{
  canPin?: boolean
  pinnedMessages?: ReadonlySet<string>
  messages: ChatMessage[]
  sessionId: number | null
  scopeKey?: string | number | null
  hideEmptyHero?: boolean
  isGroupSession: boolean
  interactionAnswerMode: InteractionAnswerMode
  copiedId: number | null
  voicePlayingId: string | null
  voiceBars: number[]
  expanded: boolean
  resizing: boolean
  streaming: boolean
  statusKind: string
  statusTyped: string
  historyState?: ChatHistoryState
  onLoadHistory?: () => void
  sessionSettling: boolean
}>()

defineEmits<{
  copy: [msg: ChatMessage]
  quote: [msg: ChatMessage]
  pin: [msg: ChatMessage]
  toggleVoice: [file: ChatFile]
  openFile: [file: ChatFile]
  download: [file: ChatFile]
  actionClick: [e: MouseEvent]
  interactionSelect: [msg: ChatMessage, option: { id: string; label: string; token: string; selectedOptionIds?: string[]; customAnswer?: string }]
  interactionTextSubmit: [msg: ChatMessage, text: string]
  secretSubmit: [msg: ChatMessage, values: Record<string, string>]
  secretCancel: [msg: ChatMessage]
  referenceClick: [reference: ChatReference, msg?: ChatMessage]
}>()

const { t, locale } = useI18n()
const effectiveScopeKey = computed(() => props.scopeKey ?? props.sessionId)
// 有 greeting 消息（_greeting: true）或任意历史消息时均不视为空会话，避免遮挡或替换问候语。
const showEmptyHero = computed(() =>
  !props.hideEmptyHero
  && !switchBuffered.value
  && !props.sessionSettling
  && !props.streaming
  && !props.historyState?.loading
  && !props.messages.length
  && !props.messages.some(m => m._greeting),
)
const emptyHeroIndex = ref(Math.floor(Math.random() * 4))
watch(effectiveScopeKey, () => { emptyHeroIndex.value = Math.floor(Math.random() * 4) })
const emptyHeroTitle = computed(() => {
  const list = locale.value.startsWith('en')
    ? ['Gugu is awake — what’s the plan?', 'Any spark we should chase today?', 'Drop a task, or just think out loud', 'Ready when you are ✨']
    : locale.value.startsWith('ja')
    ? ['咕咕、起動しました。何をしますか？', '今日はどんなアイデアを形にしますか？', 'タスクでも雑談でも、どうぞ', 'いつでも始められます ✨']
    : ['咕咕已上线，有什么点子？', '今天想一起折腾点什么？', '灵感来了吗？随时开聊～', '发个任务，或者随便聊聊']
  return list[emptyHeroIndex.value % list.length]
})
const { canResolveLibraryLink, resolveLibraryTarget, openLocalPathTarget, resolveAttachmentTarget, openLocalPath, decodeFile } = useChatFileTargets()
const openContainingFolder = useOpenContainingFolder()
const fileMenu = ref<{ x: number; y: number; button: HTMLElement; file?: NonNullable<ReturnType<typeof decodeFile>>; libraryHref?: string; attachmentPath?: string }>()
watch(effectiveScopeKey, () => { fileMenu.value = undefined })

function openChatFileMenu(event: MouseEvent) {
  const button = event.target instanceof Element ? event.target.closest<HTMLElement>(
    'a[href^="#local-file/"], .chat-reference[data-ref-type="file"], button[data-object-type="file"]',
  ) : null
  if (!button) return
  const href = button.getAttribute('href') ?? ''
  const reference = button.dataset.refId ?? button.dataset.chatFileReference ?? ''
  const file = decodeFile(reference)
  const libraryHref = canResolveLibraryLink && libraryLinkPattern.test(href) ? href : undefined
  const attachment = button.dataset.chatFileReference
  const attachmentPath = attachment && (
    /^\/personal\//u.test(attachment)
    || canResolveLibraryLink && (
      /^\/(?:project|workspace)\//u.test(attachment)
      || /^file:\/\/\/(?!\/)/i.test(attachment)
      || /^\/(?!\/)/u.test(attachment)
      || /^[A-Za-z]:[\\/]/u.test(attachment)
    )
  ) ? attachment : undefined
  event.preventDefault()
  event.stopPropagation()
  fileMenu.value = { x: event.clientX, y: event.clientY, button, file: file ?? undefined, libraryHref, attachmentPath }
}

async function runFileMenu(containingFolder: boolean) {
  const menu = fileMenu.value
  fileMenu.value = undefined
  if (!menu) return
  if (!containingFolder) {
    menu.button.click()
    return
  }
  try {
    const target = menu.libraryHref ? await resolveLibraryTarget(menu.libraryHref)
      : menu.attachmentPath ? await resolveAttachmentTarget(menu.attachmentPath) : undefined
    const file = menu.file ?? (target?.kind === 'file' ? decodeFile(target.id) : null)
    if (file) await openContainingFolder(file)
    else if (menu.libraryHref && await openLocalPathTarget(menu.libraryHref, true)) return
    else if (menu.attachmentPath && await openLocalPath(menu.attachmentPath, true)) return
    else showAppNotice(t('mindUi.referenceMissing'))
  } catch (error) { showAppError(errorMessage(error)) }
}
const positions = inject(externalScrollKey, null)
const positionKey = typeof props.scopeKey === 'string' && positions ? props.scopeKey : undefined
const opening = ref(positionKey !== undefined && props.messages.length > 0)
const messagesEl = ref<HTMLElement | null>(null)
const switchBuffered = ref(false)
// 虚拟行进入窗口后才能量出行内偏移。定位期间保留布局，不为缓存额外显示加载提示。
const anchorPending = ref(false)
const positioning = computed(() => opening.value || switchBuffered.value || anchorPending.value)
// 480ms 只限制卡片排版等待，慢历史请求始终保留共享加载态。
const loadingHistory = computed(() => switchBuffered.value || (props.sessionSettling && !props.messages.length))
const { bottom, distance, reconcile } = inject(chatViewportKey, null)
  ?? useChatViewport(messagesEl, () => props.sessionSettling, cancelScroll)
const showScrollToBottom = computed(() => distance.value > SCROLL_TO_BOTTOM_THRESHOLD)
const expandedToolMessageIds = ref(new Set<string>())
const expandedActivityIds = ref(new Set<number>())
const expandedTurnKeys = ref(new Set<string>())
function toggleActivity(id: number) {
  if (expandedActivityIds.value.has(id)) expandedActivityIds.value.delete(id)
  else expandedActivityIds.value.add(id)
}
function openSubagent(childId: string): boolean {
  let targetEntryIndex = -1
  let targetMsgId: number | undefined
  let summaryKey: string | undefined
  for (const [entryIndex, entry] of displayEntries.value.entries()) {
    if (entry.kind === 'summary') {
      const match = entry.rows.find(row => row.msg.subagentOutput && row.msg.subagentChildId === childId)
      if (match) {
        targetEntryIndex = entryIndex
        targetMsgId = match.msg.id
        summaryKey = entry.key
        break
      }
    } else if (entry.projected.msg.subagentOutput && entry.projected.msg.subagentChildId === childId) {
      targetEntryIndex = entryIndex
      targetMsgId = entry.projected.msg.id
      break
    }
  }
  if (targetEntryIndex < 0 || targetMsgId === undefined) return false
  if (summaryKey && !expandedTurnKeys.value.has(summaryKey)) {
    const next = new Set(expandedTurnKeys.value)
    next.add(summaryKey)
    expandedTurnKeys.value = next
  }
  if (!expandedActivityIds.value.has(targetMsgId)) {
    const next = new Set(expandedActivityIds.value)
    next.add(targetMsgId)
    expandedActivityIds.value = next
  }
  cancelScroll()
  virtualizer.value.scrollToIndex(targetEntryIndex, { align: 'center' })
  void nextTick(() => {
    messagesEl.value?.querySelector(`[data-subagent-id="${CSS.escape(childId)}"]`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  })
  return true
}
provide(chatSubagentLinkKey, {
  resolveName: childId => projection.value.subagentNames.get(childId),
  open: openSubagent,
})
function toggleTurnSummary(key: string) {
  const next = new Set(expandedTurnKeys.value)
  if (next.has(key)) {
    if (messagesEl.value) bottom.prepareCollapse(messagesEl.value)
    if (!bottom.isPinned()) virtualizer.value.cancelScroll()
    next.delete(key)
  } else next.add(key)
  expandedTurnKeys.value = next
}
const readToolDetails = inject(chatToolDetailsKey, agentApi.getToolEventDetails)
const requestedToolDetails = new WeakSet<ChatMessage>()
watchEffect(() => {
  const sessionId = props.sessionId
  if (sessionId == null) return
  for (const msg of props.messages) {
    const source = msg._toolDetailsSource
    const needDetails = needsSubagentDetails(msg) || needsSentFileDetails(msg)
    if (source && msg.toolDetailsAvailable && needDetails && !requestedToolDetails.has(msg)) {
      requestedToolDetails.add(msg)
      void readToolDetails(sessionId, source).then(details => {
        if (props.sessionId !== sessionId) return
        if ((needsSubagentDetails(msg) || needsSentFileDetails(msg)) && Object.hasOwn(details, 'toolResult')) {
          msg.toolResult = details.toolResult
        }
        if (msg.toolInput === undefined && Object.hasOwn(details, 'toolInput')) msg.toolInput = details.toolInput
      }).catch(() => {
        // 历史工具详情仍可通过普通工具入口重试。
      })
    }
  }
})
const emailTools = computed(() => new Map(props.messages.flatMap(message =>
  message.toolName === 'send_email' && message.toolCallId ? [[message.toolCallId, {
    status: message.toolStatus, result: message.toolResult,
  }] as const] : [])))
const projection = computed(() => projectChatRows(props.messages))
function isInterruptedOutcome(outcome?: ChatMessage['runOutcome']) {
  if (!outcome) return false
  return Boolean(outcome.errorCode || outcome.status === 'failed' || outcome.status === 'interrupted' || outcome.status === 'unknown')
}
const turnPlans = computed(() => {
  const candidates: TurnSummaryCandidate[] = projection.value.rows.map((row, idx) => {
    const msg = row.msg
    const resolvedConfirm = msg.role === 'interaction'
      && msg.interaction?.kind === 'confirm'
      && Boolean(msg.interaction.resolved || msg.interaction.expired)
    const role = resolveTurnSummaryRole({
      hasToolGroup: Boolean(row.tools),
      msgRole: msg.role,
      agentMessage: Boolean(msg.agentMessage),
      subagentOutput: Boolean(msg.subagentOutput),
      resolvedConfirm,
    })
    const toolInterrupted = Boolean(row.tools?.some(t => t.toolStatus === 'waiting'))
    return {
      key: String(msg.id ?? msg.dbId ?? idx),
      role,
      isSteer: isSteeredMessage(msg),
      hasText: Boolean(msg.text?.trim() || msg.html?.trim()),
      hasTools: Boolean(row.tools?.length),
      hasFiles: Boolean(msg.files?.length),
      keepVisible: role === 'assistant' && shouldKeepAssistantVisible(msg.text, msg.html),
      streaming: Boolean(msg.streaming),
      interrupted: isInterruptedOutcome(msg.runOutcome) || toolInterrupted,
      timestamp: msg._createdAt,
      endTimestamp: msg._updatedAt ?? msg._createdAt,
    }
  })
  return planTurnWorkSummaries(candidates, { active: props.streaming })
})
const preservingReading = ref(false)
let readingFrame = 0
function finishReadingLayout() {
  cancelAnimationFrame(readingFrame)
  preservingReading.value = false
}
// 滚动中虚拟列表通常延后测量。多行换成一个摘要时，先提交真实行高，
// 再计算阅读锚点或 FLIP 起点，避免按 96px 的估算高度截断滚动位置。
async function measureSummary() {
  const list = virtualizer.value
  for (const node of messagesEl.value?.querySelectorAll<HTMLElement>('.msg-virtual-row[data-message-id^="turn:"]') ?? [])
    list.resizeItem(Number(node.dataset.index), node.offsetHeight)
  await nextTick()
  reconcileBottom()
}
function beginReadingLayout() {
  // 多行替换成摘要的首轮估算会临时缩短列表，禁止将这个瞬间误认为用户已回到底部。
  cancelScroll()
  preservingReading.value = true
  cancelAnimationFrame(readingFrame)
  // 等首轮 ResizeObserver 回填摘要实际高度后再恢复虚拟列表的锚定。
  readingFrame = requestAnimationFrame(() => { readingFrame = requestAnimationFrame(finishReadingLayout) })
}
const turnCollapse = useTurnCollapse(
  messagesEl, () => effectiveScopeKey.value, () => props.streaming, turnPlans, expandedTurnKeys,
  { isPinned: bottom.isPinned, measureSummary }, beginReadingLayout,
)
const isGathering = ref(false)
let gatheringTimer: ReturnType<typeof setTimeout> | undefined
watch(turnCollapse, (next) => {
  if (!next.size) return
  isGathering.value = true
  clearTimeout(gatheringTimer)
  gatheringTimer = setTimeout(() => { isGathering.value = false }, 420)
})
onBeforeUnmount(() => { clearTimeout(gatheringTimer) })
function onCollapseSettled() {
  if (isGathering.value && !messagesEl.value?.querySelector('.turn-work-reveal.is-gathering')) {
    clearTimeout(gatheringTimer)
    isGathering.value = false
  }
}
type ProjectedRow = (typeof projection.value.rows)[number]
type DisplayEntry =
  | { kind: 'summary'; startIndex: number; key: string; elapsedMs?: number; rows: ProjectedRow[]; artifacts: TurnArtifactItem[]; artifactCardIds: Set<string> }
  | { kind: 'row'; projected: ProjectedRow; projectedIndex: number }
function sourceIndex(entry: Extract<DisplayEntry, { kind: 'summary' }>, index: number) {
  return entry.startIndex + (turnCollapse.value.get(entry.key)?.skip ?? 0) + index
}
function firstRow(entry?: DisplayEntry) {
  return entry?.kind === 'summary' ? entry.rows[0] : entry?.projected
}
// 投影行折叠为摘要后，虚拟窗口的索引与原始消息、投影行均不再一一对应。
function displayIndex(messageIndex: number) {
  const index = projection.value.rowIndexByMessageIndex[messageIndex]
  if (index === undefined) return
  if (!turnPlans.value.length) return index
  const found = displayEntries.value.findIndex(entry => entry.kind === 'row'
    ? entry.projectedIndex === index
    : index >= entry.startIndex && index < entry.startIndex + entry.rows.length)
  return found < 0 ? undefined : found
}
const displayEntries = computed<DisplayEntry[]>(() => {
  const rows = projection.value.rows
  const plans = turnPlans.value
  if (!plans.length) return rows.map((projected, projectedIndex) => ({ kind: 'row', projected, projectedIndex }))
  const byStart = new Map(plans.map(plan => [plan.startIndex, plan]))
  const out: DisplayEntry[] = []
  for (let i = 0; i < rows.length; i++) {
    const plan = byStart.get(i)
    if (plan) {
      const grouped = rows.slice(plan.startIndex, plan.endIndex + 1)
      const { artifacts, artifactCardIds } = extractTurnArtifacts(grouped)
      out.push({ kind: 'summary', startIndex: plan.startIndex, key: plan.key, elapsedMs: plan.elapsedMs, rows: grouped, artifacts, artifactCardIds })
      i = plan.endIndex
      continue
    }
    out.push({ kind: 'row', projected: rows[i]!, projectedIndex: i })
  }
  return out
})
const selectionActive = ref(false)
const pinnedSelectionIds = ref<{ anchorId: string; focusId: string } | null>(null)
const messageIndexById = computed(() => {
  const indices = new Map<string, number>()
  for (const [index, entry] of displayEntries.value.entries()) {
    if (entry.kind === 'row') indices.set(String(entry.projected.msg.id), index)
  }
  return indices
})

function setToolExpanded(messageId: number, expanded: boolean) {
  const id = String(messageId)
  const next = new Set(expandedToolMessageIds.value)
  if (expanded) next.add(id)
  else next.delete(id)
  expandedToolMessageIds.value = next
}

function rowMessageId(node: Node | null): string | null {
  const element = node instanceof Element ? node : node?.parentElement
  const row = element?.closest<HTMLElement>('.msg-virtual-row')
  if (!row || !messagesEl.value?.contains(row)) return null
  return row.dataset.messageId || null
}

function onSelectionPointerDown(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return
  const target = event.target instanceof Element ? event.target : null
  if (!target || target.closest('button, a, input, textarea, select, [contenteditable="true"]')) return
  if (!target.closest('.msg-bubble, .tool-detail-shell')) return
  const messageId = rowMessageId(target)
  if (!messageId) return
  selectionActive.value = true
  pinnedSelectionIds.value = { anchorId: messageId, focusId: messageId }
}

function syncPinnedSelection() {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed) {
    if (!selectionActive.value) pinnedSelectionIds.value = null
    return
  }
  const anchorId = rowMessageId(selection.anchorNode)
  const focusId = rowMessageId(selection.focusNode)
  if (anchorId && focusId) pinnedSelectionIds.value = { anchorId, focusId }
  else if (!selectionActive.value) pinnedSelectionIds.value = null
}

function onSelectionPointerEnd() {
  selectionActive.value = false
  syncPinnedSelection()
}

function onSelectionPointerCancel() {
  selectionActive.value = false
  pinnedSelectionIds.value = null
}

watch(() => props.sessionSettling, settling => {
  if (!settling) anchorPending.value = false
})
function reconcileBottom() {
  if (!props.resizing && !preservingReading.value) reconcile()
}

function cancelScroll() {
  anchorPending.value = false
  bottom.release()
  virtualizer.value.cancelScroll()
}

function scrollToBottom() {
  const el = messagesEl.value
  if (!el) return
  anchorPending.value = false
  const end = Math.max(0, el.scrollHeight - el.clientHeight)
  if (el.clientHeight === 0 || end - el.scrollTop > 1) virtualizer.value.scrollToEnd()
  distance.value = 0
  bottom.pin(el)
}

// 消息高度不定长（纯文本/代码块/文件卡片/语音条差异很大），measureElement 首次挂载
// 后用真实高度回填、并自带 ResizeObserver 持续纠偏（图片/缩略图迟一拍加载导致变高也能跟上）。
const msgsPadTop = computed(() => props.expanded ? 20 : 12)
const statusEl = ref<HTMLElement | null>(null)
const statusHeight = ref(0)
// 历史前插可能发生在用户滚动后、浏览器派发 scroll 之前。先同步旧窗口的真实
// 偏移，再让虚拟列表按消息键计算新位置，避免前插把最后一次滚动抵消掉。
watch([effectiveScopeKey, () => props.messages[0]?.id], ([scope, first], [previous, oldFirst]) => {
  const el = messagesEl.value
  if (suspended || !el || scope !== previous || oldFirst == null || first === oldFirst || bottom.isPinned()) return
  if (!props.messages.some(message => message.id === oldFirst)) return
  const previousLimit = el.scrollHeight - el.clientHeight
  virtualizer.value.scrollOffset = el.scrollTop
  // Vue 更新占位高度前，浏览器会把较远的目标截在旧上限。在本次 DOM 提交后
  // 补齐同一锚点的偏移，不再发起跨帧滚动，也不覆盖后续的用户操作。
  void nextTick(() => {
    if (messagesEl.value !== el || effectiveScopeKey.value !== scope || bottom.isPinned()) return
    const target = virtualizer.value.scrollOffset
    if (target != null && target > previousLimit && Math.abs(el.scrollTop - previousLimit) <= 1)
      el.scrollTop = target
  })
})
// KeepAlive 将整页移出文档后，滚动容器可能报告 0。保留虚拟窗口的阅读坐标。
let suspended = false
onDeactivated(() => { suspended = true })
onActivated(() => {
  if (!suspended) return
  suspended = false
  const el = messagesEl.value
  if (!el) return
  const list = virtualizer.value
  if (bottom.isPinned()) el.scrollTop = el.scrollHeight
  else if (list.scrollOffset != null) el.scrollTop = list.scrollOffset
  // 虚拟列表会停止观察被移出文档的行，激活时 Vue 复用节点，不再触发 mounted。
  for (const row of el.querySelectorAll<HTMLElement>('.msg-virtual-spacer > .msg-virtual-row'))
    list.measureElement(row)
  reconcileBottom()
})

const virtualizer = useVirtualizer({
  get paddingStart() { return msgsPadTop.value },
  get paddingEnd() { return statusHeight.value },
  get count() { return displayEntries.value.length },
  // 复用虚拟库的稳定 key 锚定，插入旧页时保留当前消息及其视口内偏移。
  get anchorTo() { return props.resizing || preservingReading.value ? 'start' as const : 'end' as const },
  followOnAppend: false,
  // 保留前插历史时的键锚定。行高变化只由公共贴底逻辑处理，避免用上一帧的
  // 虚拟偏移判定仍在底部，覆盖刚刚发生、尚未派发 scroll 事件的上翻。
  scrollEndThreshold: -1,
  scrollToFn(offset, options, instance) {
    // 测量上方新挂载行时，增量必须加在用户当前的位置上；显式跳转仍使用目标坐标。
    const el = instance.scrollElement
    const base = el && options.adjustments != null && !bottom.isPinned() ? el.scrollTop : offset
    elementScroll(base, options, instance)
  },
  getScrollElement: () => messagesEl.value,
  initialRect: { width: 800, height: 600 },
  observeElementOffset: (instance, cb) => observeElementOffset(instance, (offset, scrolling) => {
    if (!suspended) cb(offset, scrolling)
  }),
  observeElementRect: (instance, cb) => observeElementRect(instance, rect => {
    if (rect.height > 0 || rect.width > 0) cb(rect)
  }),
  // 连续排版保留小数像素。默认逐行取整会让末行越过占位下沿，滚到底仍被裁掉。
  // 重新进入窗口的行也可能已换行或重新解析，首次测量不沿用卸载前的缓存。
  measureElement: (node, entry) => entry?.borderBoxSize?.[0]?.blockSize ?? (node as HTMLElement).offsetHeight,
  estimateSize: () => 96,
  // 前后各多挂载 10 条，覆盖快速滚动时的缓冲区；Mermaid 首次计算会由共享 LRU 缓存复用。
  overscan: 10,
  // 原生文本选区跨多屏时，保留锚点到当前端点之间的全部行；选区清空后恢复普通窗口。
  rangeExtractor: (range) => {
    const visibleIndices = defaultRangeExtractor(range)
    const pinned = pinnedSelectionIds.value
    if (!pinned || visibleIndices.length === 0) return visibleIndices
    const anchorIndex = messageIndexById.value.get(pinned.anchorId)
    const focusIndex = messageIndexById.value.get(pinned.focusId)
    if (anchorIndex == null || focusIndex == null) return visibleIndices
    const start = Math.min(visibleIndices[0], anchorIndex, focusIndex)
    const end = Math.max(visibleIndices[visibleIndices.length - 1], anchorIndex, focusIndex)
    return Array.from({ length: end - start + 1 }, (_, offset) => start + offset)
  },
  // 虚拟行 key 必须唯一对应一个展示气泡。一个持久化助手消息可能展开为多个
  // timeline 气泡，共享 dbId；优先使用前端气泡 id，避免 key 冲突和测量高度串行。
  get getItemKey() {
    const entries = displayEntries.value
    const scope = effectiveScopeKey.value
    return (index: number) => {
      const entry = entries[index]
      if (!entry) return `${scope ?? 'new'}:${index}`
      if (entry.kind === 'summary') return `${scope}:turn-summary:${entry.key}`
      const message = entry.projected.msg
      return `${scope}:${positionKey && message._syncKey ? message._syncKey : message.id}`
    }
  },
})
// 只补偿完全位于视口上方的行；跨越顶部的长消息变高不应推动正在阅读的内容。
// 上翻时新挂载行与 Markdown 异步变高共用此规则，避免首次测量按整条高度误补偿。
// 插入旧页时虚拟偏移先于 DOM 更新，测量补偿应使用同一坐标。
// 尺寸过渡由窗口域维护视口底部锚点，避免虚拟列表同时纠偏。
watchEffect(() => {
  virtualizer.value.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) =>
    !bottom.isPinned() && !preservingReading.value && !props.resizing && item.end <= (instance.scrollOffset ?? instance.scrollElement?.scrollTop ?? 0)
})
const { findBar, findOpen, findQuery, findCurrent, findTotal, stepFind, closeFind } = useChatFind(
  messagesEl, () => effectiveScopeKey.value, () => projection.value.rows,
  index => navigateToRow(index, { align: 'center', behavior: 'auto' }),
)
const virtualRows = computed(() => virtualizer.value.getVirtualItems())
const nearHistoryTop = computed(() => (virtualRows.value[0]?.index ?? 0) <= 10)
// 行与占位高度共用虚拟列表的同一次测量。
const virtualTotalSize = computed(() => virtualizer.value.getTotalSize())
// v-for 需要同时拿到虚拟行的定位信息（row）和它对应的消息（msg），zip 成一个数组，
// 这样消息行内部的模板完全不用改，照样按 msg.xxx 取值。
interface RowWithMsg {
  row: (typeof virtualRows.value)[number]
  entry: DisplayEntry
  msg: ChatMessage
  messageIndex: number
  tools?: ChatMessage[]
  timestamp?: string
  elapsedMs?: number
  generatedImageRatio?: number
}
const rowsWithMsg = computed<RowWithMsg[]>(() => virtualRows.value.flatMap((row): RowWithMsg[] => {
  const entry = displayEntries.value[row.index]
  if (!entry) return []
  if (entry.kind === 'summary') {
    const placeholder = { id: -1, role: 'tool', text: '', time: '' } as ChatMessage
    return [{ row, entry, msg: placeholder, messageIndex: -1, tools: undefined, timestamp: undefined, elapsedMs: entry.elapsedMs, generatedImageRatio: undefined }]
  }
  const { msg, messageIndex, tools, elapsedMs } = entry.projected
  const timestamp = tools ? undefined : msg.time
  const imageCallKey = imageGenerationCallKey(msg, msg.generatedImageToolCallId)
  const generatedImageRatio = imageCallKey ? projection.value.imageGenerationRatios.get(imageCallKey) : undefined
  return [{ row, entry, msg, messageIndex, tools, timestamp, elapsedMs, generatedImageRatio }]
}))
const visibleChatMessages = computed(() => rowsWithMsg.value.filter(item => item.entry.kind === 'row').map(row => row.msg))
const sourcesForMessage = useChatSources(() => props.sessionId, () => props.messages, () => visibleChatMessages.value)
const sourceByMessage = computed<Map<number, ChatSource[] | undefined>>(previous => new Map(rowsWithMsg.value
  .filter(row => row.msg.role === 'ai')
  .map(({ msg, messageIndex }) => {
    const sources = sourcesForMessage(msg, messageIndex)
    const existing = previous?.get(msg.id)
    return [msg.id, sources && existing?.length === sources.length && sources.every((source, index) => source === existing[index])
      ? existing : sources] as const
  })))

watch(effectiveScopeKey, (scope, previous, onCleanup) => {
  // 新对话首条消息取得正式会话编号时仍是原来的视图。
  if (scope != null && previous == null && !props.sessionSettling && props.streaming) return
  finishReadingLayout()
  cancelScroll()
  expandedToolMessageIds.value = new Set()
  expandedActivityIds.value = new Set()
  expandedTurnKeys.value = new Set()
  selectionActive.value = false
  pinnedSelectionIds.value = null
  // 在新行挂载前清理旧尺寸，保留新行首次测量的真实高度。
  virtualizer.value.measure()
  // 已挂载的目标快照可立即阅读，交互与续流仍等待本轮历史校验。
  const cached = props.sessionSettling && props.messages.length > 0
  const shouldBuffer = () => !cached && (props.sessionSettling || Boolean(
    messagesEl.value?.querySelector('[data-smart-objects] [aria-busy="true"]'),
  ))
  const bufferedHistory = scope != null && props.sessionSettling && !cached
  switchBuffered.value = bufferedHistory

  let frame = 0
  let deadline: ReturnType<typeof setTimeout> | undefined
  let cancelled = false
  let previousSize: number | undefined
  const reveal = () => {
    cancelAnimationFrame(frame)
    clearTimeout(deadline)
    switchBuffered.value = false
  }
  onCleanup(() => {
    cancelled = true
    cancelAnimationFrame(frame)
    clearTimeout(deadline)
  })

  void nextTick(() => {
    if (cancelled) return
    if (!props.sessionSettling) scrollToBottom()
    if (scope == null || !shouldBuffer()) {
      reveal()
      return
    }
    switchBuffered.value = true

    // 首屏先在原位挂载，等卡片补齐和行高稳定后再展示。
    // 慢请求由上限放行，避免单张卡片挡住整个会话。
    deadline = setTimeout(reveal, 480)
    const check = () => {
      const pendingCard = messagesEl.value?.querySelector(
        '[data-smart-objects] [aria-busy="true"]',
      )
      const size = virtualTotalSize.value
      if ((!props.sessionSettling || props.messages.length) && !pendingCard && (previousSize === size || bufferedHistory)) {
        reveal()
        return
      }
      previousSize = props.sessionSettling || pendingCard ? undefined : size
      frame = requestAnimationFrame(check)
    }
    frame = requestAnimationFrame(check)
  })
}, { flush: 'pre' })
function measureRow({ el }: VNode) {
  if (!(el instanceof HTMLElement)) return
  const list = virtualizer.value
  list.measureElement(el)
  // 滚动中虚拟列表会等 ResizeObserver 再测量，窗口上方新挂载的行需在本次绘制前补偿。
  const index = Number(el.dataset.index)
  if (list.isScrolling && index < (list.range?.startIndex ?? 0) && !bottom.isPinned())
    list.resizeItem(index, el.offsetHeight)
}

// 列表由会话 ID 加键。空壳先挂载时，等首批历史到达再定位。
if (positionKey !== undefined && positions) {
  const epoch = getAccountBoundaryEpoch()
  let started = false
  watch(() => props.messages.length, async count => {
    if (!count || started) return
    started = true
    opening.value = true
    await nextTick()
    const current = () => epoch === getAccountBoundaryEpoch() ? messagesEl.value : null
    if (!current()) return
    const anchor = positions.get(positionKey)
    const index = anchor ? props.messages.findIndex(message => message._syncKey === anchor.messageKey) : -1
    const correct = () => Boolean(anchor && index >= 0 && restoreScrollAnchor(index, anchor.offset))
    if (index < 0) scrollToBottom()
    else correct()
    await waitForMessageLayout(current, correct)
    if (!current()) return
    if (bottom.isRestoring()) bottom.release()
    opening.value = anchorPending.value = false
  }, { immediate: true })
  onBeforeUnmount(() => {
    if (!started || opening.value || epoch !== getAccountBoundaryEpoch()) return
    const anchor = captureScrollAnchor()
    if (anchor !== undefined) positions.set(positionKey, anchor)
  })
}

onMounted(() => {
  document.addEventListener('selectionchange', syncPinnedSelection)
  window.addEventListener('pointerup', onSelectionPointerEnd)
  window.addEventListener('pointercancel', onSelectionPointerCancel)
  nextTick(() => {
    if (positionKey === undefined && !props.sessionSettling && props.messages.length) scrollToBottom()
  })
})
onUnmounted(() => {
  cancelAnimationFrame(readingFrame)
  document.removeEventListener('selectionchange', syncPinnedSelection)
  window.removeEventListener('pointerup', onSelectionPointerEnd)
  window.removeEventListener('pointercancel', onSelectionPointerCancel)
})

// Markdown 由挂载后的消息行按需渲染，避免滚动时回写消息并重新计算收纳分组。
watch([virtualTotalSize, switchBuffered, () => props.sessionSettling], reconcileBottom, { flush: 'post' })
watch(messagesEl, (el, _, cleanup) => {
  if (!el) return
  const observer = new ResizeObserver(reconcileBottom)
  observer.observe(el)
  cleanup(() => observer.disconnect())
}, { flush: 'post' })
watch(statusEl, (status, _, onCleanup) => {
  if (!status) {
    statusHeight.value = 0
    return
  }
  const update = () => {
    statusHeight.value = status.offsetHeight
  }
  update()
  const observer = new ResizeObserver(update)
  observer.observe(status)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })

function captureScrollAnchor(): SessionScrollAnchor | null | undefined {
  const el = messagesEl.value
  if (!el) return undefined
  const { clientHeight, scrollTop, scrollHeight } = el
  if (!clientHeight) return undefined
  if (scrollHeight - scrollTop - clientHeight <= 1) return null
  const row = virtualRows.value.find(({ start, end, index }) =>
    end > scrollTop && start < scrollTop + clientHeight && firstRow(displayEntries.value[index])?.msg._syncKey,
  )
  const messageKey = row && firstRow(displayEntries.value[row.index])?.msg._syncKey
  return row && messageKey ? { messageKey, offset: scrollTop - row.start } : undefined
}

function navigateToRow(index: number, opts: Parameters<typeof virtualizer.value.scrollToIndex>[1]) {
  bottom.release()
  virtualizer.value.scrollToIndex(index, opts)
}

function restoreScrollAnchor(messageIndex: number, offset: number): boolean {
  const index = displayIndex(messageIndex)
  if (index === undefined) return false
  const el = messagesEl.value
  if (!el) return false
  if (props.sessionSettling || opening.value) bottom.restore()
  else bottom.release()
  const row = virtualRows.value.find(item => item.index === index)
  if (!row) {
    anchorPending.value = bottom.isRestoring()
    virtualizer.value.scrollToIndex(index, { align: 'start' })
    return true
  }
  // 消息更新后可能变短，滚动位置仍要留在锚点消息内。
  const target = Math.min(
    Math.max(0, row.start + Math.min(offset, Math.max(0, row.size - 1))),
    Math.max(0, el.scrollHeight - el.clientHeight),
  )
  const correcting = Math.abs(target - el.scrollTop) > 1
  anchorPending.value = anchorPending.value && correcting
  if (!correcting) return false
  virtualizer.value.scrollToOffset(target)
  return true
}

function messagePinKey(msg: ChatMessage) {
  return msg._syncKey?.startsWith('event:') ? msg._syncKey : `message:${msg.dbId}`
}

defineExpose({
  el: computed(() => messagesEl.value),
  scrollToBottom,
  cancelScroll,
  captureScrollAnchor,
  restoreScrollAnchor,
  getVirtualRangeStart: () => firstRow(displayEntries.value[virtualRows.value[0]?.index ?? 0])?.messageIndex ?? 0,
  scrollToIndex: (idx: number, opts: Parameters<typeof virtualizer.value.scrollToIndex>[1]) =>
    navigateToRow(displayIndex(idx) ?? idx, opts),
})
</script>

<style scoped>
/* 高度修正仅由虚拟列表负责，避免浏览器自动锚定再次补偿同一变化。 */
.chat-message-viewport > .document-find-bar { z-index: calc(var(--scrollbar-overlay-z-index) + 2); }
.chat-message-viewport { position: relative; display: flex; flex: 1; min-height: 0; min-width: 0; overflow: hidden; container-type: size; }
.chat-messages { flex: 1; min-height: 0; min-width: 0; overflow-y: auto; overflow-x: hidden; position: relative; overflow-anchor: none; }
/* 测量和收纳期间限制临时溢出，避免提前改变滚动范围。 */
.msg-virtual-spacer { overflow: clip; position: relative; width: 100%; box-sizing: border-box; }
/* 自动收纳从下沿排版，摘要高度过渡时最终答复不跟着上移。 */
.msg-virtual-spacer.is-gathering { display: flex; flex-direction: column; justify-content: flex-end; }
.msg-virtual-row { flex: none; position: relative; display: flow-root; width: 100%; box-sizing: border-box; padding: 0 var(--chat-message-inset, var(--space-md)) var(--space-xs); }
.chat-generation-status { padding: 0 var(--chat-message-inset, var(--space-md)) var(--space-xs); }
.msg-virtual-row > .turn-work-summary + .turn-artifacts { margin-block-start: var(--space-xs); }
/* 表头和横向滚动条挂在滚动容器外，切换会话测量行高时与正文一起隐藏。 */
.chat-messages.is-switch-buffered,
.chat-message-viewport :deep(.chat-messages.is-switch-buffered ~ :is(.md-floating-table-head, .md-floating-table-scroll)) {
  visibility: hidden;
}
.chat-switch-loading { position: absolute; inset: 0; pointer-events: none; min-height: 0; }
.chat-empty-overlay { position: absolute; inset: 0; pointer-events: none; }
.chat-empty-gugu-mark {
  display: block;
  width: 44px;
  height: 44px;
  background-color: currentColor;
  mask: url('/brand/bird-solid.svg') center / contain no-repeat;
  -webkit-mask: url('/brand/bird-solid.svg') center / contain no-repeat;
}
.chat-history-status { position: sticky; top: 0; height: 0; z-index: 1; text-align: center; }
.chat-history-status button { position: relative; margin-top: var(--space-xs); padding: var(--space-xs) var(--space-sm); border: 1px solid var(--input-border); border-radius: var(--radius-sm); background: var(--surface-base); color: var(--text-secondary); font: inherit; cursor: pointer; }
.chat-context-compacted {
  padding: var(--space-xs) var(--space-sm);
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  text-align: center;
}
</style>
