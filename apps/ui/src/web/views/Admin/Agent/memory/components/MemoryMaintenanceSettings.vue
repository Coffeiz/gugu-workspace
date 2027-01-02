<template>
  <section class="config-card settings-controls">
    <div class="card-head"><div class="card-icon"><Icon name="admin.time" size="sm" /></div><div class="card-title-block"><h3>{{ t('memorySettingsUi.title') }}</h3><p>{{ t('memorySettingsUi.description') }}</p></div></div>
    <div class="behavior-grid">
      <div class="behavior-item"><div class="behavior-label"><span>{{ t('memorySettingsUi.system') }}</span><span class="behavior-desc">{{ t('memorySettingsUi.systemHint') }}</span></div><ToggleSwitch v-model="agentDraft.memory_enabled" :aria-label="t('memorySettingsUi.toggleSystem')" /></div>
      <div class="behavior-item"><div class="behavior-label"><span>{{ t('memorySettingsUi.reflectionTiming') }}</span><span class="behavior-desc">{{ t('memorySettingsUi.reflectionHint') }}</span></div></div>
    </div>
    <div class="card-actions"><span class="save-hint" :class="{ error: !!behaviorError }">{{ behaviorSaved ? t('adminAgentMemory.saved') : behaviorError }}</span><ActionButton fit variant="secondary" @click="resetBehavior">{{ t('adminAgentMemory.undo') }}</ActionButton><ActionButton fit :disabled="behaviorSaving" @click="saveBehavior">{{ behaviorSaving ? t('adminAgentMemory.saving') : t('adminAgentMemory.save') }}</ActionButton></div>
  </section>
</template>
<script setup lang="ts">
import ActionButton from '@/components/common/controls/ActionButton.vue'
import { onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/common/icons/Icon.vue'
import ToggleSwitch from '@/components/common/controls/ToggleSwitch.vue'
import { useAgentRuntimeConfig } from '../../runtime-config/useAgentRuntimeConfig'
const { configStore, agentDraft, behaviorSaving, behaviorSaved, behaviorError, resetBehavior, saveBehavior } = useAgentRuntimeConfig()
const { t } = useI18n()
onMounted(async () => { await configStore.fetchConfig(); Object.assign(agentDraft, configStore.cfg.agent) })
</script>
<style scoped>
.config-card{background:var(--panel-glass-bg);border:1px solid var(--panel-glass-border);border-radius:var(--card-radius);padding:22px var(--space-xl);color:var(--content-primary);box-shadow:var(--elevation-card);backdrop-filter:var(--panel-glass-blur);-webkit-backdrop-filter:var(--panel-glass-blur)}.card-head{display:flex;align-items:center;gap:var(--space-md);margin-bottom:calc(var(--space-lg) + var(--space-xs))}.card-icon{width:38px;height:38px;border-radius:11px;background:var(--selection-bg);color:var(--action-primary);display:flex;align-items:center;justify-content:center}.card-title-block{flex:1}.card-title-block h3{font-size:var(--font-size-md);font-weight:var(--font-weight-semibold)}.card-title-block p{margin-top:3px;color:var(--content-tertiary);font-size:var(--font-size-sm);line-height:1.5}.behavior-grid{display:flex;flex-direction:column;gap:var(--space-xs)}.behavior-item{display:flex;align-items:center;justify-content:space-between;gap:var(--space-lg);padding:14px 0;border-bottom:1px solid var(--panel-divider)}.behavior-item:last-child{border-bottom:0}.behavior-label{display:flex;flex-direction:column;gap:var(--space-xs)}.behavior-label>span:first-child{font-size:var(--font-size-ui);font-weight:var(--font-weight-medium)}.behavior-desc{color:var(--content-tertiary);font-size:var(--font-size-sm);line-height:1.5}.card-actions{display:flex;justify-content:flex-end;align-items:center;gap:var(--space-xs);margin-top:var(--space-xs);padding-top:var(--space-lg);border-top:1px solid var(--panel-divider)}.save-hint{flex:1;color:var(--status-success);font-size:var(--font-size-sm)}.save-hint.error{color:var(--status-danger)}
@media(max-width:720px){.behavior-item{align-items:flex-start;flex-direction:column}}
</style>
