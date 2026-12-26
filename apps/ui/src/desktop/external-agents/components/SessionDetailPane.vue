<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch, type PropType } from 'vue'
import Icon from '@/components/common/icons/Icon.vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import SelectPopup from '@/components/common/controls/SelectPopup.vue'
import FirstUseEmptyState from '@/components/common/layout/FirstUseEmptyState.vue'
import MarkdownView from '@/components/common/content/MarkdownView.vue'
import GuguChatToolActivity from '@/components/common/gugu-chat/messages/tools/GuguChatToolActivity.vue'
import { renderChatMd, renderMdStream } from '@/components/common/gugu-chat/messages/markdown'
import type { ChatMessage } from '@/components/common/gugu-chat/chatTypes'
import AgentDriverIcon from './AgentDriverIcon.vue'
import InteractionPromptCard from './InteractionPromptCard.vue'
import { DRIVER_LABELS } from '../utils/labels'
import type {
  ExternalAgentConnection,
  ExternalAttachment,
  ExternalMessage,
  ExternalSessionDetail,
  ExternalToolCard,
} from '../types'

const props = defineProps({
  detail: {
    type: Object as PropType<ExternalSessionDetail | null>,
    default: null,
  },
  connection: {
    type: Object as PropType<ExternalAgentConnection | null>,
    default: null,
  },
  loading: {
    type: Boolean,
    default: false,
  },
  streaming: {
    type: Object as PropType<{ messageId: string; text: string; tools: ExternalToolCard[] } | null>,
    default: null,
  },
  draftText: {
    type: String,
    required: true,
  },
  attachments: {
    type: Array as PropType<readonly ExternalAttachment[]>,
    default: () => [],
  },
  canSend: {
    type: Boolean,
    default: false,
  },
  reconciling: {
    type: Boolean,
    default: false,
  },
  canHandoff: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits<{
  back: []
  send: []
  cancel: []
  reconcile: []
  unlink: []
  handoff: [message: ExternalMessage]
  respond: [payload: { optionId?: string; answer?: string }]
  addFiles: [files: File[]]
  addVoice: [durationSecs: number]
  removeAttachment: [id: string]
  selectModel: [modelId: string]
  'update:draftText': [value: string]
}>()

const fileInputRef = ref<HTMLInputElement | null>(null)
const messagesEl = ref<HTMLElement | null>(null)
const expandedGroups = ref<Set<string>>(new Set())
const expandedTools = ref<Set<string>>(new Set())
const recording = ref(false)
const recordSecs = ref(0)
let recordTimer: ReturnType<typeof setInterval> | null = null

watch(() => props.detail?.id, () => {
  void nextTick(() => {
    if (messagesEl.value) messagesEl.value.scrollTop = 0
  })
})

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
  Boolean(props.detail && ['recorded', 'running', 'waiting', 'stopping'].includes(props.detail.state)),
)

const isUnknown = computed(() => props.detail?.state === 'unknown')

const driverLabel = computed(() =>
  props.detail ? DRIVER_LABELS[props.detail.driverId] : '',
)

const capabilities = computed(() => props.connection?.capabilities)
const supportsAttachment = computed(() => Boolean(capabilities.value?.image || capabilities.value?.embeddedContext))
const supportsAudio = computed(() => Boolean(capabilities.value?.audio))
const supportsModelSelect = computed(() => Boolean(capabilities.value?.modelSelect && props.connection?.models?.length))

const modelOptions = computed(() =>
  (props.connection?.models ?? []).map(item => ({ value: item.id, label: item.label })),
)

const selectedModelLabel = computed(() => {
  const id = props.detail?.selectedModelId ?? props.connection?.defaultModelId
  const match = props.connection?.models?.find(item => item.id === id)
  return match?.label ?? '默认模型'
})

function toChatToolMessages(tools: readonly ExternalToolCard[]): ChatMessage[] {
  return tools.map((tool, index) => ({
    id: index + 1 + Array.from(tool.toolId).reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 100000, 0),
    role: 'tool',
    text: tool.summary ?? '',
    html: '',
    time: '',
    toolName: tool.title,
    toolStatus: tool.status === 'completed' ? 'success' : tool.status === 'failed' ? 'error' : 'running',
    toolResult: tool.summary ?? undefined,
  }))
}

