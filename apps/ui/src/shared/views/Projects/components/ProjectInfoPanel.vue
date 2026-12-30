<template>
  <div class="project-info-panel" :class="{ 'info-expanded': infoExpanded, 'info-compact': compact }">
    <div class="info-block">
      <div class="section">
        <label class="section-label">{{ t('projects.client') }}</label>
        <ProjectContactSelect v-model="client" :contact-id="contactId" @selected="(id, name) => emit('selected', id, name)" />
      </div>

      <hr class="col-divider" />

      <div class="section">
        <label class="section-label">{{ t('projects.period') }}</label>
        <DateSpanPicker v-model:startDate="startDate" v-model:endDate="deadline" :placeholder="t('projects.periodPlaceholder')" />
      </div>

      <hr class="col-divider" />

      <div class="section">
        <label class="section-label">{{ t('projects.color') }}</label>
        <div class="color-grid">
          <button
            v-for="{ key, value: preset } in PROJECT_COLOR_OPTIONS"
            :key="key"
            :title="t(`mindUi.colors.${key}`)"
            :aria-label="t(`mindUi.colors.${key}`)"
            :aria-pressed="color === preset"
            type="button"
            class="color-chip"
            :class="{ active: color === preset }"
            :style="{ backgroundColor: extractProjectAccent(preset) }"
            @click="$emit('set-color', preset)"
          >
            <Icon name="status.success" v-if="color === preset" :size="11" style="color:white" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import ProjectContactSelect from './ProjectContactSelect.vue'
import { computed } from 'vue'
import DateSpanPicker from '@/components/common/controls/DateSpanPicker.vue'
import { extractProjectAccent, PROJECT_COLOR_OPTIONS } from '@/utils/projectColors'
import Icon from '@/components/common/icons/Icon.vue'
import { useI18n } from 'vue-i18n'
const { t } = useI18n()
const props = defineProps({
  contactId: Number,
  client: { type: String, required: true },
  startDate: { type: String, required: true },
  deadline: { type: String, required: true },
  color: { type: String, required: true },
  compact: Boolean,
  infoExpanded: { type: Boolean, default: false },
})

const emit = defineEmits(['selected', 'update:client', 'update:startDate', 'update:deadline', 'set-color'])
const client = computedModel('client')
const startDate = computedModel('startDate')
const deadline = computedModel('deadline')

function computedModel(key: 'client' | 'startDate' | 'deadline') {
  return computed({
    get: () => props[key],
    set: value => emit(`update:${key}`, value),
  })
}
</script>

<style scoped>
.project-info-panel { flex-shrink: 0; }
.info-block { display: flex; flex-direction: column; }
.info-expanded .info-block { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0; align-items: stretch; }
.info-expanded .info-block > .col-divider { display: none; }
.info-expanded .info-block > .section { padding: var(--space-md) var(--space-lg); position: relative; min-height: 56px; }
.info-expanded .info-block > .section:nth-of-type(3) { grid-column: 1 / -1; }
.info-expanded .info-block > .section:nth-of-type(1), .info-expanded .info-block > .section:nth-of-type(2) { border-bottom: 1px solid rgba(0,0,0,0.07); }
.info-expanded .info-block > .section:nth-of-type(1)::after { content: ''; position: absolute; right: 0; top: 50%; transform: translateY(-50%); width: 1px; height: 28px; background: rgba(0,0,0,0.07); }
.info-compact { container-type: inline-size; }
@container (min-width: 320px) {
  .info-compact .info-block { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--space-md); }
  .info-compact .info-block > .col-divider:first-of-type { display: none; }
  .info-compact .info-block > .col-divider:last-of-type,
  .info-compact .info-block > .section:last-child { grid-column: 1 / -1; }
}
.section { display: flex; flex-direction: column; gap: var(--space-xs); padding: var(--space-sm) 0; }
.section-label { font-size: var(--font-size-xs); font-weight: var(--font-weight-semibold); color: var(--content-heading); text-transform: uppercase; letter-spacing: 0.07em; display: flex; align-items: center; gap: var(--space-sm); flex-shrink: 0; }
.col-divider { border: none; height: 1px; background: linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.07) 20%, rgba(0,0,0,0.07) 80%, transparent 100%); margin: 0; }
.color-grid { display: flex; gap: var(--space-sm); flex-wrap: wrap; justify-content: center; }
.color-chip { width: 22px; height: 22px; border-radius: 6px; border: 2px solid rgba(255,255,255,0.5); cursor: pointer; display: flex; align-items: center; justify-content: center; transition: border-color 0.15s; padding: 0; outline: none; }
.color-chip:hover { border-color: rgba(255,255,255,0.9); }
.color-chip.active { border-color: #fff; box-shadow: 0 0 0 2px rgba(0,0,0,0.18); }
</style>
