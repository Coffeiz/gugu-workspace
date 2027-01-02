<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import Icon from '@/components/common/icons/Icon.vue'

defineProps<{
  description: string
  disabled?: boolean
}>()

const emit = defineEmits<{ delete: [] }>()
const { t } = useI18n()
</script>

<template>
  <section class="pm-section" aria-labelledby="pm-delete-account-title">
    <div class="pm-delete-account">
      <div class="pm-delete-account-copy">
        <span class="pm-delete-account-icon"><Icon name="user.remove" size="md" /></span>
        <div class="pm-field-desc">
          <h3 id="pm-delete-account-title">{{ t('sharedUi.deleteAccount') }}</h3>
          <p id="pm-delete-account-description">{{ description }}</p>
        </div>
      </div>
      <ActionButton
        size="sm"
        fit
        variant="danger"
        aria-describedby="pm-delete-account-description"
        :disabled="disabled"
        @click="emit('delete')"
      >
        {{ t('sharedUi.deleteAccount') }}
      </ActionButton>
    </div>
  </section>
</template>

<style scoped>
.pm-delete-account,
.pm-delete-account-copy {
  display: flex;
  align-items: center;
  gap: var(--space-md);
}
.pm-delete-account {
  flex-wrap: wrap;
  justify-content: flex-end;
  padding: var(--space-md);
  border: 1px solid var(--danger-button-border);
  border-radius: var(--card-radius);
  background: var(--danger-button-bg);
}
.pm-delete-account-copy {
  flex: 1 1 20rem;
  min-width: 0;
  align-items: flex-start;
}
.pm-delete-account-icon {
  display: grid;
  flex: none;
  place-items: center;
  inline-size: 32px;
  block-size: 32px;
  border-radius: var(--radius-xs);
  background: var(--status-danger-bg);
  color: var(--status-danger);
}
.pm-delete-account h3,
.pm-delete-account p { margin: 0; }
.pm-delete-account h3 {
  color: var(--content-primary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  line-height: var(--line-height-ui);
}
.pm-delete-account p {
  color: var(--content-secondary);
  font-size: var(--font-size-xs);
  line-height: var(--line-height-body);
}
</style>
