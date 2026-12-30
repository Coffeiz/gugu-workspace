<script setup lang="ts">
import { decodeFileReferenceId } from '@gugu/core/file-reference'
import { isExternalRunActive, nativeProviders } from '@gugu/external-agents/contracts'
import { label, local } from '../utils/locale'
import { computed, ref, watch, type PropType } from 'vue'
import GuguChatScrollToBottom from '@/components/common/gugu-chat/messages/GuguChatScrollToBottom.vue'
import { useMessageBottom } from '../composables/useMessageBottom'
import Icon from '@/components/common/icons/Icon.vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import AgentDriverIcon from './AgentDriverIcon.vue'
import GuguChatAgentMessageSource from '@/components/common/gugu-chat/messages/GuguChatAgentMessageSource.vue'
import GuguChatMessageFooter from '@/components/common/gugu-chat/messages/GuguChatMessageFooter.vue'
import TurnArtifacts from '@/components/common/gugu-chat/messages/tools/TurnArtifacts.vue'
import { type TurnArtifactItem, extractTurnArtifacts } from '@/components/common/gugu-chat/messages/tools/turnArtifacts'
import { useCollapseReveal } from '@/components/common/gugu-chat/messages/tools/useCollapseReveal'
import { useTurnCollapse } from '@/components/common/gugu-chat/messages/tools/useTurnCollapse'
import TurnWorkSummary from '@/components/common/gugu-chat/messages/tools/TurnWorkSummary.vue'
import { planTurnWorkSummaries, type TurnSummaryCandidate } from '@/components/common/gugu-chat/messages/tools/turnSummary'
import { useChatMessageCopy } from '@/components/common/gugu-chat/messages/useChatMessageActions'
import ExternalAttachments from './ExternalAttachments.vue'
import ExternalReply from './ExternalReply.vue'
import ChatEmptyHero from '@/components/common/gugu-chat/messages/ChatEmptyHero.vue'
import ExternalQueue from './ExternalQueue.vue'
import type { QueueChange } from '../types'
import DocumentFindBar from '@/components/common/viewers/DocumentFindBar.vue'
import { useChatFind } from '@/components/common/gugu-chat/messages/useChatFind'
import PersistentRunIndicator from '@/components/common/gugu-chat/common/PersistentRunIndicator.vue'
import ExternalComposer from './ExternalComposer.vue'
import SessionTitleEdit from '@/components/common/gugu-chat/sessions/SessionTitleEdit.vue'
import WorkspaceSelectPopup from '@/components/common/controls/WorkspaceSelectPopup.vue'
import { useExternalWorkspaces } from '../composables/useExternalWorkspaces'
import { i18n } from '@/i18n'
import { useChatFileTargets } from '@/components/common/gugu-chat/messages/useChatFileTargets'
import { useMindRefActions } from '@/composables/mind/useMindRefActions'
import { useOpenContainingFolder } from '@/composables/files/useOpenContainingFolder'
import { usePathFileAccess } from '@/services/pathFileAccess'
import type { LocalFileLink } from '../utils/localFileLinks'
import { errorMessage, showAppError, showAppNotice } from '@/composables/core/useAppToast'
import type { MediaContent } from '../types'
import PageLoadingState from '@/components/common/feedback/PageLoadingState.vue'
import FirstUseEmptyState from '@/components/common/layout/FirstUseEmptyState.vue'
import MarkdownView from '@/components/common/content/MarkdownView.vue'
import { createExternalClient } from '../client'
import { useDesktopReference } from '../../shell/droppedReference'
import { findClickedChatReference, type ChatFile, type ChatMessage, type ChatReference } from '@/components/common/gugu-chat/chatTypes'
import { decodeMindFileReference } from '@/composables/mind/fileReference'
import { openPreviewLightbox, closePreviewLightbox } from '@/composables/shared/usePreviewLightbox'
import GuguChatDropOverlay from '@/components/common/gugu-chat/window/GuguChatDropOverlay.vue'
import GuguChatActivityLine from '@/components/common/gugu-chat/messages/tools/GuguChatActivityLine.vue'
import GuguChatToolActivity from '@/components/common/gugu-chat/messages/tools/GuguChatToolActivity.vue'
import { renderChatMd } from '@/components/common/gugu-chat/messages/markdown'
import { externalChatRows, externalViewedImagePaths } from '../utils/externalChatRows'
import InteractionPromptCard from './InteractionPromptCard.vue'
import { driverLabel } from '../utils/labels'
import type { ExternalAgentConnection, ExternalMessage, ExternalSessionDetail } from '../types'

