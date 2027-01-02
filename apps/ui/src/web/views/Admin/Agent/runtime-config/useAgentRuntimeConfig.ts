import { reactive, ref, type Ref } from 'vue'
import { useConfigStore } from '@/stores/config'
import { useAdminStore } from '@/stores/admin'
import { i18n } from '@/i18n'

async function saveSection(
  save: () => Promise<unknown>,
  state: { saving: Ref<boolean>; saved: Ref<boolean>; error: Ref<string> },
  afterSave?: () => void,
) {
  state.saving.value = true
  state.saved.value = false
  state.error.value = ''
  try {
    await save()
    state.saved.value = true
    afterSave?.()
    setTimeout(() => { state.saved.value = false }, 3000)
  } catch (error) {
    state.error.value = error instanceof Error ? error.message : String(error)
  } finally {
    state.saving.value = false
  }
}

export function useAgentRuntimeConfig() {
  const t = i18n.global.t
  const configStore = useConfigStore(); const adminStore = useAdminStore()
  const agentDraft = reactive({ ...configStore.cfg.agent }); const behaviorSaving = ref(false); const behaviorSaved = ref(false); const behaviorError = ref('')
  function resetBehavior() { Object.assign(agentDraft, configStore.cfg.agent) }
  async function saveBehavior() {
    const { parallel_tool_execution_enabled, parallel_tool_max_concurrency, conv_compress_enabled, greeting_enabled } = agentDraft
    await saveSection(() => configStore.saveConfig({
      agent: { parallel_tool_execution_enabled, parallel_tool_max_concurrency, conv_compress_enabled, greeting_enabled },
    }), { saving: behaviorSaving, saved: behaviorSaved, error: behaviorError })
  }
  const generalSearchDraft = reactive({ max_results: configStore.cfg.search.max_results })
  const deepResearchDraft = reactive({ deep_research_provider: configStore.cfg.search.deep_research_provider || 'tavily', tavily_api_key: configStore.cfg.search.tavily_api_key, deep_research_baidu_api_key: configStore.cfg.search.deep_research_baidu_api_key, deep_research_you_api_key: configStore.cfg.search.deep_research_you_api_key })
  const imageSearchDraft = reactive({ image_search_provider: configStore.cfg.search.image_search_provider || 'baidu_qianfan', baidu_qianfan_api_key: configStore.cfg.search.baidu_qianfan_api_key, image_search_deepseek_api_key: configStore.cfg.search.image_search_deepseek_api_key, image_search_default_count: configStore.cfg.search.image_search_default_count, image_search_timeout_seconds: configStore.cfg.search.image_search_timeout_seconds, image_search_limit_daily: configStore.cfg.search.image_search_limit_daily })
  const generalSearchSaving = ref(false); const generalSearchSaved = ref(false); const generalSearchError = ref(''); const imageSearchSaving = ref(false); const imageSearchSaved = ref(false); const imageSearchError = ref('')
  const deepResearchSaving = ref(false); const deepResearchSaved = ref(false); const deepResearchError = ref('')
  function resetGeneralSearch() { Object.assign(generalSearchDraft, { max_results: configStore.cfg.search.max_results }) }
  function resetImageSearch() { Object.assign(imageSearchDraft, { image_search_provider: configStore.cfg.search.image_search_provider || 'baidu_qianfan', baidu_qianfan_api_key: configStore.cfg.search.baidu_qianfan_api_key, image_search_deepseek_api_key: configStore.cfg.search.image_search_deepseek_api_key, image_search_default_count: configStore.cfg.search.image_search_default_count, image_search_timeout_seconds: configStore.cfg.search.image_search_timeout_seconds, image_search_limit_daily: configStore.cfg.search.image_search_limit_daily }) }
  function resetDeepResearch() { Object.assign(deepResearchDraft, { deep_research_provider: configStore.cfg.search.deep_research_provider || 'tavily', tavily_api_key: configStore.cfg.search.tavily_api_key, deep_research_baidu_api_key: configStore.cfg.search.deep_research_baidu_api_key, deep_research_you_api_key: configStore.cfg.search.deep_research_you_api_key }) }
  const searchTest = reactive({ tavily: { loading: false, ok: false, msg: '' }, deep_research: { loading: false, ok: false, msg: '' }, deepseek_images: { loading: false, ok: false, msg: '' }, baidu_similar_images: { loading: false, ok: false, msg: '' } })
  const deepResearchTest = searchTest.deep_research
  async function testSearch(target: keyof typeof searchTest) { const state = searchTest[target]; state.loading = true; state.msg = ''; try { const payload = target === 'deep_research' ? { target, ...deepResearchDraft } : target === 'tavily' ? { target, tavily_api_key: deepResearchDraft.tavily_api_key || '' } : target === 'deepseek_images' ? { target, image_search_deepseek_api_key: imageSearchDraft.image_search_deepseek_api_key || '' } : { target, baidu_qianfan_api_key: imageSearchDraft.baidu_qianfan_api_key || '' }; const res = await adminStore.authFetch('/api/v1/admin/config/test-search', { method: 'POST', body: JSON.stringify(payload) }); const data = await res.json(); state.ok = !!data.ok; state.msg = data.message || (data.ok ? 'OK' : t('adminRuntimeUi.failed')) } catch (e) { state.ok = false; state.msg = t('adminRuntimeUi.requestFailed', { message: e instanceof Error ? e.message : String(e) }) } finally { state.loading = false } }
  async function testDeepResearch() { await testSearch('deep_research') }
  async function saveDeepResearch() {
    await saveSection(() => configStore.saveConfig({ search: { ...deepResearchDraft } }),
      { saving: deepResearchSaving, saved: deepResearchSaved, error: deepResearchError }, resetDeepResearch)
  }
  async function saveSearch(source: 'general' | 'similar') {
    const similar = source === 'similar'
    await saveSection(() => configStore.saveConfig({ search: similar ? { ...imageSearchDraft } : { ...generalSearchDraft } }), {
      saving: similar ? imageSearchSaving : generalSearchSaving,
      saved: similar ? imageSearchSaved : generalSearchSaved,
      error: similar ? imageSearchError : generalSearchError,
    }, () => { if (similar) resetImageSearch(); else resetGeneralSearch() })
  }
  return { configStore, agentDraft, behaviorSaving, behaviorSaved, behaviorError, resetBehavior, saveBehavior, generalSearchDraft, deepResearchDraft, imageSearchDraft, generalSearchSaving, generalSearchSaved, generalSearchError, deepResearchSaving, deepResearchSaved, deepResearchError, deepResearchTest, imageSearchSaving, imageSearchSaved, imageSearchError, resetGeneralSearch, resetDeepResearch, resetImageSearch, searchTest, testSearch, testDeepResearch, saveDeepResearch, saveSearch }
}