function triggerFilePick() {
  fileInputRef.value?.click()
}

function onFilesPicked(event: Event) {
  const input = event.target as HTMLInputElement
  const files = input.files ? Array.from(input.files) : []
  if (files.length) emit('addFiles', files)
  input.value = ''
}

function startRecording() {
  if (isBusy.value || isUnknown.value || recording.value) return
  recording.value = true
  recordSecs.value = 0
  recordTimer = setInterval(() => {
    recordSecs.value += 1
  }, 1000)
}

function stopTimer() {
  if (recordTimer) {
    clearInterval(recordTimer)
    recordTimer = null
  }
}

function cancelRecording() {
  stopTimer()
  recording.value = false
  recordSecs.value = 0
}

function confirmRecording() {
  const secs = Math.max(1, recordSecs.value)
  stopTimer()
  recording.value = false
  recordSecs.value = 0
  emit('addVoice', secs)
}

onUnmounted(stopTimer)
</script>

<template>
  <section class="glass-card mail-content ea-detail" data-overlay-scrollbar-owner aria-label="外部智能体会话详情">
    <div v-if="!detail" class="ea-empty-wrap empty-state-viewport">
      <FirstUseEmptyState title="选择一个会话" description="查看执行记录、处理审批或新建任务开始对话。">
        <template #icon><Icon name="admin.robot2" size="lg" /></template>
      </FirstUseEmptyState>
    </div>

    <template v-else>
      <!-- 顶栏沿用 GuguChat 单行结构：标题 + 真实工作区（删除/解除关联已在列表行 hover 提供） -->
      <header class="mail-pane-toolbar chat-header ea-detail-head">
        <ActionButton class="ea-back-btn" fit variant="secondary" @click="emit('back')">
          <Icon name="action.back" size="sm" />
          <span>返回列表</span>
        </ActionButton>
        <div class="ea-head-identity">
          <h2>{{ detail.title }}</h2>
          <span v-if="detail.workspace" class="ea-head-workspace" :title="detail.workspace">
            <Icon name="file.folder" :size="12" />
            <span>{{ detail.workspace }}</span>
          </span>
        </div>
        <div v-if="isUnknown" class="ea-head-actions">
          <ActionButton
            fit
            variant="primary"
            :disabled="reconciling"
            @click="emit('reconcile')"
          >
            <Icon :name="reconciling ? 'status.loading' : 'action.refresh'" size="sm" />
            <span>{{ reconciling ? '核对中…' : '核对结果' }}</span>
          </ActionButton>
        </div>
      </header>

      <div v-if="detail.lastError" class="ea-unknown-banner" role="alert">
        <Icon name="status.warning" size="sm" />
        <span>{{ detail.lastError }}</span>
      </div>

      <div ref="messagesEl" class="ea-messages scroll-surface">
        <p v-if="loading && !detail.messages.length" class="ea-hint-center">正在读取会话…</p>
        <p v-else-if="!detail.messages.length && !streaming" class="ea-hint-center">
          会话已就绪，默认不传递咕咕历史、记忆或凭据。
        </p>

        <template v-for="msg in detail.messages" :key="msg.id">
          <!-- 用户消息：复用 GuguChat .msg.user .msg-bubble -->
          <div v-if="msg.role === 'user'" class="msg user">
            <div v-if="msg.handoffFrom" class="msg-quoted">
              转交自：{{ msg.handoffFrom.sessionTitle }}
            </div>
            <div v-if="msg.attachments?.length" class="ea-msg-atts">
              <span v-for="att in msg.attachments" :key="att.id" class="ea-msg-att-chip">
                <Icon :name="att.kind === 'audio' ? 'communication.microphone' : 'file.document'" :size="12" />
                <span>{{ att.name }}</span>
              </span>
            </div>
            <div class="msg-bubble user-md">{{ msg.text }}</div>
          </div>

          <!-- 系统核对提示 -->
          <div v-else-if="msg.role === 'system'" class="ea-msg-system">
            {{ msg.text }}
          </div>

          <!-- 外部智能体消息：复用 GuguChat .msg.ai .msg-bubble + 工具胶囊 + 安全 Markdown -->
          <article v-else class="msg ai">
            <div class="msg-speaker ea-speaker-row">
              <AgentDriverIcon :driver-id="detail.driverId" :size="13" class="ea-speaker-icon" />
              <span class="ea-speaker-name">{{ driverLabel }}</span>
              <button
                v-if="canHandoff"
                type="button"
                class="card-link-btn ea-handoff-btn"
                @click="emit('handoff', msg)"
              >
                交给另一智能体
              </button>
            </div>

            <GuguChatToolActivity
              v-if="msg.tools?.length"
              :tools="toChatToolMessages(msg.tools)"
              :session-id="null"
              :expanded="expandedGroups.has(msg.id)"
              :expanded-tools="expandedTools"
              :awaiting-reply="false"
              @toggle="toggleToolGroup(msg.id)"
              @detail="toggleToolDetail"
            />

            <div class="msg-bubble md-body">
              <MarkdownView :text="msg.text" :html="renderChatMd(msg.text)" chat render-math />
            </div>
          </article>
        </template>

        <article v-if="streaming" class="msg ai">
          <div class="msg-speaker ea-speaker-row">
            <AgentDriverIcon :driver-id="detail.driverId" :size="13" class="ea-speaker-icon" />
            <span class="ea-speaker-name">{{ driverLabel }}</span>
            <span class="ea-streaming-pill">生成中…</span>
          </div>
          <GuguChatToolActivity
            v-if="streaming.tools.length"
            :tools="toChatToolMessages(streaming.tools)"
            :session-id="null"
            :expanded="expandedGroups.has(streaming.messageId)"
            :expanded-tools="expandedTools"
            :awaiting-reply="true"
            @toggle="toggleToolGroup(streaming.messageId)"
            @detail="toggleToolDetail"
          />
          <div class="msg-bubble md-body">
            <MarkdownView :text="streaming.text" :html="renderMdStream(streaming.text)" chat render-math />
          </div>
        </article>

        <InteractionPromptCard
          v-if="detail.pendingInteraction && !detail.pendingInteraction.expired"
          :interaction="detail.pendingInteraction"
          :driver-id="detail.driverId"
          @respond="emit('respond', $event)"
        />
      </div>

      <!-- 直接对齐 GuguChatComposer：通栏底栏（border-top）+ 40px 编辑区 + 28px 圆角方形发送按钮 + 11px 工具栏 -->
      <footer class="chat-input-row ea-composer-bar" :class="{ disabled: isBusy || isUnknown }">
        <input ref="fileInputRef" type="file" multiple hidden @change="onFilesPicked" />
        <div v-if="attachments.length" class="chat-att-row">
          <div v-for="att in attachments" :key="att.id" class="chat-att-chip">
            <span class="chat-att-open">
              <span v-if="att.previewUrl" class="chat-att-thumb">
                <img :src="att.previewUrl" alt="" draggable="false" />
              </span>
              <Icon v-else :name="att.kind === 'audio' ? 'communication.microphone' : 'file.document'" :size="14" />
              <span class="chat-att-name">{{ att.name }}</span>
            </span>
            <button
              type="button"
              class="chat-att-x"
              title="移除附件"
              aria-label="移除附件"
              @click="emit('removeAttachment', att.id)"
            >
              <Icon name="action.close" :size="12" />
            </button>
          </div>
        </div>

        <div v-if="!recording" class="chat-input-editor">
          <textarea
            :value="draftText"
            class="ea-composer-input"
            aria-label="发送消息给外部智能体"
            :disabled="isBusy || isUnknown"
            :placeholder="isUnknown
              ? '当前状态未知，请先点击右上角「核对结果」'
              : isBusy
                ? '正在执行中，可点击停止…'
                : '随便问…（支持附件、语音与当前智能体模型切换）'"
            rows="1"
            @input="emit('update:draftText', ($event.target as HTMLTextAreaElement).value)"
            @keydown.meta.enter.prevent="emit('send')"
            @keydown.ctrl.enter.prevent="emit('send')"
          />
        </div>

        <div v-else class="rec-bar">
          <span class="rec-indicator">
            <span class="rec-dot" aria-hidden="true" />
            <span class="rec-time">{{ String(Math.floor(recordSecs / 60)).padStart(2, '0') }}:{{ String(recordSecs % 60).padStart(2, '0') }}</span>
          </span>
          <span class="rec-mock-hint">正在模拟录音（完成后作为音频块附带）</span>
          <div class="rec-actions">
            <button type="button" class="rec-cancel" title="取消录音" aria-label="取消录音" @click="cancelRecording">
              <Icon name="action.close" :size="14" />
            </button>
            <button type="button" class="send-btn" title="添加语音" aria-label="添加语音" @click="confirmRecording">
              <Icon name="status.success" :size="14" />
            </button>
          </div>
        </div>

        <div v-if="!recording" class="chat-composer-tools">
          <div class="chat-composer-tools__group">
            <button
              v-if="supportsAttachment"
              type="button"
              class="att-btn ea-tool-btn"
              :disabled="isBusy || isUnknown"
              title="添加图片或文件"
              aria-label="添加图片或文件"
              @click="triggerFilePick"
            >
              <Icon name="action.add" :size="16" />
            </button>
          </div>

          <div class="chat-composer-tools__group chat-composer-tools__end">
            <SelectPopup
              v-if="supportsModelSelect"
              class="chat-model-picker"
              :model-value="detail.selectedModelId ?? connection?.defaultModelId ?? ''"
              :options="modelOptions"
              :selected-label="selectedModelLabel"
              :disabled="isBusy || isUnknown"
              preferred-placement="top"
              aria-label="选择当前智能体模型"
              @update:model-value="emit('selectModel', $event)"
            >
              <template #trigger="{ label }">
                <AgentDriverIcon :driver-id="detail.driverId" :size="12" />
                <span class="chat-composer-label" :title="label">{{ label }}</span>
              </template>
            </SelectPopup>

            <button
              v-if="supportsAudio && !isBusy"
              type="button"
              class="att-btn ea-tool-btn"
              :disabled="isUnknown"
              title="语音输入"
              aria-label="语音输入"
              @click="startRecording"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="1.5" width="4" height="8" rx="2"/><path d="M3.5 7a4.5 4.5 0 0 0 9 0M8 11.5V14M5.5 14h5"/></svg>
            </button>

            <button
              v-if="isBusy"
              type="button"
              class="send-btn"
              title="停止"
              aria-label="停止"
              @click="emit('cancel')"
            >
              <Icon name="action.stop-fill" :size="14" />
            </button>
            <button
              v-else
              type="button"
              class="send-btn"
              title="发送"
              aria-label="发送"
              :disabled="!canSend"
              @click="emit('send')"
            >
              <Icon name="action.next" :size="14" />
            </button>
          </div>
        </div>
      </footer>
    </template>
  </section>