const { resolveAttachmentTarget, openLocalPath } = useChatFileTargets()
const { openMindRef } = useMindRefActions()
const files = usePathFileAccess()
async function openFile({ path, absolute, sourceLines }: LocalFileLink) {
  try {
    let target: { id: string; kind: 'file' | 'folder' } | null | undefined
    if (absolute) {
      target = await resolveAttachmentTarget(path)
    } else {
      const root = decodeFileReferenceId(props.detail?.directoryId)
      if (!root || root.relativePath || typeof root.directoryId !== 'string')
        return showAppNotice(i18n.global.t('mindUi.referenceMissing'))
      const ref = await files.reference({ directoryId: root.directoryId, relativePath: path })
      target = { id: ref.id, kind: ref.type }
    }
    if (target && await openMindRef(target.kind, target.id, { revealUnsupportedFile: true, sourceLines })) return
    if (absolute && await openLocalPath(path)) return
    showAppNotice(i18n.global.t('mindUi.referenceMissing'))
  } catch (error) { showAppError(errorMessage(error)) }
}

const props = defineProps({
  detail: {
    type: Object as PropType<ExternalSessionDetail | null>,
    default: null,
  },
  detailFromCache: Boolean,
  connection: {
    type: Object as PropType<ExternalAgentConnection | null>,
    default: null,
  },
  loading: {
    type: Boolean,
    default: false,
  },
  draftText: {
    type: String,
    required: true,
  },
  changeQueue: Function as PropType<(id: string, change: QueueChange) => Promise<boolean>>,
  send: {
    type: Function as PropType<(files: MediaContent[], text: string, references: string[], steer?: boolean) => Promise<boolean>>,
    required: true,
  },
  savingPreference: Boolean,
  switchingWorkspace: Boolean,
  creating: Boolean,
  canConfigure: Boolean,
  canSend: {
    type: Boolean,
    default: false,
  },
  reconciling: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits<{
  back: []
  rename: [id: string, title: string]
  workspace: [directoryId: string]
  toggleApproval: []
  cancel: []
  selectModel: [id: string, effort?: string]
  reconcile: []
  respond: [payload: { optionId?: string; answer?: string }]
  'update:draftText': [value: string]
}>()

function renameHandler(id: string) {
  return (title: string) => emit('rename', id, title)
}

const { loadDirectories, options, loadingDirs } = useExternalWorkspaces()
const locked = computed(
  () => !props.canSend || !!props.detail?.queue?.length || !!(props.detail && isExternalRunActive(props.detail.state)) || props.creating || props.savingPreference,
)
function switchWorkspace(workspace: string) {
  const d = props.detail
  if (!d || locked.value || workspace === d.directoryId) return
  emit('workspace', workspace)
}
const composer = ref<InstanceType<typeof ExternalComposer>>()
const { copiedId, copyMsg } = useChatMessageCopy<string>()
function quoteMessage(msg: ExternalMessage) {
  if (!props.detail) return
  const author = msg.handoffFrom?.driverId ?? (msg.role === 'user' ? 'self' : props.detail.driverId)
  composer.value?.insertMessageQuote(msg.text, author)
}
const navigateReference = useDesktopReference()
function openReference(event: MouseEvent, msg: ExternalMessage) {
  const reference = findClickedChatReference(event.target, msg.references)
  const session = props.detail?.id
  if (reference && session) void navigateReference(reference, async () => {
    const id = await createExternalClient().historyReference(session, msg.id, String(reference.id))
    return session === props.detail?.id ? id : null
  })
}
const activity = computed(() => {
  const d = props.detail
  if (!d) return ''
  if (d.compacting) return i18n.global.t('chatUi.contextCompacting')
  if (d.state === 'recorded') return local('等待响应', 'Waiting for a response', '応答待ち')
  if (d.state === 'stopping') return label('停止中')
  if (d.state === 'waiting')
    return d.pendingInteraction?.kind === 'question'
      ? local('等待回答', 'Waiting for your answer', '回答待ち')
      : label('待确认')
  if (
    d.state !== 'running' ||
    d.messages.at(-1)?.streaming ||
    d.messages.some((m) => m.tools?.some((t) => t.status === 'running'))
  )
    return ''
  return local('思考中', 'Thinking', '思考中')
})
const messagesEl = ref<HTMLElement | null>(null)
const { findBar, findOpen, findQuery, findCurrent, findTotal, stepFind, closeFind } =
  useChatFind(messagesEl, () => props.detail?.id)
const expandedGroups = ref<Set<string>>(new Set())
const expandedTools = ref<Set<string>>(new Set())
const expandedTurns = ref<Set<string>>(new Set())
watch(
  () => props.detail?.id,
  () => {
    expandedGroups.value.clear()
    expandedTools.value.clear()
    expandedTurns.value.clear()
    void loadDirectories()
  },
  { immediate: true },
)

function toggleTurn(key: string) {
  const next = new Set(expandedTurns.value)
  if (next.has(key)) {
    prepareCollapse()
    next.delete(key)
  } else next.add(key)
  expandedTurns.value = next
}

function toggleToolGroup(groupKey: string) {
  const next = new Set(expandedGroups.value)
  if (next.has(groupKey)) next.delete(groupKey)
  else next.add(groupKey)
  expandedGroups.value = next
}

function toggleToolDetail(toolId: number, expanded: boolean) {
  const key = String(toolId)
  const next = new Set(expandedTools.value)
  if (expanded) next.add(key)
  else next.delete(key)
  expandedTools.value = next
}

const isBusy = computed(() =>
  Boolean(props.detail && isExternalRunActive(props.detail.state)),
)

// ACP 可能在同一次刷新中送达正文和终态。仅为当前会话执行期间新增的末条回复播放动效。
// 从内存快照静默回填最新历史时（wasFromCache），不把已结束的回复误判为实时到达。
const arrivingReplyId = ref<string>()
watch([() => props.detail, isBusy, () => props.detailFromCache], ([detail], [previous, wasBusy, wasFromCache]) => {
  arrivingReplyId.value = undefined
  if (!detail || !previous || previous.id !== detail.id || !wasBusy || wasFromCache) return
  const last = detail.messages.at(-1)
  if (last?.role === 'assistant' && last.text && !last.streaming && !previous.messages.some(m => m.id === last.id))
    arrivingReplyId.value = last.id
})

const failureMessage = computed(() => props.detail?.runFailure?.message || props.detail?.lastError)
const isUnknown = computed(() => props.detail?.state === 'unknown')

const fixedWorkspace = computed(() => {
  const id = props.detail?.driverId
  return id && id !== 'gugu' && !props.detail?.draftSession && !nativeProviders[id].switchWorkspace
})

const viewedImageRefs = ref(new Map<string, string | null>())
const viewedImageThumbs = ref(new Map<string, string | null>())
const viewedImagePending = new Set<string>()
const viewedImagePaths = computed(() => externalViewedImagePaths(props.detail?.messages ?? []))
const currentViewedImageRefs = computed(() => {
  const map = new Map<string, string>()
  const dir = props.detail?.directoryId ?? ''
  for (const path of viewedImagePaths.value) {
    const key = `${dir}\n${path}`
    const id = viewedImageRefs.value.get(key)
    if (id) map.set(path, id)
  }
  return map
})
const currentViewedImageThumbs = computed(() => {
  const map = new Map<string, string>()
  const session = props.detail?.id ?? ''
  for (const path of viewedImagePaths.value) {
    const key = `${session}\n${path}`
    const url = viewedImageThumbs.value.get(key)
    if (url) map.set(path, url)
  }
  return map
})

watch([() => props.detail?.id, () => props.detail?.directoryId, viewedImagePaths], async ([session, dir, paths]) => {
  const scope = dir ?? ''
  const sessionScope = session ?? ''
  for (const path of paths) {
    const refKey = `${scope}\n${path}`
    const thumbKey = `${sessionScope}\n${path}`
    if ((viewedImageRefs.value.has(refKey) && (!sessionScope || viewedImageRefs.value.get(refKey) || viewedImageThumbs.value.has(thumbKey))) || viewedImagePending.has(thumbKey)) continue
    viewedImagePending.add(thumbKey)
    try {
      let id: string | number | undefined
      if (!viewedImageRefs.value.has(refKey)) {
        try {
          const isAbsolute = /^(?:\/|[a-zA-Z]:[\\/])/u.test(path)
          if (isAbsolute) {
            const target = await resolveAttachmentTarget(path)
            if (target?.kind === 'file') id = target.id
          } else {
            const root = decodeFileReferenceId(dir)
            if (root && !root.relativePath && typeof root.directoryId === 'string') {
              const target = await files.reference({ directoryId: root.directoryId, relativePath: path })
              if (target.type === 'file') id = target.id
            }
          }
        } catch {
          id = undefined
        }
        const nextRefs = new Map(viewedImageRefs.value)
        nextRefs.set(refKey, typeof id === 'string' ? id : null)
        viewedImageRefs.value = nextRefs
      } else {
        id = viewedImageRefs.value.get(refKey) ?? undefined
      }
      if (!id && sessionScope && !viewedImageThumbs.value.has(thumbKey)) {
        const media = await createExternalClient().viewedImage(sessionScope, path).catch(() => null)
        const nextThumbs = new Map(viewedImageThumbs.value)
        nextThumbs.set(thumbKey, media ? `data:${media.mimeType};base64,${media.data}` : null)
        viewedImageThumbs.value = nextThumbs
      }
    } finally {
      viewedImagePending.delete(thumbKey)
    }
  }
}, { immediate: true })

const openContainingFolder = useOpenContainingFolder()
function openViewedImage(reference: ChatReference) {
  if (reference.type !== 'file' || typeof reference.id !== 'string') return
  const decoded = decodeMindFileReference(reference.id)
  const url = decoded ? files.contentUrl(decoded) : files.systemReferenceUrl?.(reference.id, false)
  if (!url) return
  openPreviewLightbox({
    items: [{
      key: reference.id,
      kind: 'image',
      label: local('图片预览', 'Image preview', '画像プレビュー'),
      url,
      canReveal: Boolean(decoded),
      onReveal: decoded ? async () => { closePreviewLightbox(); await openContainingFolder(decoded) } : undefined,
    }],
    ariaLabel: local('图片预览', 'Image preview', '画像プレビュー'),
    closeLabel: label('关闭'),
  })
}
function openViewedImageFile(file: ChatFile & { reference?: string }) {
  if (file.reference) {
    openViewedImage({ type: 'file', id: file.reference, label: file.name || '' })
    return
  }
  if (file._thumbUrl) {
    openPreviewLightbox({
      items: [{ key: file.name, kind: 'image', label: file.name || local('图片预览', 'Image preview', '画像プレビュー'), url: file._thumbUrl }],
      ariaLabel: local('图片预览', 'Image preview', '画像プレビュー'),
      closeLabel: label('关闭'),
    })
  }
}

const rows = computed(() => externalChatRows(props.detail?.messages ?? [], currentViewedImageRefs.value, currentViewedImageThumbs.value))
const turnSummaries = computed(() => {
  const list = rows.value
  const d = props.detail
  const lastStateFailed = Boolean(d && (d.state === 'failed' || d.state === 'cancelled' || d.state === 'unknown'))
  const candidates: TurnSummaryCandidate[] = list.map((item, idx) => {
    const msg = item.msg
    const isLast = idx === list.length - 1
    const role: TurnSummaryCandidate['role'] = item.tools ? 'tool'
      : msg.role === 'assistant' ? 'assistant'
      : msg.role === 'user' ? 'user'
      : msg.role === 'context_compacted' ? 'context_compacted'
      : 'system'
    const toolInterrupted = Boolean(item.tools?.some(t => t.toolStatus === 'waiting'))
    const keepMediaVisible = Boolean(item.files?.length || msg.media?.length || msg.fileLabels?.length)
    return {
      key: `${msg.id}:${item.tools ? 'tools' : 'text'}`,
      role,
      hasText: Boolean(msg.text?.trim()),
      hasTools: Boolean(item.tools?.length),
      hasFiles: Boolean(item.files?.length || msg.media?.length || msg.fileLabels?.length),
      streaming: Boolean(msg.streaming),
      interrupted: toolInterrupted || Boolean(msg.unsent) || (isLast && lastStateFailed),
      isHandoff: Boolean(msg.handoffFrom),
      keepVisible: keepMediaVisible,
      timestamp: msg.createdAt,
      endTimestamp: msg.createdAt,
    }
  })
  return planTurnWorkSummaries(candidates, { active: isBusy.value || Boolean(d?.pendingInteraction) })
})
const turnCollapse = useTurnCollapse(messagesEl, () => props.detail?.id, () => isBusy.value, turnSummaries, expandedTurns)
const statusTransition = useCollapseReveal()
function leaveStatus(el: Element, done: () => void) {
  if (!turnCollapse.value.size) return done()
  statusTransition.prepareLeave(el)
  statusTransition.animateLeave(el, done)
}
type ExternalRowItem = (typeof rows.value)[number]
type RenderSegment =
  | { kind: 'row'; item: ExternalRowItem; index: number }
  | { kind: 'turn'; key: string; elapsedMs?: number; entries: Array<{ item: ExternalRowItem; index: number }>; artifacts: TurnArtifactItem[]; artifactCardIds: Set<string> }
const renderSegments = computed<RenderSegment[]>(() => {
  const list = rows.value
  const plans = turnSummaries.value
  if (!plans.length) return list.map((item, index) => ({ kind: 'row', item, index }))
  const byStart = new Map(plans.map(plan => [plan.startIndex, plan]))
  const out: RenderSegment[] = []
  for (let i = 0; i < list.length; i++) {
    const plan = byStart.get(i)
    if (plan) {
      const entries: Array<{ item: ExternalRowItem; index: number }> = []
      for (let j = plan.startIndex; j <= plan.endIndex; j++) {
        entries.push({ item: list[j]!, index: j })
      }
      const { artifacts, artifactCardIds } = extractTurnArtifacts(
        entries.map(({ item }) => {
          const mediaFiles: ChatFile[] | undefined = item.msg.media?.length
            ? item.msg.media.map((m, idx) => ({
                kind: m.type,
                mime: m.mimeType,
                name: m.type === 'image' ? `image-${idx + 1}` : `audio-${idx + 1}`,
                _thumbUrl: m.type === 'image' ? `data:${m.mimeType};base64,${m.data}` : undefined,
              }))
            : undefined
          const chatMsg: ChatMessage = {
            ...(item.msg as unknown as ChatMessage),
            ...(mediaFiles ? { files: mediaFiles } : {}),
          }
          return {
            msg: chatMsg,
            tools: item.tools as unknown as ChatMessage[] | undefined,
          }
        }),
      )
      out.push({ kind: 'turn', key: plan.key, elapsedMs: plan.elapsedMs, entries, artifacts, artifactCardIds })
      i = plan.endIndex
      continue
    }
    out.push({ kind: 'row', item: list[i]!, index: i })
  }
  return out
})
// 与 GuguChat 一致：运行中且末行为工具抽屉时，把思考/准备状态并入工具抽屉标题，不再另起一行。
const openToolIndex = computed(() => {
  if (!isBusy.value) return -1
  const last = rows.value.length - 1
  return last >= 0 && rows.value[last].tools ? last : -1
})

const messageContent = ref<HTMLElement | null>(null)
const { showScrollToBottom, scrollToBottom, prepareCollapse } = useMessageBottom(messagesEl, messageContent, () => props.detail?.id)
</script>

<template>
  <section
    class="glass-card mail-content ea-detail"
    @dragenter.capture="composer?.onChatDragEnter($event)"
    @dragover.capture="composer?.onChatDragOver($event)"
    @dragleave.capture="composer?.onChatDragLeave($event)"
    @drop.capture.prevent.stop="composer?.onChatDrop($event)"
    data-chat-find-scope
    data-overlay-scrollbar-owner
    :aria-label="label('外部智能体会话详情')"
  >
    <div v-if="!detail && loading" class="ea-empty-wrap"><PageLoadingState /></div>
    <div v-else-if="!detail" class="ea-empty-wrap empty-state-viewport">
      <FirstUseEmptyState
        :title="label('选择一个会话')"
        :description="label('查看执行记录、处理审批或新建任务开始对话。')"
      >
        <template #icon><Icon name="admin.robot2" size="lg" /></template>
      </FirstUseEmptyState>
    </div>

    <template v-else>
      <!-- 顶栏沿用 GuguChat 单行结构：标题 + 真实工作区（删除已在列表行 hover 提供） -->
      <GuguChatDropOverlay v-if="composer?.isChatDragging" kind="reference" />
      <header class="mail-pane-toolbar chat-header ea-detail-head">
        <ActionButton class="ea-back-btn" fit variant="secondary" @click="emit('back')">
          <Icon name="action.back" size="sm" />
          <span>{{ label('返回列表') }}</span>
        </ActionButton>
        <div class="ea-head-identity">
          <h2 v-if="creating">{{ detail.title }}</h2>
          <SessionTitleEdit
            v-else
            :key="detail.id"
            header
            :title="detail.title"
            :on-rename="renameHandler(detail.id)"
          />
          <WorkspaceSelectPopup
            class="chat-workspace-picker"
            :options="options"
            :model-value="detail.directoryId"
            :selected-label="options.find((o) => o.value === detail?.directoryId)?.label ?? detail.workspace"
            :disabled="locked && !fixedWorkspace"
            :read-only-reason="fixedWorkspace ? local('如需切换工作区，请新建会话。', 'Start a new session to switch workspaces.', '作業領域を切り替えるには、新しい会話を作成してください。') : ''"
            :busy="loadingDirs || creating || switchingWorkspace"
            :show-chevron="false"
            auto-flip
            horizontal-align="center"
            :aria-label="label('选择工作区')"
            :title="fixedWorkspace ? local('仅可在原工作区继续', 'Requires the original workspace', '元の作業領域が必要です') : local('切换工作区，保留当前会话并恢复请求确认', 'Keep this session and reset approvals to ask first', '会話を維持し、承認を確認モードに戻します')"
            @open="!fixedWorkspace && loadDirectories()"
            @update:model-value="switchWorkspace"
            @add-workspace="switchWorkspace"
            @add-error="showAppError(errorMessage($event))"
          />
        </div>
      </header>

      <div v-if="detail.titleSync === 'failed'" class="ea-unknown-banner" role="alert">
        <Icon name="status.warning" size="sm" />
        <span>{{ local('标题仅保存在咕咕，未同步到原生会话。', 'Title saved only in Gugu.', 'タイトルは Gugu にのみ保存されました。') }}</span>
        <ActionButton fit @click="emit('rename', detail.id, detail.title)">
          {{ local('重试同步', 'Retry sync', '同期を再試行') }}
        </ActionButton>
      </div>

      <div class="ea-message-viewport" data-markdown-table-overlay-host>
      <div v-if="isBusy && detail.persistentRun" class="chat-pin-float">
        <PersistentRunIndicator :started-at="detail.persistentStartedAt" />
      </div>
      <DocumentFindBar v-if="findOpen" ref="findBar" v-model="findQuery" keyboard-only open
        :placeholder="$t('viewerUi.findInChat')" :current="findCurrent" :total="findTotal" @step="stepFind" @close="closeFind" />
      <div ref="messagesEl" class="ea-messages scroll-surface">
        <div ref="messageContent" class="ea-message-content">
          <PageLoadingState v-if="loading && !detail.messages.length" :label="label('正在读取会话…')" />
          <ChatEmptyHero
            v-else-if="creating && !detail.lastError"
            :title="detail.title"
            :subtitle="local('正在准备会话…', 'Preparing session…', '会話を準備しています…')"
          >
            <template #icon><AgentDriverIcon :driver-id="detail.driverId" :size="44" /></template>
          </ChatEmptyHero>
          <p v-else-if="isUnknown && !detail.messages.length" class="ea-hint-center">
            {{ label(detail.lastError || '恢复中') }}
          </p>
          <ChatEmptyHero
            v-else-if="!detail.messages.length && !failureMessage"
            :title="local(
              `和 ${driverLabel(detail.driverId)} 开工吧`,
              `Build with ${driverLabel(detail.driverId)}`,
              `${driverLabel(detail.driverId)} と始めましょう`,
            )"
            :subtitle="local(
              '不传递咕咕历史、记忆或凭据。',
              'Gugu history, memory, and credentials are not shared.',
              '咕咕の履歴・記憶・認証情報は共有されません。',
            )"
          >
            <template #icon><AgentDriverIcon :driver-id="detail.driverId" :size="44" /></template>
          </ChatEmptyHero>

          <template v-for="seg in renderSegments" :key="seg.kind === 'turn' ? `${detail.id}:turn:${seg.key}` : `${detail.id}:${seg.item.msg.id}:${seg.item.tools ? 'tools' : 'text'}`">
            <template v-if="seg.kind === 'turn'">
              <TurnWorkSummary
                collapsible-content
                :initial-height="turnCollapse.get(seg.key)?.height"
                :elapsed-ms="seg.elapsedMs"
                :expanded="expandedTurns.has(seg.key)"
                @toggle="toggleTurn(seg.key)"
              >
                <template v-for="{ item: { msg, tools, body, quotes, files, timestamp }, index } in seg.entries.slice(turnCollapse.get(seg.key)?.skip)" :key="`${detail.id}:${msg.id}:${tools ? 'tools' : 'text'}`">
                  <template v-if="!seg.artifactCardIds.has(String(msg.id))">
                    <div v-if="msg.role === 'system'" :data-turn-source="index" class="ea-msg-system">{{ msg.text }}</div>
                    <div v-else-if="msg.role === 'context_compacted'" :data-turn-source="index" class="chat-context-compacted">{{ $t('chatUi.contextCompacted') }}</div>
                    <div v-else :data-turn-source="index" class="msg" :data-chat-message="msg.id" :data-index="index" :class="msg.role === 'assistant' ? 'ai' : msg.handoffFrom ? 'member' : 'user'">
                      <ExternalAttachments v-if="!tools && (msg.media?.length || msg.fileLabels?.length || files.length)"
                        :message="msg" :files="files" />
                      <div v-for="(quote, i) in quotes" :key="i" class="msg-quoted" :title="quote">{{ quote }}</div>
                      <GuguChatToolActivity
                        v-if="tools"
                        :tools="tools"
                        :session-id="null"
                        :expanded="expandedGroups.has(msg.id)"
                        :expanded-tools="expandedTools"
                        :awaiting-reply="false"
                        hide-viewed-images
                        hide-image-generation-status
                        @toggle="toggleToolGroup(msg.id)"
                        @detail="toggleToolDetail"
                        @open-file="openViewedImageFile"
                        @reference-click="openViewedImage"
                      />
                      <ExternalReply
                        @open-file="openFile"
                        v-else-if="msg.role === 'assistant' && msg.text"
                        :message="msg"
                        :has-following-message="index < rows.length - 1"
                        :reveal-on-arrival="false"
                      />
                      <GuguChatMessageFooter
                        v-if="!tools"
                        :timestamp="msg.unsent ? local('未发送', 'Not sent', '未送信') : timestamp"
                        :show-copy="!!msg.text.trim()"
                        :copied="copiedId === msg.id"
                        :can-quote="!!msg.text.trim() && !msg.streaming"
                        @copy="copyMsg(msg)"
                        @quote="quoteMessage(msg)"
                      />
                    </div>
                  </template>
                </template>
              </TurnWorkSummary>
              <TurnArtifacts
                v-if="seg.artifacts.length"
                :artifacts="seg.artifacts"
                @open-file="openViewedImageFile"
                @reference-click="openViewedImage"
              />
            </template>
            <template v-else v-for="{ item: { msg, tools, body, quotes, files, timestamp }, index } in [seg]" :key="`${detail.id}:${msg.id}:${tools ? 'tools' : 'text'}`">
            <div v-if="msg.role === 'system'" class="ea-msg-system" :data-turn-index="index">{{ msg.text }}</div>
            <div v-else-if="msg.role === 'context_compacted'" class="chat-context-compacted" :data-turn-index="index">{{ $t('chatUi.contextCompacted') }}</div>
            <div v-else class="msg" :data-chat-message="msg.id" :data-index="index" :data-turn-index="index" :class="msg.role === 'assistant' ? 'ai' : msg.handoffFrom ? 'member' : 'user'">
              <GuguChatAgentMessageSource v-if="msg.handoffFrom" :label="driverLabel(msg.handoffFrom.driverId)"
                :source="{
                  from_session_id: msg.handoffFrom.sessionNumber,
                  from_session_title: msg.handoffFrom.sessionTitle,
                  from_message_id: null, sent_at: null,
                }">
                <template #icon="{ size }">
                  <AgentDriverIcon :driver-id="msg.handoffFrom.driverId" :size="size" />
                </template>
              </GuguChatAgentMessageSource>
              <ExternalAttachments v-if="!tools && (msg.media?.length || msg.fileLabels?.length || files.length)"
                :message="msg" :files="files" />
              <div v-for="(quote, i) in quotes" :key="i" class="msg-quoted" :title="quote">{{ quote }}</div>
              <div v-if="msg.role === 'user' && (body || msg.references?.length)" class="msg-bubble"
                   :class="msg.handoffFrom ? 'md-body' : 'user-md'" @click="openReference($event, msg)">
                <MarkdownView
                  :text="body"
                  :html="renderChatMd(body, msg.references ?? [])"
                  chat
                  render-math
                />
              </div>
              <GuguChatToolActivity
                v-else-if="tools"
                :tools="tools"
                :session-id="null"
                :expanded="expandedGroups.has(msg.id)"
                :expanded-tools="expandedTools"
                :awaiting-reply="index === openToolIndex"
                :reply-status="index === openToolIndex && activity ? activity : undefined"
                @toggle="toggleToolGroup(msg.id)"
                @detail="toggleToolDetail"
                @open-file="openViewedImageFile"
                @reference-click="openViewedImage"
              />

              <ExternalReply
                @open-file="openFile"
                v-else-if="msg.role === 'assistant' && msg.text"
                :message="msg"
                :has-following-message="index < rows.length - 1"
                :reveal-on-arrival="arrivingReplyId === msg.id"
              />
              <GuguChatMessageFooter
                v-if="!tools"
                :timestamp="msg.unsent ? local('未发送', 'Not sent', '未送信') : timestamp"
                :show-copy="!!msg.text.trim()"
                :copied="copiedId === msg.id"
                :can-quote="!!msg.text.trim() && !msg.streaming"
                @copy="copyMsg(msg)"
                @quote="quoteMessage(msg)"
              />
            </div>
            </template>
          </template>

          <Transition :css="false" @leave="leaveStatus" @leave-cancelled="statusTransition.cancel">
            <div v-if="activity && (detail.compacting || openToolIndex < 0)" class="chat-generation-status">
              <GuguChatActivityLine :label="activity" indicator="dots" />
            </div>
          </Transition>
          <div v-if="!isUnknown && failureMessage" class="ea-run-outcome msg-run-outcome" role="status">
            <Icon name="status.warning" :size="15" tone="danger" />
            <span class="msg-run-outcome-label">{{ $t('chatUi.runFailed') }}</span>
            <button type="button" class="msg-run-retry" :disabled="reconciling" @click="emit('reconcile')">
              <Icon :name="reconciling ? 'status.loading' : 'action.refresh'" :size="13" />
              {{ local('重试', 'Retry', '再試行') }}
            </button>
            <span class="msg-run-detail">{{ label(failureMessage) }}</span>
          </div>
          <InteractionPromptCard
            v-if="detail.pendingInteraction && !detail.pendingInteraction.expired"
            :key="detail.pendingInteraction.requestId"
            :interaction="detail.pendingInteraction"
            :driver-id="detail.driverId"
            @respond="emit('respond', $event)"
          />
        </div>
      </div>
      <GuguChatScrollToBottom :visible="showScrollToBottom" @jump="scrollToBottom" />
      </div>

      <!-- 直接对齐 GuguChatComposer：通栏底栏（border-top）+ 40px 编辑区 + 28px 圆角方形发送按钮 + 11px 工具栏 -->
      <ExternalQueue v-if="detail.queue?.length && changeQueue" :key="'queue-' + detail.id"
        :detail="detail" :change="changeQueue"
        :has-draft="() => Boolean(composer?.hasComposerDraft())"
        @edit-to-composer="taken => void composer?.restoreQueuedDraft(taken)" />
      <ExternalComposer
        ref="composer"
        :key="detail.id"
        :detail="detail"
        :draft="draftText"
        :busy="isBusy"
        :saving-preference="savingPreference && canConfigure && !creating"
        :can-configure="canConfigure && !creating && !savingPreference"
        :can-send="canSend && !creating && !savingPreference"
        :send="send"
        @draft="emit('update:draftText', $event)"
        @model="(id, effort) => emit('selectModel', id, effort)"
        @toggle="emit('toggleApproval')"
        @cancel="emit('cancel')"
      />
    </template>
  </section>
