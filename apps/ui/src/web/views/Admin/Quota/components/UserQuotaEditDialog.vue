<template>
  <Teleport to="body">
    <div
      v-if="user"
      class="modal-mask"
      @mousedown.self="maskMousedownSelf = true"
      @mouseup.self="maskMousedownSelf && emit('cancel'); maskMousedownSelf = false"
    >
      <div class="modal-box">
        <p class="modal-title">{{ t('adminQuota.editQuota') }}</p>
        <p class="modal-subtitle">{{ user.display_name || user.username }}</p>

        <div class="quota-fields quota-fields--single" style="margin-top:18px">
          <div class="quota-field">
            <label class="qf-label">{{ t('adminQuota.searchDaily') }}
              <span class="qf-hint">{{ t('adminQuota.dayReset') }}</span>
            </label>
            <div class="qf-input-row">
              <input v-model.number="form.searchDaily" class="qf-input" type="number" min="0" :placeholder="t('adminQuota.followGlobal')" />
              <span class="qf-unit">{{ t('adminQuota.timesUnit') }}</span>
            </div>
            <div class="qf-presets">
              <button class="preset-chip" @click="form.searchDaily = null">{{ t('adminQuota.followGlobal') }}</button>
              <button class="preset-chip" @click="form.searchDaily = 10">{{ t('adminQuota.times', { count: 10 }) }}</button>
              <button class="preset-chip" @click="form.searchDaily = 30">{{ t('adminQuota.times', { count: 30 }) }}</button>
              <button class="preset-chip" @click="form.searchDaily = 100">{{ t('adminQuota.times', { count: 100 }) }}</button>
            </div>
          </div>
        </div>

        <div class="modal-actions">
          <button class="btn-cancel" @click="emit('cancel')">{{ t('adminQuota.cancel') }}</button>
          <button class="btn-confirm" :disabled="saving" @click="save">
            {{ saving ? t('adminQuota.saving') : t('adminQuota.confirm') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

type QuotaPayload = {
  search_limit_daily: number | null
}

const props = defineProps<{
  user: Record<string, any> | null
  saving: boolean
}>()
const emit = defineEmits<{
  cancel: []
  save: [payload: QuotaPayload]
}>()
const { t } = useI18n()
const maskMousedownSelf = ref(false)
const form = reactive<{ searchDaily: number | null }>({ searchDaily: null })

watch(() => props.user, (user) => {
  form.searchDaily = user?.search_limit_daily ?? null
}, { immediate: true })

function save() {
  emit('save', {
    search_limit_daily: form.searchDaily != null ? Number(form.searchDaily) : null,
  })
}
</script>

<style scoped>
.modal-mask {
  position: fixed; inset: 0; background: rgba(0,0,0,0.55); backdrop-filter: blur(4px);
  display: flex; align-items: center; justify-content: center; z-index: 9100;
}
.modal-box {
  background: rgba(18,20,36,0.96); border: 1px solid rgba(255,255,255,0.12);
  border-radius: 16px; padding: 28px 28px var(--space-xl); width: 420px;
  box-shadow: 0 8px 40px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.06);
}
.modal-title { font-size: var(--font-size-lg); font-weight: var(--font-weight-semibold); color: var(--content-heading); margin-bottom: 6px; }
.modal-subtitle { font-size: var(--font-size-ui); color: var(--content-secondary); }
.quota-fields { display: grid; }
.quota-fields--single { grid-template-columns: 1fr; gap: var(--space-lg); }
.quota-field { display: flex; flex-direction: column; gap: var(--space-sm); }
.qf-label {
  display: flex; align-items: center; gap: var(--space-sm); font-size: var(--font-size-sm); font-weight: var(--font-weight-medium);
  color: var(--content-secondary); letter-spacing: 0.04em;
}
.qf-input-row { display: flex; align-items: center; gap: var(--space-sm); }
.qf-input { flex: 1; height: var(--control-height-md); padding: 0 var(--space-md); border-radius: 9px; font-size: var(--font-size-ui); outline: none; }
.qf-unit { font-size: var(--font-size-sm); color: var(--content-tertiary); white-space: nowrap; }
.qf-presets { display: flex; gap: var(--space-sm); flex-wrap: wrap; }
.preset-chip {
  padding: 3px 10px; border-radius: 7px; font-size: var(--font-size-xs); cursor: pointer;
  border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.04);
  color: var(--content-secondary); transition: all 0.12s;
}
.preset-chip:hover { background: rgba(255,255,255,0.09); color: var(--content-primary); }
.modal-actions { display: flex; justify-content: flex-end; gap: var(--space-sm); margin-top: 22px; }
.btn-cancel, .btn-confirm {
  padding: 7px 18px; border-radius: 9px; font-size: var(--font-size-ui); cursor: pointer;
}
.btn-cancel { border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.06); color: var(--content-body); }
.btn-confirm { border: none; background: var(--action-primary-bg); color: var(--content-on-accent); font-weight: var(--font-weight-medium); box-shadow: none; }
.btn-confirm:disabled { opacity: 0.5; cursor: default; }
</style>
