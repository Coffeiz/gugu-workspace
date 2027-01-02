<script setup lang="ts">
import { decodeFileReferenceId } from '@gugu/core/file-reference'
import { isExternalRunActive, nativeProviders } from '@gugu/external-agents/contracts'
import { label, local } from '../utils/locale'
import { computed, provide, ref, watch, type PropType } from 'vue'
import { useRouter } from 'vue-router'
import Icon from '@/components/common/icons/Icon.vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import AgentDriverIcon from './AgentDriverIcon.vue'
import ChatMessageList from '@/components/common/chat/messages/ChatMessageList.vue'
import { useChatMessageCopy } from '@/components/common/chat/messages/useChatMessageActions'
import { chatAgentBrandKey, chatCommandCatalogKey } from '@/components/common/chat/messages/chatPresentationAccess'
import { useChatObjectNavigation } from '@/components/common/chat/messages/useChatObjectNavigation'
import { useChatActions } from '@/components/common/chat/messages/useChatActions'
import ExternalQueue from './ExternalQueue.vue'
import type { QueueChange } from '../types'
import PersistentRunIndicator from '@/components/common/chat/common/PersistentRunIndicator.vue'
import ExternalComposer from './ExternalComposer.vue'
import SessionTitleEdit from '@/components/common/chat/sessions/SessionTitleEdit.vue'
import WorkspaceSelectPopup from '@/components/common/controls/WorkspaceSelectPopup.vue'
import { useExternalWorkspaces } from '../composables/useExternalWorkspaces'
import { i18n } from '@/i18n'
import { useChatFileTargets } from '@/components/common/chat/messages/useChatFileTargets'
import { useMindRefActions } from '@/composables/mind/useMindRefActions'
import { useOpenContainingFolder } from '@/composables/files/useOpenContainingFolder'
import { usePathFileAccess } from '@/services/pathFileAccess'
import { localFileLink, type LocalFileLink } from '../utils/localFileLinks'
import { errorMessage, showAppError, showAppNotice } from '@/composables/core/useAppToast'
import type { MediaContent } from '../types'
import PageLoadingState from '@/components/common/feedback/PageLoadingState.vue'
import FirstUseEmptyState from '@/components/common/layout/FirstUseEmptyState.vue'
import { createExternalClient } from '../client'
import { useDesktopReference } from '../../shell/droppedReference'
import { type ChatFile, type ChatMessage, type ChatReference } from '@/components/common/chat/chatTypes'
import { decodeMindFileReference } from '@/composables/mind/fileReference'
import { openPreviewLightbox, closePreviewLightbox } from '@/composables/shared/usePreviewLightbox'
import ChatDropOverlay from '@/components/common/chat/window/ChatDropOverlay.vue'
import { externalChatMessages, externalViewedImagePaths } from '../utils/externalChatRows'
import InteractionPromptCard from './InteractionPromptCard.vue'
import { desktopAgentBrand } from '../agentBrand'
import { driverLabel } from '../utils/labels'
import type { ExternalAgentConnection, ExternalMessage, ExternalSessionDetail, ExternalSessionSummary } from '../types'

provide(chatAgentBrandKey, desktopAgentBrand)
// 外部智能体斜杠命令由 ACP 会话提供，避免回落到 Web 端的 /api/v1/agent/commands。
provide(chatCommandCatalogKey, async () => [])

const router = useRouter()
const { openChatObject } = useChatObjectNavigation({}, router, showAppNotice)
const { onChatActionClick } = useChatActions({
  router, onBindPlatform: () => {}, onOpenObject: openChatObject,
  onOpenSkill: skill => { void router.push({ path: '/skills', query: { skill } }) },
})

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
  summary: {
    type: Object as PropType<ExternalSessionSummary | null>,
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
  respond: Function as PropType<(payload: { optionId?: string; answer?: string; followUp?: string }) => Promise<boolean>>,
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
  toggleApproval: [mode?: import('@gugu/external-agents/contracts').ApprovalMode]
  cancel: []
  selectModel: [id: string, effort?: string]
  reconcile: []
  'update:draftText': [value: string]
}>()

// 未注入响应回调时保持卡片可渲染但不提交，供预览与测试挂载使用。
const noRespond = async () => false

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
const messageListRef = ref<InstanceType<typeof ChatMessageList> | null>(null)
const { copiedId, copyMsg } = useChatMessageCopy<number>()