</template>

<style scoped src="@/views/Mail/mail-layout.css"></style>
<style scoped src="@/components/common/gugu-chat/composer/composer-shell.css"></style>
<style scoped>
.ea-empty-wrap {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  padding: var(--space-xl);
}

.ea-detail-head {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  height: var(--gugu-chat-header-height, 44px);
  min-height: var(--gugu-chat-header-height, 44px);
  padding: 0 13px;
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
  font-weight: 600;
  line-height: 1.45;
  padding-block: 1px;
}

.ea-head-workspace {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 240px;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  background: var(--surface-soft);
  color: var(--content-secondary);
  font-size: var(--font-size-xs);
  line-height: 1.45;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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

.ea-messages {
  --chat-assistant-bubble-max-width: 90%;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  min-height: 0;
  overflow-y: auto;
  padding: var(--space-md) var(--page-content-inset);
}

.ea-hint-center {
  margin: auto;
  text-align: center;
  font-size: var(--font-size-xs);
  color: var(--content-secondary);
}

.msg {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.msg.user {
  align-items: flex-end;
}

.msg.ai {
  align-items: flex-start;
}

.msg-quoted {
  max-width: 78%;
  padding: 4px 10px;
  border-radius: var(--radius-xs);
  background: var(--surface-soft);
  color: var(--content-secondary);
  font-size: var(--font-size-xs);
}

.ea-msg-atts {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px;
  max-width: 82%;
}

.ea-msg-att-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--content-divider);
  background: var(--surface-soft);
  font-size: 11px;
  color: var(--content-secondary);
}

