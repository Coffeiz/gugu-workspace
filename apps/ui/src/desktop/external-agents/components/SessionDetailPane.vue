<script setup lang="ts">
import { computed, type PropType } from 'vue'
import Icon from '@/components/common/icons/Icon.vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import FirstUseEmptyState from '@/components/common/layout/FirstUseEmptyState.vue'
import { renderChatMd, renderMdStream } from '@/components/common/gugu-chat/messages/markdown'
import InteractionPromptCard from './InteractionPromptCard.vue'
import type {
  ExternalDeliveryState,
  ExternalMessage,
  ExternalSessionDetail,
  ExternalToolCard,
} from '../types'

const props = defineProps({
  detail: {
    type: Object as PropType<ExternalSessionDetail | null>,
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
  'update:draftText': [value: string]
}>()

const stateLabels: Record<ExternalDeliveryState, string> = {
  idle: '空闲',
  recorded: '已登记',
  running: '执行中',
  waiting: '等待交互',
  stopping: '停止中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已停止',
  unknown: '状态未知',
}

const isBusy = computed(() =>
  Boolean(props.detail && ['recorded', 'running', 'waiting', 'stopping'].includes(props.detail.state)),
)

const isUnknown = computed(() => props.detail?.state === 'unknown')

const driverLabel = computed(() =>
  props.detail?.driverId === 'codex' ? 'Codex' : 'Antigravity',
)

function renderMessageHtml(text: string, streaming = false): string {
  return streaming ? renderMdStream(text) : renderChatMd(text)
}
</script>

<template>
  <section class="glass-card mail-content ea-detail" data-overlay-scrollbar-owner aria-label="外部智能体会话详情">
    <div v-if="!detail" class="ea-empty-wrap empty-state-viewport">
      <FirstUseEmptyState title="选择一个会话" description="查看执行记录、处理审批或新建任务开始对话。">
        <template #icon><Icon name="admin.robot2" size="lg" /></template>
      </FirstUseEmptyState>
    </div>

    <template v-else>
      <header class="mail-pane-toolbar ea-detail-head">
        <ActionButton class="ea-back-btn" fit variant="secondary" @click="emit('back')">
          <Icon name="action.back" size="sm" />
          <span>返回列表</span>
        </ActionButton>
        <div class="ea-head-identity">
          <div class="ea-head-title-row">
            <h2>{{ detail.title }}</h2>
            <span class="ea-head-state" :class="`is-${detail.state}`">{{ stateLabels[detail.state] }}</span>
          </div>
          <span class="ea-head-sub">{{ driverLabel }} · {{ detail.workspace }} · {{ detail.nativeSessionId }}</span>
        </div>
        <div class="ea-head-actions">
          <ActionButton
            v-if="isUnknown"
            fit
            variant="primary"
            :disabled="reconciling"
            @click="emit('reconcile')"
          >
            <Icon :name="reconciling ? 'status.loading' : 'action.refresh'" size="sm" />
            <span>{{ reconciling ? '核对中…' : '核对结果' }}</span>
          </ActionButton>
          <ActionButton fit variant="secondary" :disabled="isBusy" @click="emit('unlink')">
            解除关联
          </ActionButton>
        </div>
      </header>

      <div v-if="detail.lastError" class="ea-unknown-banner" role="alert">
        <Icon name="status.warning" size="sm" />
        <span>{{ detail.lastError }}</span>
      </div>

      <div class="ea-messages scroll-surface">
        <p v-if="loading" class="ea-hint-center">正在读取会话…</p>
        <p v-else-if="!detail.messages.length && !streaming" class="ea-hint-center">
          会话已就绪，默认不传递咕咕历史、记忆或凭据。
        </p>

        <template v-for="msg in detail.messages" :key="msg.id">
          <!-- 用户消息：复用 GuguChat .msg-user 右对齐气泡节奏 -->
          <div v-if="msg.role === 'user'" class="ea-msg-row is-user">
            <div v-if="msg.handoffFrom" class="msg-quoted">
              转交自：{{ msg.handoffFrom.sessionTitle }}
            </div>
            <div class="ea-bubble-user">{{ msg.text }}</div>
          </div>

          <!-- 系统核对提示 -->
          <div v-else-if="msg.role === 'system'" class="ea-msg-system">
            {{ msg.text }}
          </div>

          <!-- 外部智能体消息：复用 GuguChat 标题行 + 工具胶囊 + 安全 Markdown -->
          <article v-else class="ea-msg-row is-assistant">
            <div class="ea-speaker-row">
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

            <div v-if="msg.tools?.length" class="ea-tool-group">
              <div v-for="tool in msg.tools" :key="tool.toolId" class="tool-event-head ea-tool-capsule">
                <span class="tool-event-state" :class="tool.status === 'completed' ? 'is-success' : tool.status === 'failed' ? 'is-error' : 'is-running'" aria-hidden="true" />
                <span class="tool-event-label" :title="tool.title">{{ tool.title }}</span>
                <span v-if="tool.summary" class="tool-event-duration">{{ tool.summary }}</span>
              </div>
            </div>

            <div class="ea-md-body" v-html="renderMessageHtml(msg.text)" />
          </article>
        </template>

        <article v-if="streaming" class="ea-msg-row is-assistant">
          <div class="ea-speaker-row">
            <span class="ea-speaker-name">{{ driverLabel }}</span>
            <span class="ea-streaming-pill">生成中…</span>
          </div>
          <div v-if="streaming.tools.length" class="ea-tool-group">
            <div v-for="tool in streaming.tools" :key="tool.toolId" class="tool-event-head ea-tool-capsule">
              <span class="tool-event-state" :class="tool.status === 'completed' ? 'is-success' : tool.status === 'failed' ? 'is-error' : 'is-running'" aria-hidden="true" />
              <span class="tool-event-label" :title="tool.title">{{ tool.title }}</span>
              <span v-if="tool.summary" class="tool-event-duration">{{ tool.summary }}</span>
            </div>
          </div>
          <div class="ea-md-body" v-html="renderMessageHtml(streaming.text, true)" />
        </article>

        <InteractionPromptCard
          v-if="detail.pendingInteraction && !detail.pendingInteraction.expired"
          :interaction="detail.pendingInteraction"
          :driver-id="detail.driverId"
          @respond="emit('respond', $event)"
        />
      </div>

      <!-- 复用 GuguChat 底部胶囊输入条，并预留右下角安全距避免被咕咕悬浮球遮挡 -->
      <footer class="ea-composer-area">
        <div class="ea-composer-shell" :class="{ disabled: isBusy || isUnknown }">
          <textarea
            :value="draftText"
            class="ea-composer-input"
            aria-label="发送消息给外部智能体"
            :disabled="isBusy || isUnknown"
            :placeholder="isUnknown
              ? '当前状态未知，请先点击右上角「核对结果」'
              : isBusy
                ? '正在执行中，可点击右侧停止…'
                : '发送指令给外部智能体（默认不携带咕咕历史与凭据）'"
            rows="1"
            @input="emit('update:draftText', ($event.target as HTMLTextAreaElement).value)"
            @keydown.meta.enter.prevent="emit('send')"
            @keydown.ctrl.enter.prevent="emit('send')"
          />
          <div class="ea-composer-end">
            <button
              v-if="isBusy"
              type="button"
              class="ea-send-btn is-stop"
              title="停止"
              aria-label="停止"
              @click="emit('cancel')"
            >
              <Icon name="action.stop-fill" size="sm" />
            </button>
            <button
              v-else
              type="button"
              class="ea-send-btn"
              title="发送"
              aria-label="发送"
              :disabled="!canSend"
              @click="emit('send')"
            >
              <Icon name="action.send" size="sm" />
            </button>
          </div>
        </div>
      </footer>
    </template>
  </section>
</template>

<style scoped src="@/views/Mail/mail-layout.css"></style>
<style scoped>
.ea-empty-wrap {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  padding: var(--space-xl);
}

.ea-detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  padding: var(--space-sm) var(--page-content-inset);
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
  display: grid;
  gap: 2px;
  min-width: 0;
}

.ea-head-title-row {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
  min-width: 0;
}

.ea-head-title-row h2 {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-title);
  line-height: 1.3;
}

