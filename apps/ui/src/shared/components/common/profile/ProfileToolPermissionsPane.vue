<template>
  <div>
    <div class="pm-section">
      <div class="pm-section-label">{{ t('profileToolUi.toolDefinition') }}</div>
      <div class="pm-field-row">
        <div class="pm-field-desc"><span class="pm-field-name">{{ t('profileToolUi.schemaMode') }}</span><span class="pm-field-hint">{{ t('profileToolUi.schemaHint') }}</span></div>
        <div class="pm-style-group">
          <button class="pm-style-chip" :class="{ active: prefsStore.toolInjectionMode === 'description' }" @click="prefsStore.saveToolInjectionMode('description')">{{ t('profileToolUi.descriptionMode') }}</button>
          <button class="pm-style-chip" :class="{ active: prefsStore.toolInjectionMode === 'full' }" @click="prefsStore.saveToolInjectionMode('full')">{{ t('profileToolUi.fullMode') }}</button>
        </div>
      </div>
    </div>
    <div v-if="!desktop" class="pm-sep"></div>
    <div v-if="!desktop" class="pm-section smtp-section">
      <div class="pm-section-label">{{ t('profileToolUi.smtpTitle') }}</div>
      <p class="pm-field-hint">{{ t('profileToolUi.smtpHint') }}</p>
      <div class="smtp-grid">
        <input v-model="smtp.host" class="form-input" :placeholder="t('profileToolUi.smtpHost')" autocomplete="off" />
        <input v-model.number="smtp.port" class="form-input" type="number" min="1" max="65535" :placeholder="t('profileToolUi.smtpPort')" />
        <input v-model="smtp.user" class="form-input" :placeholder="t('profileToolUi.smtpUser')" autocomplete="username" />
        <input v-model="smtp.password" class="form-input" type="password" :placeholder="smtp.configured ? t('profileToolUi.smtpPasswordKeep') : t('profileToolUi.smtpPassword')" autocomplete="new-password" />
        <input v-model="smtp.fromAddr" class="form-input" :placeholder="t('profileToolUi.smtpFrom')" autocomplete="off" />
        <input v-model="smtp.toAddr" class="form-input" :placeholder="t('profileToolUi.smtpTo')" autocomplete="email" />
      </div>
      <div class="smtp-actions">
        <Checkbox v-model="smtp.enabled" class="smtp-enabled">{{ t('profileToolUi.smtpEnabled') }}</Checkbox>
        <Checkbox v-model="smtp.useSsl" class="smtp-ssl">{{ t('profileToolUi.smtpSsl') }}</Checkbox>
        <ActionButton fit size="sm" variant="secondary" :disabled="smtp.testing || !smtp.host" @click="testSmtp">{{ smtp.testing ? t('profileToolUi.testing') : t('profileToolUi.smtpTest') }}</ActionButton>
        <ActionButton fit size="sm" variant="primary" type="button" class="pm-save-btn" :disabled="smtp.saving || !smtp.host" @click="saveSmtp">{{ smtp.saving ? t('sharedUi.saving') : t('sharedUi.save') }}</ActionButton>
      </div>
      <div v-if="smtpMessage" class="pm-msg" :class="smtpMessageType">{{ smtpMessage }}</div>
    </div>
    <div class="pm-sep"></div>
    <div class="pm-section capability-section">
      <div class="pm-section-label">{{ t('profileToolUi.capabilityCredentials') }}</div>
      <p class="pm-field-hint">{{ t(localOnly ? 'profileToolUi.localSearchHint' : desktop ? 'profileToolUi.desktopCapabilityHint' : 'profileToolUi.capabilityHint') }}</p>
      <div class="capability-fields">
        <template v-for="item in capabilityItems" :key="item.capability">
          <div class="capability-heading">
            <span class="pm-field-name">{{ t(item.labelKey) }}</span>
            <span v-if="item.capability === 'deep_research'" class="pm-field-hint">{{ t('profileToolUi.deepResearchHint') }}</span>
            <span v-else-if="item.provider === 'deepseek'" class="pm-field-hint">{{ t('profileToolUi.imageSearchHint') }}</span>
            <span v-else-if="item.provider === 'qianfan'" class="pm-field-hint">{{ t('profileToolUi.qianfanHint') }}</span>
          </div>
          <div class="capability-editor">
            <AdminSelect v-model="item.provider" :options="providersFor(item.capability)" :disabled="item.saving" :aria-label="t(item.labelKey)"
              :placeholder="t('profileToolUi.selectProvider')" @update:model-value="item.value = ''" />
            <input v-model="item.value" class="form-input" type="password" autocomplete="new-password"
              :aria-label="t(item.labelKey) + ' API Key'" :disabled="item.saving || !item.provider || item.provider === serverDefault"
              :placeholder="item.provider === item.savedProvider ? t('profileToolUi.keepKeyPlaceholder') : 'API Key'" />
            <ActionButton fit variant="secondary" :disabled="item.saving || !item.provider || item.provider === serverDefault || (!item.value.trim() && (!item.id || item.savedProvider !== item.provider)) || testingCapability !== null"
              :title="item.provider === serverDefault ? t('profileToolUi.defaultCannotTest') : t('profileToolUi.testCurrent')" @click="testCapability(item)">
              {{ testingCapability === item.capability ? t('profileToolUi.testing') : t('common.actions.test') }}
            </ActionButton>
            <ActionButton fit :disabled="item.saving || !item.provider || (item.provider !== serverDefault && item.provider !== item.savedProvider && !item.value.trim()) || (item.provider === serverDefault && !item.id)" @click="saveCapability(item)">
              {{ item.saving ? t('sharedUi.saving') : localOnly && item.id && item.provider === serverDefault ? t('common.actions.delete') : item.id ? t('common.actions.update') : t('sharedUi.save') }}
            </ActionButton>
          </div>
        </template>
      </div>
      <div v-if="capabilityMessage" class="pm-msg" :class="capabilityMessageType">{{ capabilityMessage }}</div>
    </div>
  </div>