</template>

<style scoped src="@/components/common/gugu-chat/messages/chat-bubbles.css"></style>
<style scoped src="@/views/Mail/mail-layout.css"></style>
<style scoped src="@/components/common/gugu-chat/sessions/workspace-picker.css"></style>
<style scoped src="@/components/common/gugu-chat/window/chatFloat.css"></style>
<style scoped>
.ea-message-viewport > .document-find-bar { z-index: calc(var(--scrollbar-overlay-z-index) + 2); }
.ea-empty-wrap {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  padding: var(--space-xl);
}
.ea-run-outcome {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs) var(--space-sm);
  max-width: min(100%, 34rem);
  margin-top: var(--space-xs);
  color: var(--text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.45;
}
.ea-run-outcome .msg-run-outcome-label {
  color: var(--color-danger, #b85b59);
  font-weight: var(--font-weight-medium);
}
.ea-run-outcome .msg-run-retry {
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
  padding: 2px 7px;
  border: 1px solid var(--danger-button-border);
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--content-secondary);
  font: inherit;
  cursor: pointer;
}
.ea-run-outcome .msg-run-retry:hover:not(:disabled) {
  background: var(--status-danger-bg);
  color: var(--color-danger);
}
.ea-run-outcome .msg-run-retry:disabled { opacity: 0.5; cursor: default; }