function quoteMessage(msg: ExternalMessage) {
  if (!props.detail) return
  const author = msg.handoffFrom?.driverId ?? (msg.role === 'user' ? 'self' : props.detail.driverId)
  composer.value?.insertMessageQuote(msg.text, author)
}

function handleCopy(msg: ChatMessage) {
  const source = projected.value.sourceById.get(msg.id)
  void copyMsg({ id: msg.id, text: source?.text ?? msg.text })
}

function handleQuote(msg: ChatMessage) {
  const source = projected.value.sourceById.get(msg.id)
  if (source) quoteMessage(source)
}

function handleActionClick(event: MouseEvent) {
  const anchor = event.target instanceof Element && event.target.closest('a[href]')
  if (!anchor) return void onChatActionClick(event)
  const link = localFileLink(anchor.getAttribute('href')!)
  if (!link) return void onChatActionClick(event)
  event.preventDefault()
  event.stopPropagation()
  void openFile(link)
}

const navigateReference = useDesktopReference()
const viewedImageRefIds = computed(() => new Set(currentViewedImageRefs.value.values()))
const composerDetail = computed<ExternalSessionDetail | null>(() => {
  if (props.detail) return props.detail
  if (props.loading && props.summary) {
    return {
      ...props.summary,
      approval: 'confirm',
      messages: [],
      pendingInteraction: null,
    }
  }
  return null
})
function handleReferenceClick(reference: ChatReference, msg?: ChatMessage) {
  if (reference.type === 'file' && typeof reference.id === 'string' && viewedImageRefIds.value.has(reference.id) && openViewedImage(reference)) return
  const session = props.detail?.id
  if (!session) return
  const source = msg ? projected.value.sourceById.get(msg.id) : undefined
  const messageId = source?.id ?? props.detail?.messages.find(
    item => item.role === 'user' && item.references?.some(ref => ref.id === reference.id),
  )?.id
  if (messageId) {
    void navigateReference(reference, async () => {
      const id = await createExternalClient().historyReference(session, messageId, String(reference.id))
      return session === props.detail?.id ? id : null
    })
    return
  }
  void navigateReference(reference)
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

const statusKind = computed(() => {
  const d = props.detail
  if (!d) return ''
  if (d.compacting) return 'compaction'
  return activity.value ? 'dots' : ''
})

watch(() => props.detail?.id, () => { void loadDirectories() }, { immediate: true })

const isBusy = computed(() =>
  Boolean(props.detail && isExternalRunActive(props.detail.state)),
)

// ACP 可能在同一次刷新中送达正文和终态。仅为当前会话执行期间新增的末条回复/工具播放动效。
// 从内存快照静默回填最新历史时（wasFromCache），不把已结束的回复或工具误判为实时到达。
const arrivingReplyId = ref<string>()
const liveToolIds = ref(new Set<string>())
function collectToolKeys(messages: readonly ExternalMessage[]) {
  const keys = new Set<string>()
  for (const msg of messages) {
    for (const [tIdx, tool] of (msg.tools ?? []).entries()) {
      keys.add(`${msg.id}:tool:${tool.toolId ?? tIdx}`)
    }
  }
  return keys
}
watch([() => props.detail, isBusy, () => props.detailFromCache], ([detail], [previous, wasBusy, wasFromCache]) => {
  arrivingReplyId.value = undefined
  if (!detail || !previous || previous.id !== detail.id) {
    if (liveToolIds.value.size) liveToolIds.value = new Set()
    return
  }
  if (!wasBusy || wasFromCache) return
  const previousTools = collectToolKeys(previous.messages)
  let nextLiveTools: Set<string> | undefined
  for (const key of collectToolKeys(detail.messages)) {
    if (!previousTools.has(key) && !liveToolIds.value.has(key)) {
      nextLiveTools ??= new Set(liveToolIds.value)
      nextLiveTools.add(key)
    }
  }
  if (nextLiveTools) liveToolIds.value = nextLiveTools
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
function openViewedImage(reference: ChatReference): boolean {
  if (reference.type !== 'file' || typeof reference.id !== 'string') return false
  const decoded = decodeMindFileReference(reference.id)
  const url = decoded ? files.contentUrl(decoded) : files.systemReferenceUrl?.(reference.id, false)
  if (!url) return false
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
  return true
}
function openViewedImageFile(file: ChatFile & { reference?: string }) {
  if (file.reference) {
    openViewedImage({ type: 'file', id: file.reference, label: file.name || '' })
    return
  }
  if (file._thumbUrl) {
    openPreviewLightbox({
      items: [{ key: file.name || 'image', kind: 'image', label: file.name || local('图片预览', 'Image preview', '画像プレビュー'), url: file._thumbUrl }],
      ariaLabel: local('图片预览', 'Image preview', '画像プレビュー'),
      closeLabel: label('关闭'),
    })
  }
}

const projected = computed(() =>
  externalChatMessages(props.detail?.messages ?? [], currentViewedImageRefs.value, currentViewedImageThumbs.value, arrivingReplyId.value, liveToolIds.value),
)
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
    <template v-if="!detail && loading">
      <header class="mail-pane-toolbar chat-header ea-detail-head">
        <ActionButton class="ea-back-btn" fit variant="secondary" @click="emit('back')">
          <Icon name="action.back" size="sm" />
          <span>{{ label('返回列表') }}</span>
        </ActionButton>
        <div class="ea-head-identity">
          <h2>{{ summary?.title || label('加载中…') }}</h2>
          <WorkspaceSelectPopup
            v-if="summary?.workspace"
            class="chat-workspace-picker"
            :options="[]"
            :model-value="null"
            :selected-label="summary.workspace.split(/[\\/]+/).filter(Boolean).pop() || summary.workspace"
            disabled
            :show-chevron="false"
            auto-flip
            horizontal-align="center"
            :aria-label="label('选择工作区')"
          />
        </div>
      </header>
      <div class="ea-message-viewport">
        <PageLoadingState :label="label('正在读取会话…')" />
      </div>
    </template>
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
      <ChatDropOverlay v-if="composer?.isChatDragging" kind="reference" />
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

      <div class="ea-message-viewport">
        <div v-if="isBusy && detail.persistentRun" class="chat-pin-float">
          <PersistentRunIndicator :started-at="detail.persistentStartedAt" />
        </div>
        <ChatMessageList
          :key="detail.id"
          ref="messageListRef"
          class="ea-message-list"
          :messages="projected.messages"
          :session-id="null"
          :scope-key="detail.id"
          :is-group-session="false"
          interaction-answer-mode="inline"
          :copied-id="copiedId"
          :voice-playing-id="null"
          :voice-bars="[]"
          :expanded="false"
          :resizing="false"
          :streaming="isBusy"
          :status-kind="statusKind"
          :status-typed="activity"
          :session-settling="false"
          :hide-empty-hero="Boolean(failureMessage || detail.pendingInteraction)"
          @copy="handleCopy"
          @quote="handleQuote"
          @open-file="openViewedImageFile"
          @action-click="handleActionClick"
          @reference-click="handleReferenceClick"
        >
          <template #empty>
            <PageLoadingState v-if="loading && !detail.messages.length" :label="label('正在读取会话…')" />
            <div v-else-if="creating && !detail.lastError" class="ea-empty-overlay">
              <div class="ea-empty-center">
                <AgentDriverIcon :driver-id="detail.driverId" :size="44" />
                <p class="ea-empty-title">{{ detail.title }}</p>
                <p class="ea-empty-subtitle">{{ local('正在准备会话…', 'Preparing session…', '会話を準備しています…') }}</p>
              </div>
            </div>
            <p v-else-if="isUnknown && !detail.messages.length" class="ea-hint-center">
              {{ label(detail.lastError || '恢复中') }}
            </p>
            <div v-else-if="!detail.messages.length && !failureMessage && !detail.pendingInteraction" class="ea-empty-overlay">
              <div class="ea-empty-center">
                <AgentDriverIcon :driver-id="detail.driverId" :size="44" />
                <p class="ea-empty-title">{{ local(
                  `和 ${driverLabel(detail.driverId)} 开工吧`,
                  `Build with ${driverLabel(detail.driverId)}`,
                  `${driverLabel(detail.driverId)} と始めましょう`,
                ) }}</p>
                <p class="ea-empty-subtitle">{{ local(
                  '不传递咕咕历史、记忆或凭据。',
                  'Gugu history, memory, and credentials are not shared.',
                  '咕咕の履歴・記憶・認証情報は共有されません。',
                ) }}</p>
              </div>
            </div>
          </template>
          <template #after-messages>
            <div v-if="!isUnknown && !isBusy && failureMessage" class="ea-run-outcome msg-run-outcome" role="status">
              <Icon name="status.warning" :size="15" tone="danger" />
              <span class="msg-run-outcome-label">{{ $t('chatUi.runFailed') }}</span>
              <button type="button" class="msg-run-retry" :disabled="reconciling" @click="emit('reconcile')">
                <Icon :name="reconciling ? 'status.loading' : 'action.refresh'" :size="13" />
                {{ local('重试', 'Retry', '再試行') }}
              </button>
              <span class="msg-run-detail">{{ label(failureMessage) }}</span>
            </div>
            <div v-if="detail.answerDelivery === 'unknown'" class="ea-run-outcome msg-run-outcome" role="status">
              <Icon name="status.warning" :size="15" tone="muted" />
              <span>{{ local('答复送达未确认，请核对原会话，勿重复发送。', 'Answer delivery unconfirmed. Check the thread before taking further action.', '回答の到達を確認できません。再送せず元の会話を確認してください。') }}</span>
            </div>
            <div v-if="detail.pendingInteraction && !detail.pendingInteraction.expired" class="ea-interaction-slot">
              <InteractionPromptCard
                :key="detail.pendingInteraction.requestId"
                :interaction="detail.pendingInteraction"
                :driver-id="detail.driverId"
                :respond="respond ?? noRespond"
              />
            </div>
          </template>
        </ChatMessageList>
      </div>

      <!-- 直接对齐 ChatComposer：通栏底栏（border-top）+ 40px 编辑区 + 28px 圆角方形发送按钮 + 11px 工具栏 -->
      <ExternalQueue v-if="detail.queue?.length && changeQueue" :key="'queue-' + detail.id"
        :detail="detail" :change="changeQueue"
        :has-draft="() => Boolean(composer?.hasComposerDraft())"
        @edit-to-composer="taken => void composer?.restoreQueuedDraft(taken)" />
    </template>
    <ExternalComposer
      v-if="composerDetail"
      ref="composer"
      :key="composerDetail.id"
      :detail="composerDetail"
      :messages="projected.inputHistory"
      :draft="draftText"
      :busy="Boolean(detail) && isBusy"
      :saving-preference="Boolean(detail) && savingPreference && canConfigure && !creating"
      :can-configure="Boolean(detail) && canConfigure && !creating && !savingPreference"
      :can-send="Boolean(detail) && canSend && !creating && !savingPreference"
      :send="send"
      @draft="emit('update:draftText', $event)"
      @model="(id, effort) => emit('selectModel', id, effort)"
      @toggle="emit('toggleApproval', $event)"
      @cancel="emit('cancel')"
    />
  </section>
</template>

<style scoped src="@/components/common/chat/messages/chat-bubbles.css"></style>
<style scoped src="@/views/Mail/mail-layout.css"></style>
<style scoped src="@/components/common/chat/sessions/workspace-picker.css"></style>
<style scoped src="@/components/common/chat/window/chatFloat.css"></style>
<style scoped>
.ea-empty-wrap {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  padding: var(--space-xl);
}
.ea-empty-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}
.ea-empty-center {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-sm);
  text-align: center;
  padding: var(--space-xl);
}
.ea-empty-title {
  margin: 0;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  color: var(--content-primary);
}
.ea-empty-subtitle {
  margin: 0;
  font-size: var(--font-size-xs);
  color: var(--content-secondary);
}
.ea-run-outcome {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs) var(--space-sm);
  max-width: min(100%, 34rem);
  margin: var(--space-xs) var(--chat-message-inset) 0;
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
  font-weight: var(--font-weight-medium);
  line-height: 1.2;
  padding: 2px 6px;
  border: 1px solid transparent;
  border-radius: 6px;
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
  --chat-assistant-bubble-max-width: 90%;
  --chat-message-inset: var(--page-content-inset);
}

.ea-message-list {
  flex: 1;
  min-height: 0;
  min-width: 0;
}

/* 卡片落在消息滚动区末尾，补齐与真实消息行一致的内边距，宽度上限才能对齐原生消息列。 */
.ea-interaction-slot {
  padding: 0 var(--chat-message-inset, var(--space-md)) var(--space-xs);
}

.ea-hint-center {
  margin: auto;
  text-align: center;
  font-size: var(--font-size-xs);
  color: var(--content-secondary);
}
</style>