.msg-bubble {
  padding: 9px 13px;
  border-radius: 13px;
  font-size: var(--gugu-body-size, var(--font-size-sm));
  line-height: var(--gugu-body-line, 1.6);
  max-width: 88%;
  word-break: break-word;
  overflow-wrap: break-word;
}

.msg.user .msg-bubble {
  background: var(--gugu-chat-user-bg);
  color: var(--gugu-chat-user-fg);
  border-bottom-right-radius: 4px;
  box-shadow: var(--gugu-chat-user-shadow);
  white-space: pre-wrap;
}

.msg.ai .msg-bubble {
  box-sizing: border-box;
  inline-size: fit-content;
  max-inline-size: var(--chat-assistant-bubble-max-width, 88%);
  background: var(--gugu-chat-assistant-bg);
  border: 1px solid var(--gugu-chat-assistant-border);
  border-bottom-left-radius: 4px;
  box-shadow: var(--elevation-card), inset 0 1px 0 var(--gugu-chat-assistant-highlight);
  color: var(--content-primary);
}

.msg-speaker {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  width: 100%;
  max-width: var(--chat-assistant-bubble-max-width, 88%);
}

.ea-msg-system {
  align-self: center;
  padding: 4px 12px;
  border-radius: var(--radius-pill);
  background: var(--surface-soft);
  color: var(--content-secondary);
  font-size: var(--font-size-xs);
}