</template>
<script setup lang="ts">
import { confirmDialog } from '@/composables/core/useConfirmDialog'
import { useLocalPreferencesAccess, type CapabilityCredentialInput } from '@/services/localPreferencesAccess'
import { inject, onActivated, onMounted, reactive, ref } from 'vue'
import { byokApi, preferencesApi } from '@/services/api'
import { pickByokCredential } from '@/utils/byokCredentials'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import AdminSelect from '@/components/AdminSelect.vue'
import Checkbox from '@/components/common/controls/Checkbox.vue'
import { usePreferencesStore } from '@/stores/preferences'
import { useI18n } from 'vue-i18n'

import { desktopProfileKey } from './desktopProfile'

const desktop = inject(desktopProfileKey, false)
const local = useLocalPreferencesAccess()?.capabilities?.()
const prefsStore = usePreferencesStore()
const { t } = useI18n()
const capabilityMessage = ref(''); const capabilityMessageType = ref('ok')
const testingCapability = ref<CapabilityCredentialInput['capability'] | null>(null)
const localOnly = ref(false)
const serverDefault = '__server_default__'
const modelProviders = [
  { value: 'tavily', labelKey: 'profileToolUi.tavily' },
  { value: 'baidu', labelKey: 'profileToolUi.baiduSearch' },
  { value: 'you', labelKey: 'profileToolUi.youCom' },
]
function providersFor(capability: string) {
  const providers = capability === 'image_search'
    ? [{ value: 'qianfan', labelKey: 'profileToolUi.baiduQianfan' }]
    : modelProviders
  const options = providers.map(provider => ({ value: provider.value, label: t(provider.labelKey) }))
  if (capability === 'image_search') options.unshift({ value: 'deepseek', label: 'DeepSeek' })
  options.unshift({ value: serverDefault, label: t(localOnly.value ? 'profileToolUi.localDisabled' : 'profileToolUi.serverDefault') })
  return options
}
type CapabilityItem = Required<CapabilityCredentialInput> & { labelKey: string; id: number | null; savedProvider?: string; saving: boolean }
const capabilityItems = reactive<CapabilityItem[]>([
  { capability: 'deep_research', labelKey: 'profileToolUi.deepResearch', provider: serverDefault, value: '', id: null, saving: false },
  { capability: 'image_search', labelKey: 'profileToolUi.imageSearch', provider: serverDefault, value: '', id: null, saving: false },
])
const smtp = reactive({ host: '', port: 587, user: '', password: '', fromAddr: '', toAddr: '', useSsl: false, enabled: true, configured: false, saving: false, testing: false })
const smtpMessage = ref('')
const smtpMessageType = ref('ok')
async function loadCapabilities() {
  try {
    const rows = local ? await local.list() : (await byokApi.list()).items || []
    localOnly.value = local?.isLocal?.() === true
    for (const item of capabilityItems) {
      const row = pickByokCredential(rows, item.capability)
      item.id = row?.id ?? null
      const provider = item.capability === 'image_search' && ['baidu', 'baidu_qianfan'].includes(row?.provider ?? '') ? 'qianfan' : row?.provider
      item.provider = provider ?? serverDefault
      item.savedProvider = provider
      item.value = ''
    }
  } catch (error) {
    if (local) {
      capabilityMessage.value = error instanceof Error ? error.message : t('profileToolUi.testFailed')
      capabilityMessageType.value = 'err'
    }
  }
}
if (local) onActivated(loadCapabilities)
else onMounted(loadCapabilities)
onMounted(async () => {
  void prefsStore.fetch()
  try {
    if (desktop) return
    const row = await preferencesApi.getSmtp()
    if (row) Object.assign(smtp, row, { password: '' })
  } catch {
    smtpMessage.value = t('profileToolUi.smtpSaveFailed')
    smtpMessageType.value = 'err'
  }
})
async function saveCapability(item: CapabilityItem) {
  if (!item.provider) return
  if (item.provider === serverDefault) {
    if (localOnly.value && !item.id) return
    if (!item.id) { capabilityMessage.value = t('profileToolUi.useServerDefault', { capability: t(item.labelKey) }); capabilityMessageType.value = 'ok'; return }
    if (!await confirmDialog({ title: t(item.labelKey), tone: 'danger', message: t('profileToolUi.removeCredential'),
      confirmText: t('common.actions.delete') })) {
      item.provider = item.savedProvider ?? serverDefault
      return
    }
    item.saving = true
    capabilityMessage.value = ''
    try {
      if (local) await local.remove(item.id)
      else await byokApi.remove(item.id)
      item.id = null
      item.savedProvider = undefined
      item.value = ''
      capabilityMessage.value = t(localOnly.value ? 'profileToolUi.localRemoved' : 'profileToolUi.switchedToServerDefault', { capability: t(item.labelKey) })
      capabilityMessageType.value = 'ok'
    } catch (e) {
      capabilityMessage.value = e instanceof Error ? e.message : t('profileToolUi.restoreDefaultFailed')
      capabilityMessageType.value = 'err'
    } finally { item.saving = false }
    return
  }
  item.saving = true
  capabilityMessage.value = ''
  try {
    const payload = { provider: item.provider, capability: item.capability, ...(item.value ? { value: item.value } : {}) }
    const webPayload = { ...payload, enabled: true }
    const row = local ? await local.save(payload, item.id)
      : item.id ? await byokApi.update(item.id, webPayload) : await byokApi.create(webPayload)
    item.id = row.id
    item.savedProvider = item.provider
    item.value = ''
    capabilityMessage.value = t('profileToolUi.savedCapability', { capability: t(item.labelKey) })
    capabilityMessageType.value = 'ok'
  } catch (e) {
    capabilityMessage.value = e instanceof Error ? e.message : t('profileToolUi.saveFailed')
    capabilityMessageType.value = 'err'
  } finally { item.saving = false }
}
async function testCapability(item: CapabilityItem) {
  if (!item.provider || item.provider === serverDefault || (!item.value.trim() && (!item.id || item.savedProvider !== item.provider))) return
  testingCapability.value = item.capability
  capabilityMessage.value = ''
  try {
    const payload = { provider: item.provider, capability: item.capability, value: item.value }
    const result = local ? await local.test(payload, item.id)
      : item.value ? await byokApi.testPreview(payload) : await byokApi.test(item.id!)
    capabilityMessage.value = result.message || t(result.ok ? 'profileToolUi.testPassed' : 'profileToolUi.testFailed')
    capabilityMessageType.value = result.ok ? 'ok' : 'err'
  } catch (e) {
    capabilityMessage.value = e instanceof Error ? e.message : t('profileToolUi.testFailed')
    capabilityMessageType.value = 'err'
  } finally { testingCapability.value = null }
}
function smtpInput() {
  return { host: smtp.host.trim(), port: Number(smtp.port), user: smtp.user.trim(),
    fromAddr: smtp.fromAddr.trim(), useSsl: smtp.useSsl, enabled: smtp.enabled,
    ...(smtp.password ? { password: smtp.password } : {}) }
}
async function saveSmtp() {
  smtp.saving = true
  smtpMessage.value = ''
  try {
    const input = smtpInput()
    await preferencesApi.saveSmtp(input)
    smtp.password = ''
    smtp.configured = true
    smtpMessage.value = t('profileToolUi.smtpSaved')
    smtpMessageType.value = 'ok'
  } catch {
    smtpMessage.value = t('profileToolUi.smtpSaveFailed')
    smtpMessageType.value = 'err'
  } finally { smtp.saving = false }
}
async function testSmtp() {
  if (!smtp.host || smtp.testing) return
  smtp.testing = true
  smtpMessage.value = ''
  try {
    const input = { ...smtpInput(), toAddr: smtp.toAddr.trim() || undefined }
    const result = await preferencesApi.testSmtp(input)
    smtpMessage.value = t(result.ok ? 'profileToolUi.smtpTestPassed' : 'profileToolUi.smtpTestFailed')
    smtpMessageType.value = result.ok ? 'ok' : 'err'
  } catch {
    smtpMessage.value = t('profileToolUi.smtpTestFailed')
    smtpMessageType.value = 'err'
  } finally { smtp.testing = false }
}
</script>