.ea-head-state {
  flex: none;
  padding: 1px 7px;
  border-radius: var(--radius-pill);
  font-size: 11px;
  font-weight: 600;
  background: var(--surface-soft);
  color: var(--content-secondary);
}

.ea-head-state.is-running,
.ea-head-state.is-recorded,
.ea-head-state.is-stopping {
  background: color-mix(in srgb, var(--primary) 16%, transparent);
  color: var(--primary);
}

.ea-head-state.is-waiting,
.ea-head-state.is-unknown {
  background: color-mix(in srgb, var(--status-warning) 18%, transparent);
  color: var(--status-warning);
}

.ea-head-state.is-completed {
  background: color-mix(in srgb, var(--status-success) 15%, transparent);
  color: var(--status-success);
}

.ea-head-sub {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-size-xs);
  color: var(--content-secondary);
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

.ea-msg-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.ea-msg-row.is-user {
  align-items: flex-end;
}

.msg-quoted {
  max-width: 78%;
  padding: 4px 10px;
  border-radius: var(--radius-xs);
  background: var(--surface-soft);
  color: var(--content-secondary);
  font-size: var(--font-size-xs);
}

.ea-bubble-user {
  max-width: 78%;
  padding: 9px 14px;
  border-radius: 16px 16px 4px 16px;
  background: var(--gugu-chat-user-bubble-bg, color-mix(in srgb, var(--primary) 18%, var(--surface-card-solid)));
  color: var(--content-primary);
  font-size: var(--font-size-sm);
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.ea-msg-system {
  align-self: center;
  padding: 4px 12px;
  border-radius: var(--radius-pill);
  background: var(--surface-soft);
  color: var(--content-secondary);
  font-size: var(--font-size-xs);
}

.ea-speaker-row {
  display: flex;
  align-items: center;
  gap: var(--space-xs);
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

.ea-tool-group {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tool-event-head.ea-tool-capsule {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  max-inline-size: 100%;
  min-block-size: var(--gugu-chat-tool-capsule-min-height, 28px);
  padding: 3px 10px;
  border: 1px solid var(--content-divider);
  border-radius: var(--radius-pill);
  background: var(--surface-soft);
  font-size: var(--font-size-xs);
  line-height: var(--line-height-ui);
}

.tool-event-state {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--content-tertiary);
}

.tool-event-state.is-running { background: var(--action-primary); }
.tool-event-state.is-success { background: var(--status-success); }
.tool-event-state.is-error { background: var(--status-danger); }

.tool-event-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--content-primary);
}

