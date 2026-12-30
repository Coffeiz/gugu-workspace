<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseModal from '@/components/common/overlays/BaseModal.vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'

const props = defineProps({ show: Boolean, busy: Boolean, error: String })
const emit = defineEmits<{ close: []; submit: [] }>()
const name = defineModel('name', { default: '' })
const { t } = useI18n()
const createInput = ref<HTMLInputElement | null>(null)
watch(() => props.show, async show => {
  if (show) {
    await nextTick()
    createInput.value?.focus()
  }
})
function submit() {
  if (!props.busy && name.value.trim()) emit('submit')
}
</script>

<template>
  <BaseModal
    :show="show"
    width="var(--confirm-dialog-width)"
    background="var(--modal-card-bg)"
    teleport-to="body"
    @close="$emit('close')"
  >
    <form class="workspace-modal" @submit.prevent="submit">
      <div class="workspace-modal-heading">
        <h2>{{ t('workspaceUi.createWorkspace') }}</h2>
        <p>{{ t('workspaceUi.createWorkspaceHint') }}</p>
      </div>
      <input ref="createInput" v-model="name" class="form-input" :placeholder="t('workspaceUi.workspaceNamePlaceholder')" maxlength="200" autofocus />
      <p v-if="error" class="workspace-form-error">{{ error }}</p>
      <div class="workspace-modal-actions app-card-actions">
        <ActionButton variant="secondary" fit type="button" @click="$emit('close')">{{ t('common.actions.cancel') }}</ActionButton>
        <ActionButton fit type="submit" :disabled="busy || !name.trim()">{{ busy ? t('common.status.saving') : t('common.actions.confirm') }}</ActionButton>
      </div>
    </form>
  </BaseModal>
</template>

<style scoped>
.workspace-modal {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  --card-actions-inset: var(--confirm-dialog-padding); padding: var(--confirm-dialog-padding) var(--card-actions-inset) 0;
  color: var(--text-primary);
}
.workspace-modal-heading {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
}
.workspace-modal h2 {
  margin: 0;
  font: var(--font-weight-semibold) var(--font-size-lg)/var(--line-height-ui) var(--font-sans);
}
.workspace-modal-heading p {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: 1.5;
}
.workspace-form-error {
  margin: 0;
  color: var(--danger-button-fg);
}
.workspace-modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-sm);
}
</style>
