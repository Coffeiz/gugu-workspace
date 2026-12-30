<script setup lang="ts">
import { computed, ref, watchPostEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { bindImageDiagram } from '@/utils/chart/mermaidInteraction'
import { createMermaidRenderLabels } from '@/utils/chart/mermaidRenderer'
import { parseSmartSvg } from '../gugu-chat/messages/smart/smartSvg'
import { parseChatSvg } from '@/utils/chart/chatSvg'
import { downloadChatSvg } from '@/utils/chart/mermaidPng'
import { copyTextToClipboard } from '../gugu-chat/messages/copyTextToClipboard'
import { showAppError, showAppSuccess } from '@/composables/core/useAppToast'

const props = defineProps({ source: { type: String, required: true }, streaming: Boolean, smartAlt: String })
const { t } = useI18n()
const container = ref<HTMLElement>()
const partial = computed(() => props.streaming && !/<\/svg\s*>\s*$/i.test(props.source))
const themeRevision = ref(0)
watchPostEffect(cleanup => {
  if (!props.smartAlt || !props.source.includes('token:')) return
  const observer = new MutationObserver(() => { themeRevision.value++ })
  observer.observe(document.documentElement, { attributes:true, attributeFilter:['data-theme','data-palette','data-family'] })
  cleanup(() => observer.disconnect())
})
const drawing = computed(() => {
  if (!props.smartAlt) return parseChatSvg(props.source, partial.value)
  void themeRevision.value
  return parseSmartSvg(props.source, getComputedStyle(document.documentElement))
})
const code = computed(() => drawing.value ? new XMLSerializer().serializeToString(drawing.value) : '')
const url = computed(() => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(code.value))
const invalid = computed(() => !drawing.value && !partial.value)
watchPostEffect(cleanup => {
  const svg = drawing.value
  if (!container.value || !svg || partial.value) return
  const source = code.value
  cleanup(bindImageDiagram(container.value, { ...createMermaidRenderLabels(t), previewTitle: 'SVG' }, {
    source, copyLabel: t('chatUi.copy'), downloadLabel: t('mermaidUi.downloadSvg'),
    async copy() {
      if (await copyTextToClipboard(source)) showAppSuccess(t('chatUi.copied'))
      else showAppError(t('chatUi.copyFailed'))
    },
    save: format => downloadChatSvg(svg, format),
  }))
})
</script>

<template>
  <span ref="container" class="md-mermaid drawing" @click.stop>
    <span v-if="partial" role="status">{{ t('mermaidUi.svgGenerating') }}</span>
    <template v-if="invalid">
      <span role="status">{{ t('mermaidUi.svgInvalid') }}</span>
      <pre class="md-mermaid-source-view"><code>{{ source }}</code></pre>
    </template>
    <button v-else-if="drawing" type="button" class="picture" :aria-label="t('mermaidUi.expand')" :disabled="partial">
      <img :src="url" :alt="smartAlt || 'SVG'" draggable="false">
    </button>
  </span>
</template>

<style scoped>
.drawing { display: block; }
.picture:not([hidden]) { display: block; width: 100%; padding: 0; border: 0; background: transparent; }
.drawing .picture img { width: 100%; height: auto; max-height: 65vh; margin: 0; object-fit: contain; }
</style>
