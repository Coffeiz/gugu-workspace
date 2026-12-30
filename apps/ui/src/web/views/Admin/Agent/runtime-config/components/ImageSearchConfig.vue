<template>
  <section class="config-card image-search-card">
    <div class="card-head">
      <div class="card-icon" style="--ic:rgba(218,157,111,0.15);--stroke:#da9d6f">
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="8.5" cy="8.5" r="5.5"/><path d="M12.5 12.5L17 17M6.5 8.5h4M8.5 6.5v4"/>
        </svg>
      </div>
      <div class="card-title-block">
        <h3>{{ t('searchConfigUi.similar') }}</h3>
        <p>{{ t(draft.image_search_provider === 'deepseek' ? 'profileToolUi.imageSearchHint' : 'searchConfigUi.similarHint') }}</p>
      </div>
    </div>

    <div class="behavior-grid">
      <div class="behavior-item" style="grid-column: 1 / -1;">
        <div class="behavior-label">
          <span>{{ t('searchConfigUi.searchProvider') }}</span>
          <span class="behavior-desc">{{ t('searchConfigUi.providerKeyHint') }}</span>
        </div>
        <div class="provider-input-row">
          <span v-if="test.msg" :title="test.msg" class="test-message" :class="{ success: test.ok, error: !test.ok }">{{ test.msg }}</span>
          <button class="btn-ghost" :title="t('profileToolUi.testCurrent')" :disabled="test.loading" @click="$emit('test')">{{ test.loading ? t('searchConfigUi.saving') : t('searchConfigUi.testConnection') }}</button>
          <AdminSelect
            :model-value="draft.image_search_provider"
            :options="providerOptions"
            :aria-label="t('searchConfigUi.providerAria')"
            @update:model-value="draft.image_search_provider = $event"
          />
          <input
            v-model="draft[draft.image_search_provider === 'deepseek' ? 'image_search_deepseek_api_key' : 'baidu_qianfan_api_key']"
            type="password"
            class="behavior-input provider-key-input"
            autocomplete="new-password"
            :placeholder="t('searchConfigUi.providerKeyPlaceholder')"
          />
        </div>
      </div>

      <div class="behavior-item">
        <div class="behavior-label"><span>{{ t('searchConfigUi.defaultCount') }}</span><span class="behavior-desc">{{ t('searchConfigUi.countHint') }}</span></div>
        <input v-model.number="draft.image_search_default_count" type="number" class="behavior-input number-input" min="1" max="20" />
      </div>
      <div class="behavior-item">
        <div class="behavior-label"><span>{{ t('searchConfigUi.dailyLimit') }}</span><span class="behavior-desc">{{ t('searchConfigUi.byUser') }}</span></div>
        <input v-model.number="draft.image_search_limit_daily" type="number" class="behavior-input number-input" min="1" />
      </div>
      <div class="behavior-item">
        <div class="behavior-label"><span>{{ t('searchConfigUi.timeout') }}</span><span class="behavior-desc">{{ t('searchConfigUi.timeoutHint') }}</span></div>
        <input v-model.number="draft.image_search_timeout_seconds" type="number" class="behavior-input number-input" min="5" max="60" />
      </div>
    </div>

    <div class="card-actions">
      <span class="save-hint" :class="{ error: !!error }">
        <template v-if="saved">{{ t('searchConfigUi.saved') }}</template><template v-else-if="error">{{ error }}</template>
      </span>
      <button class="btn-ghost" @click="$emit('reset')">{{ t('searchConfigUi.undo') }}</button>
      <button class="btn-primary" :disabled="saving" @click="$emit('save')">{{ saving ? t('searchConfigUi.saving') : t('searchConfigUi.save') }}</button>
    </div>
  </section>
</template>

<script setup lang="ts">
import AdminSelect from '@/components/AdminSelect.vue'
import { useI18n } from 'vue-i18n'

defineProps<{
  draft: Record<string, any>
  test: { loading: boolean; ok: boolean; msg: string }
  saving: boolean
  saved: boolean
  error: string
}>()

defineEmits<{ test: []; reset: []; save: [] }>()