.ea-detail { position: relative; }
.ea-detail-head {
  height: var(--panel-toolbar-height);
  min-height: var(--panel-toolbar-height);
  box-sizing: border-box;
  padding-block: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  min-width: 0;
}

.ea-back-btn {
  display: none;
  flex: none;
}

@container (max-width: 740px) {
  .ea-back-btn {
    display: inline-flex;
  }
}

.ea-head-identity {
  flex: 1;
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  min-width: 0;
}

.ea-head-identity h2 {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  line-height: 1.45;
  padding-block: 1px;
}

.ea-head-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-xs);
}

.ea-unknown-banner {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  margin: var(--space-sm) var(--page-content-inset) 0;
  padding: var(--space-xs) var(--space-sm);
  border-radius: var(--radius-sm);
  border: 1px solid color-mix(in srgb, var(--status-warning) 42%, var(--content-divider));
  background: color-mix(in srgb, var(--status-warning) 10%, transparent);
  color: var(--status-warning);
  font-size: var(--font-size-xs);
}

.ea-message-viewport {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 0;
  min-width: 0;
}

.ea-messages {
  --chat-assistant-bubble-max-width: 90%;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  /* 普通流中的历史消息由浏览器锚定，列表只负责跟随最新消息。 */
  overflow-anchor: auto;
  padding: var(--space-md) var(--page-content-inset) var(--space-xs);
}

.ea-message-content {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  min-height: 100%;
}

.ea-hint-center {
  margin: auto;
  text-align: center;
  font-size: var(--font-size-xs);
  color: var(--content-secondary);
}

.ea-msg-system {
  align-self: center;
  padding: var(--space-xs) var(--space-md);
  border-radius: var(--radius-pill);
  background: var(--surface-soft);
  color: var(--content-secondary);
  font-size: var(--font-size-xs);
}

</style>

<style scoped>
</style>