.tool-event-duration {
  flex: none;
  color: var(--content-tertiary, var(--content-secondary));
  white-space: nowrap;
}

.ea-md-body {
  color: var(--content-primary);
  font-size: var(--font-size-sm);
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.ea-md-body :deep(p) {
  margin: 0 0 8px;
}

.ea-md-body :deep(p:last-child) {
  margin-bottom: 0;
}

.ea-md-body :deep(ul),
.ea-md-body :deep(ol) {
  margin: 4px 0 8px;
  padding-inline-start: 20px;
}

.ea-md-body :deep(code) {
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--surface-soft);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.92em;
}

.ea-composer-area {
  flex: none;
  /* 右侧额外留白，避开桌面端右下角 GuguChat 悬浮球 */
  padding: var(--space-sm) 76px var(--space-sm) var(--page-content-inset);
  border-top: 1px solid var(--content-divider);
}

.ea-composer-shell {
  display: flex;
  align-items: flex-end;
  gap: var(--space-xs);
  padding: 6px 8px 6px 14px;
  border: 1px solid var(--content-divider);
  border-radius: 18px;
  background: var(--control-bg);
  transition: border-color 0.15s ease;
}

.ea-composer-shell:focus-within {
  border-color: var(--input-border-focus, var(--primary));
}

.ea-composer-shell.disabled {
  opacity: 0.72;
}

.ea-composer-input {
  flex: 1;
  min-width: 0;
  min-height: 32px;
  max-height: 120px;
  padding: 5px 0;
  border: 0;
  background: transparent;
  color: var(--content-primary);
  font: inherit;
  font-size: var(--font-size-sm);
  line-height: 1.5;
  resize: none;
  outline: none;
}

.ea-composer-end {
  flex: none;
  display: flex;
  align-items: center;
}

.ea-send-btn {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 50%;
  background: var(--action-primary, var(--primary));
  color: var(--content-on-accent, #fff);
  cursor: pointer;
  transition: opacity 0.15s ease, transform 0.12s ease;
}

.ea-send-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.ea-send-btn.is-stop {
  background: var(--surface-soft);
  color: var(--content-primary);
  border: 1px solid var(--content-divider);
}

@media (max-width: 740px) {
  .ea-composer-area {
    padding-right: var(--page-content-inset);
  }
}
</style>