const providerOptions = [{ value: 'deepseek', label: 'DeepSeek' }, { value: 'baidu_qianfan', label: '百度千帆' }]
const { t } = useI18n()
</script>

<style scoped>
.image-search-card { background: rgba(255,255,255,0.05); backdrop-filter: blur(24px); -webkit-backdrop-filter: blur(24px); border: 1px solid rgba(255,255,255,0.09); border-radius: 16px; padding: 22px var(--space-xl); box-shadow: 0 4px 24px rgba(0,0,0,0.25), inset 0 1px 0 rgba(255,255,255,0.06); }
.image-search-card .card-head { display:flex; align-items:center; gap:var(--space-md); margin-bottom:calc(var(--space-lg) + var(--space-xs)); }
.image-search-card .card-icon { width:38px; height:38px; border-radius:11px; background:var(--ic); display:flex; align-items:center; justify-content:center; flex-shrink:0; }
.image-search-card .card-icon svg { width:18px; height:18px; color:var(--stroke); }
.image-search-card .card-title-block { flex:1; min-width:0; }
.image-search-card .card-title-block h3 { font-size:var(--font-size-md); font-weight:var(--font-weight-semibold); color: var(--content-heading); }
.image-search-card .card-title-block p { font-size:var(--font-size-sm); color: var(--content-secondary); margin-top:2px; }
.image-search-card .behavior-grid { display:flex; flex-direction:column; gap:var(--space-xs); }
.image-search-card .behavior-item { display:flex; align-items:center; justify-content:space-between; gap:var(--space-lg); min-height:52px; padding:14px 0; border-bottom:1px solid var(--panel-divider); }
.image-search-card .behavior-item:last-child { border-bottom:none; }
.image-search-card .number-input { width:96px; flex:0 0 96px; text-align:center; }
.image-search-card .behavior-label { display:flex; flex:1; min-width:0; flex-direction:column; gap:var(--space-xs); }
.image-search-card .behavior-label span:first-child { font-size:var(--font-size-ui); font-weight:var(--font-weight-medium); color: var(--content-secondary); }
.image-search-card .behavior-desc { font-size:var(--font-size-sm); line-height:1.45; color: var(--content-secondary); }
.provider-input-row { display:flex; align-items:center; justify-content:flex-end; gap:var(--space-sm); min-width:0; }
.provider-input-row > .btn-ghost,
.provider-input-row > .behavior-input { min-height: var(--control-height-md); box-sizing:border-box; }
.provider-key-input { width:280px; flex:0 0 280px; }
.image-search-card .behavior-input { border-radius:8px; padding:6px 10px; font-size:var(--font-size-ui); font-weight:var(--font-weight-medium); text-align:center; outline:none; }
.image-search-card .test-message { max-width:40%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:var(--font-size-sm); }
.test-message.success { color:#4caf7d; }.test-message.error { color:#e07070; }
.image-search-card .card-actions { display:flex; align-items:center; gap:var(--space-sm); margin-top:0; padding-top:14px; border-top:1px solid var(--panel-divider); }
.image-search-card .card-actions > .btn-ghost,
.image-search-card .card-actions > .btn-primary { min-height: var(--control-height-md); box-sizing:border-box; }
.image-search-card .save-hint { flex:1; font-size:var(--font-size-sm); color:#5ab899; }.image-search-card .save-hint.error { color:#e07878; }
.image-search-card .btn-ghost,.image-search-card .btn-primary { padding:6px 14px; border-radius:9px; font-size:var(--font-size-ui); cursor:pointer; }
.image-search-card .btn-ghost { border:1px solid rgba(255,255,255,0.1); background:rgba(255,255,255,0.06); color: var(--content-secondary); }
.image-search-card .btn-primary { border:0; background:var(--action-primary-bg); color:#fff; font-weight:var(--font-weight-medium); transition:filter var(--motion-hover-control) var(--motion-ease-standard); }
.image-search-card .btn-primary:hover:not(:disabled) { filter:brightness(1.1); }
.image-search-card button:disabled { opacity:.5; cursor:default; }
</style>