.ea-speaker-icon {
  color: var(--content-secondary);
}

.ea-speaker-name {
  font-size: var(--font-size-xs);
  font-weight: 650;
  color: var(--content-secondary);
}

.ea-streaming-pill {
  padding: 1px 6px;
  border-radius: var(--radius-pill);
  background: var(--action-soft);
  color: var(--primary);
  font-size: 11px;
}

.ea-handoff-btn {
  margin-inline-start: auto;
  font-size: 11px;
}



/* 外部智能体输入栏外观直接复用 composer-shell.css，仅保留全局发送按钮主题色兜底。 */
.chat-input-row.ea-composer-bar {
  border-top-color: var(--content-divider);
  background: var(--gugu-chat-composer-bg, transparent);
  box-shadow: none;
}

.send-btn {
  background: var(--gugu-chat-send-bg, var(--action-primary));
  color: var(--content-on-accent, #fff);
}

.chat-att-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.chat-att-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 200px;
  padding: 3px 6px 3px 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--content-divider);
  background: var(--surface-soft);
  font-size: var(--font-size-xs);
}

.chat-att-open {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  color: var(--content-primary);
}

.chat-att-thumb {
  width: 18px;
  height: 18px;
  border-radius: 4px;
  overflow: hidden;
  flex: none;
}

.chat-att-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.chat-att-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-att-x {
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--content-secondary);
  cursor: pointer;
}

.chat-att-x:hover {
  background: var(--status-danger-bg);
  color: var(--status-danger);
}



.rec-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  min-height: 36px;
}

.rec-indicator {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--font-size-xs);
  color: var(--status-danger);
  font-variant-numeric: tabular-nums;
}

.rec-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--status-danger);
}

.rec-mock-hint {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-xs);
  color: var(--content-secondary);
}

.rec-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.rec-cancel {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 1px solid var(--content-divider);
  border-radius: 8px;
  background: transparent;
  color: var(--content-secondary);
  cursor: pointer;
}

@media (max-width: 740px) {
  .chat-input-row.ea-composer-bar {
    padding-right: 13px;
  }
}
</style>
