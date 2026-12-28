<script setup lang="ts">
import { computed, ref } from 'vue'
import type { SelectionDraft } from '@/components/common/selection/selectionDraft'
import FloatPreviewWindow from '@/components/common/layout/FloatPreviewWindow.vue'
import type { PreviewWindow } from '@/stores/preview'
import zhBrief from '../../assets/project-brief.md?raw'
import enBrief from '../../assets/en-US/project-brief.md?raw'
import jaBrief from '../../assets/ja-JP/project-brief.md?raw'
import { home } from '../i18n/stories'
import { getDemoLocale, previewText, demoI18n } from '../i18n'

const emit = defineEmits<{ ask: [draft: SelectionDraft]; reset: [] }>()
const t = demoI18n.global.t
const locale = getDemoLocale()
// 原文随异步预览组件加载，避免把 SPA 回退的 HTML 当成 Markdown。
const source = ref({ 'zh-CN': zhBrief, 'en-US': enBrief, 'ja-JP': jaBrief }[locale])
const excerpt = ref('')
const applied = ref(false)
const content = computed(() => applied.value
  ? source.value.replace(excerpt.value, () => home[locale].review.revision)
  : source.value)

const sheet = ref<HTMLElement>()
const visible = ref(true)
const selected = ref(false)
const nativeState = ref({ fullscreen: false, pinned: false })
const position = ref({ left: '0px', top: '0px' })
const url = import.meta.env.BASE_URL + 'demo-files/' + (locale === 'zh-CN' ? '' : locale + '/') + 'project-brief.md'
const win = computed<PreviewWindow>(() => ({
  id: 1, reloadToken: 0, siblings: [], x: 0, y: 0, w: 0, h: 0, zIndex: 1, _idx: 0,
  file: { ext: 'md', displayName: previewText('file.brief').replace(/\.md$/i, ''), contentUrl: url,
    readContent: async () => new Blob([content.value], { type: 'text/markdown' }) },
  sourceText: content.value,
  saveSource: text => { source.value = text },
}))

function showAction() {
  const box = sheet.value
  const goal = box?.querySelector<HTMLElement>('.review-selection')
  if (!box || !goal) return
  const frame = box.getBoundingClientRect()
  const rect = goal.getBoundingClientRect()
  const scale = box.offsetWidth / frame.width
  position.value = {
    left: ((rect.left + rect.width / 2 - frame.left) * scale) + 'px',
    top: ((rect.top - frame.top) * scale) + 'px',
  }
  selected.value = true
}

function ask() {
  const content = sheet.value?.querySelector('.review-selection')?.textContent?.trim()
  if (!content || !source.value.includes(content)) return
  excerpt.value = content
  selected.value = false
  const name = previewText('file.brief')
  emit('ask', { content, location: name, rendered: true, reference: { type: 'file', id: name, label: name } })
}

function reset() {
  const scroll = sheet.value?.querySelector('.tv-scroll')
  if (scroll) scroll.scrollTop = 0
  visible.value = true
  selected.value = applied.value = false
  sheet.value?.querySelector('.review-selection')?.classList.remove('review-selection')
  nativeState.value = { fullscreen: false, pinned: false }
  emit('reset')
}
</script>

<template>
  <section ref="sheet" class="brief-sheet" :class="{ expanded: nativeState.fullscreen }"
    @review-select="showAction" @review-edited="applied = true" @review-reset="reset">
    <FloatPreviewWindow v-if="source && visible" native-window :win="win" :native-state="nativeState"
      @toggle-pin="nativeState.pinned = !nativeState.pinned"
      @toggle-fullscreen="nativeState.fullscreen = !nativeState.fullscreen"
      @close="visible = false" />
    <div v-if="selected && visible" class="review-menu popup-menu" :style="position">
      <button class="popup-menu-item review-ask" @click="ask">{{ t('site.home.review.ask') }}</button>
    </div>
  </section>
</template>

<style scoped>
.brief-sheet { position: absolute; inset: 7% 12%; z-index: 30; pointer-events: none; }
.brief-sheet.expanded { inset: 0; }
.brief-sheet :deep(.fpw-root.fpw-native) {
  position: absolute;
  pointer-events: auto;
  box-shadow: var(--elevation-frame);
}
.review-menu {
  position: absolute;
  z-index: 2;
  transform: translate(-50%, calc(-100% - var(--space-sm)));
  background: var(--surface-page);
  border-radius: var(--radius-md);
  border: 1px solid var(--border-default);
  box-shadow: var(--elevation-frame);
  padding: var(--space-xs);
  pointer-events: auto;
}
.review-menu button { padding: var(--space-sm) var(--space-md); white-space: nowrap; }
.brief-sheet :deep(.review-selection) {
  width: fit-content;
  --selection: color-mix(in srgb, var(--action-primary) 22%, transparent);
  background: linear-gradient(var(--selection), var(--selection)) no-repeat;
}
</style>
