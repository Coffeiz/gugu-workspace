<script setup lang="ts">
import { computed, ref } from 'vue'
import GuguChatQueue from '@/components/common/gugu-chat/queue/GuguChatQueue.vue'
import type { QueuedMessage } from '@/components/common/gugu-chat/queue/useChatQueue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import type { PendingQueueChange } from '@gugu/core/agent-sessions'
import type { ExternalSessionDetail, QueueChange } from '../types'
import { local } from '../utils/locale'

const props = defineProps<{
  detail: ExternalSessionDetail
  change: (id: string, change: QueueChange) => Promise<boolean>
}>()
const editing = ref<{ key: number; version: number; text: string }>()
const saving = ref(false)
const entries = computed<QueuedMessage[]>(() => (props.detail.queue ?? []).map(item => ({
  queueId: props.detail.id, queue_id: props.detail.id, sessionId: props.detail.sessionNumber ?? null,
  key: item.key, viewGeneration: item.version, attachments: [], references: [],
  text: item.text + (item.attachments ? ' · ' + local(item.attachments + ' 个附件', item.attachments + ' attachments', '添付 ' + item.attachments + ' 件') : ''),
})))
async function change(change: QueueChange) {
  if (saving.value) return false
  saving.value = true
  try { return await props.change(props.detail.id, change) }
  finally { saving.value = false }
}
function move(id: string, action: PendingQueueChange) {
  if (id !== props.detail.id || action.kind !== 'move') return Promise.resolve(false)
  return change({ kind: 'move', key: action.key, target: action.target, expectedOrder: [...action.expectedOrder] })
}
async function act(key: number, kind: 'remove' | 'steer' | 'edit') {
  const row = props.detail.queue?.find(item => item.key === key)
  if (!row || saving.value) return
  const version = row.version
  if (kind === 'edit') {
    if (await change({ kind: 'hold', key, version })) editing.value = { key, version, text: row.text }
  }
  else if (kind === 'remove') void change({ kind, key, version })
  else if (props.detail.steerDelivery) void change({ kind, key, version, delivery: props.detail.steerDelivery })
}
async function cancel() {
  const item = editing.value
  if (item && await change({ kind: 'release', key: item.key, version: item.version })) editing.value = undefined
}
async function save() {
  if (editing.value && await change({ kind: 'edit', ...editing.value })) editing.value = undefined
}
</script>

<template>
  <GuguChatQueue :pending-queue="entries" :messages="[]" :session-id="detail.sessionNumber ?? null"
    :streaming="!!detail.steerDelivery && !detail.queuePaused" expanded :editing="saving || !!editing" editable
    :on-change-queued="move" :on-open-file="() => {}"
    @edit-queued="item => act(item.key, 'edit')" @remove-queued="(_, key) => act(key, 'remove')"
    @steer-queued="(_, key) => act(key, 'steer')" />
  <div v-if="editing" class="queue-actions">
    <textarea v-model="editing.text" :aria-label="local('编辑排队消息', 'Edit queued message', '待機メッセージを編集')" maxlength="64000" />
    <ActionButton fit :disabled="saving" @click="cancel">{{ local('取消', 'Cancel', 'キャンセル') }}</ActionButton>
    <ActionButton fit variant="primary" :disabled="saving" @click="save">{{ local('保存', 'Save', '保存') }}</ActionButton>
  </div>
  <div v-else-if="detail.queuePaused" class="queue-actions">
    <ActionButton fit :disabled="saving || detail.state === 'unknown' || detail.state === 'stopping'" @click="change({ kind: 'resume' })">
      {{ local('继续发送队列', 'Resume queue', '送信を再開') }}
    </ActionButton>
  </div>
</template>

<style scoped>
.queue-actions { display: flex; align-items: center; justify-content: flex-end; gap: var(--space-sm); padding: var(--space-sm) var(--space-md); }
.queue-actions textarea { flex: 1; min-width: 0; resize: vertical; }
</style>