<style>
.capability-section { container-type: inline-size; }
.capability-fields {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr) auto auto;
  gap: var(--space-sm) var(--space-xs);
}
.capability-editor + .capability-heading { margin-top: var(--space-xs); }
.capability-heading { grid-column: 1 / -1; display: flex; align-items: baseline; gap: var(--space-sm); }
.capability-heading .pm-field-name { flex: none; line-height: 1.5; }
.capability-heading .pm-field-hint { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.capability-editor {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
  align-items: center;
  gap: var(--space-xs);
}
.capability-editor .asel-trigger, .capability-editor .form-input {
  width: 100%; min-width: 0;
}
@container (max-width: 490px) {
  .capability-fields { grid-template-columns: minmax(0, 1fr) auto auto; }
  .capability-editor .select-popup { grid-column: 1 / -1; justify-self: start; }
}
@container (max-width: 320px) {
  .capability-editor .form-input { grid-column: 1 / -1; }
  .capability-editor > button:first-of-type { grid-column: 2; }
}
.smtp-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--space-sm); margin-top: var(--space-md); }
.smtp-grid .form-input { min-width: 0; }
.smtp-actions { display: flex; flex-wrap: wrap; gap: var(--space-xs); justify-content: flex-start; margin-top: 0; }
.smtp-actions button:first-of-type { margin-left: auto; }
.smtp-enabled { margin-right: 0; color: var(--text-secondary); font-size: var(--font-size-sm); }
.smtp-ssl { color: var(--text-secondary); font-size: var(--font-size-sm); }
@media (max-width: 620px) {
  .smtp-grid { grid-template-columns: minmax(0, 1fr); }
}
</style>
