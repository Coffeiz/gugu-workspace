<template>
  <div class="tv-html-toolbar">
    <div class="tv-html-tabs" role="tablist">
      <button class="tv-html-tab" :class="{ active: mode === 'preview' }" role="tab" :aria-selected="mode === 'preview'" @click="emit('update:mode', 'preview')">{{ t('viewerUi.preview') }}</button>
      <button class="tv-html-tab" :class="{ active: mode === 'source' }" role="tab" :aria-selected="mode === 'source'" @click="emit('update:mode', 'source')">{{ t('viewerUi.source') }}</button>
    </div>
    <div class="tv-html-actions">
      <template v-if="mode === 'preview'">
        <button v-if="pendingHtmlImages" class="tv-html-tab" type="button" :disabled="readingHtmlImages"
          @click="loadHtmlImages">{{ t('viewerUi.localImages') }}</button>
        <button v-for="step in htmlHistorySteps" :key="step.direction" type="button" class="tv-html-history"
          :title="t(step.label)" :aria-label="t(step.label)" :disabled="!htmlHistory[step.key]"
          @click="traverseHtmlPreview(step.direction)">
          <Icon :name="step.icon" :size="14" />
        </button>
      </template>
      <RefreshButton size="sm"
        v-if="showRefresh"
        class="tv-html-refresh"
        :disabled="loading"
        :title="t('viewerUi.refresh')"
        @click="emit('refresh')"
      />
    </div>
  </div>
  <div v-if="mode === 'preview'" ref="htmlPreview" class="tv-html-preview" :class="{ 'is-loading': !htmlPreviewLoaded }">
    <div v-if="htmlPreviewDocument && htmlCanvas" class="tv-html-canvas-fit" :style="htmlCanvasFitStyle">
      <iframe
        class="tv-html-frame tv-html-frame-canvas"
        sandbox="allow-scripts allow-forms"
        v-bind="htmlFrameSource"
        :style="htmlCanvasFrameStyle"
        @load="!desktopPreview && onHtmlPreviewLoad()"
        referrerpolicy="no-referrer"
        :title="t('viewerUi.htmlPreview')"
      />
    </div>
    <iframe
      v-else-if="htmlPreviewDocument"
      class="tv-html-frame"
      sandbox="allow-scripts allow-forms"
      v-bind="htmlFrameSource"
      @load="!desktopPreview && onHtmlPreviewLoad()"
      referrerpolicy="no-referrer"
      :title="t('viewerUi.htmlPreview')"
    />
    <div v-if="htmlFrameFailed" class="tv-html-loading" role="alert">
      <span>{{ t('pageUi.previewFailed') }}</span>
      <button class="tv-html-tab" type="button" @click="htmlFrameVersion++">{{ t('viewerUi.refresh') }}</button>
    </div>
    <div v-else-if="!htmlPreviewLoaded" class="tv-html-loading" role="status" aria-live="polite">
      <div class="tv-spinner" />
      <span>{{ t('viewerUi.loading') }}</span>
    </div>
  </div>
  <slot v-else name="source" />
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/common/icons/Icon.vue'
import RefreshButton from '@/components/common/controls/RefreshButton.vue'
import type { PreviewFile } from '@/stores/preview'
import { getAccountBoundaryEpoch } from '@/utils/accountBoundary'
import { confirmDialog } from '@/composables/core/useConfirmDialog'
import { showAppError } from '@/composables/core/useAppToast'
import { createHtmlPreviewDocument, inspectPreviewImages, previewImageData } from '@/utils/htmlPreview'

const props = defineProps<{
  text: string
  mode: 'preview' | 'source'
  loading: boolean
  showRefresh: boolean
  fileContext: PreviewFile | null
  loadRelativeImages: (
    images: Map<string, HTMLImageElement[]>,
    signal: AbortSignal,
    apply: (images: HTMLImageElement[], blob: Blob, path: string) => void | Promise<void>,
  ) => Promise<void>
}>()

const emit = defineEmits<{
  'update:mode': [mode: 'preview' | 'source']
  refresh: []
}>()

const { t } = useI18n()
const htmlPreviewLoaded = ref(false)
const htmlPreview = ref<HTMLElement | null>(null)
const htmlPreviewSize = ref({ width: 0, height: 0 })
let htmlPreviewObserver: ResizeObserver | null = null

const htmlCanvas = computed(() => {
  // 固定尺寸画布常用 50% 定位后由脚本缩放。脚本在安全预览里禁用，因此识别这种
  // CSS 约定并由预览器接管适配；普通响应式页面继续使用 iframe 的实际视口尺寸。
  const rule = props.text.match(/#stage\s*\{([^}]*)\}/i)?.[1]
  if (!rule || !/position\s*:\s*absolute\b/i.test(rule)
    || !/left\s*:\s*50%\s*;?/i.test(rule) || !/top\s*:\s*50%\s*;?/i.test(rule)
    || !/transform-origin\s*:\s*center\s+center\b/i.test(rule)) return null
  const width = Number(rule.match(/\bwidth\s*:\s*(\d+(?:\.\d+)?)px\b/i)?.[1])
  const height = Number(rule.match(/\bheight\s*:\s*(\d+(?:\.\d+)?)px\b/i)?.[1])
  return width > 0 && height > 0 && width <= 8192 && height <= 8192 ? { width, height } : null
})
const htmlCanvasScale = computed(() => {
  const canvas = htmlCanvas.value
  if (!canvas || !htmlPreviewSize.value.width || !htmlPreviewSize.value.height) return 1
  return Math.min(htmlPreviewSize.value.width / canvas.width, htmlPreviewSize.value.height / canvas.height)
})
const htmlCanvasFitStyle = computed(() => {
  const canvas = htmlCanvas.value
  if (!canvas) return undefined
  return {
    width: `${canvas.width * htmlCanvasScale.value}px`,
    height: `${canvas.height * htmlCanvasScale.value}px`,
  }
})
const htmlCanvasFrameStyle = computed(() => {
  const canvas = htmlCanvas.value
  if (!canvas) return undefined
  return {
    width: `${canvas.width}px`,
    height: `${canvas.height}px`,
    transform: `scale(${htmlCanvasScale.value})`,
  }
})

const htmlHistorySteps = [
  { direction: -1, key: 'back', label: 'files.back', icon: 'action.chevron-back' },
  { direction: 1, key: 'forward', label: 'files.forward', icon: 'action.chevron-next' },
] as const
const htmlHistory = ref({ back: false, forward: false })
function traverseHtmlPreview(direction: -1 | 0 | 1) {
  htmlPreview.value?.querySelector('iframe')?.contentWindow?.postMessage({
    type: 'gugu-html-preview-traverse', direction,
  }, '*')
}

let htmlScroll = { left: 0, top: 0 }
const htmlPreviewDocument = ref('')
const desktopPreview = document.documentElement.dataset.desktopShell === 'true'
const htmlFrameVersion = ref(0)
const htmlFrameSource = computed(() => desktopPreview
  ? { src: '/html-preview.html', key: htmlFrameVersion.value }
  : { srcdoc: htmlPreviewDocument.value, credentialless: '', key: htmlFrameVersion.value })

function onHtmlScroll(event: MessageEvent) {
  const frame = htmlPreview.value?.querySelector('iframe')
  if (!frame || event.source !== frame.contentWindow || event.origin !== 'null') return
  const { type, left, top, back, forward } = event.data ?? {}
  if (desktopPreview && type === 'gugu-html-preview-ready') {
    event.ports[0]?.postMessage(htmlPreviewDocument.value)
    event.ports[0]?.close()
  }
  if (!htmlPreviewLoaded.value && type === 'gugu-html-preview-loaded') onHtmlPreviewLoad()
  if (type === 'gugu-html-preview-history' && typeof back === 'boolean' && typeof forward === 'boolean')
    htmlHistory.value = { back, forward }
  if (type === 'gugu-html-preview-scroll' && Number.isFinite(left) && Number.isFinite(top))
    htmlScroll = { left, top }
}

const htmlFrameFailed = ref(false)
watch([htmlFrameVersion, htmlPreviewLoaded, htmlPreviewDocument], (_, __, onCleanup) => {
  htmlFrameFailed.value = false
  if (!htmlPreviewDocument.value || htmlPreviewLoaded.value) return
  const timeout = window.setTimeout(() => { htmlFrameFailed.value = true }, 15000)
  onCleanup(() => window.clearTimeout(timeout))
})

function onHtmlPreviewLoad() {
  htmlHistory.value = { back: false, forward: false }
  traverseHtmlPreview(0)
  htmlPreviewLoaded.value = true
}

// 授权仅针对当前预览副本，脚本不能向宿主追加路径或继承上个文件的授权。
const pendingHtmlImages = shallowRef<{ count: number; load: () => Promise<void> }>()
const readingHtmlImages = ref(false)
async function loadHtmlImages() {
  const request = pendingHtmlImages.value
  if (!request || readingHtmlImages.value) return
  readingHtmlImages.value = true
  try {
    const approved = await confirmDialog({
      title: t('viewerUi.localImages'), tone: 'warning', confirmText: t('viewerUi.localImages'),
      message: t('viewerUi.localImagesWarning', { count: request.count }),
    })
    if (approved && request === pendingHtmlImages.value) await request.load()
  } finally { readingHtmlImages.value = false }
}

watch(() => props.fileContext, () => { htmlScroll = { left: 0, top: 0 } })

watch([() => props.text, () => props.mode, () => props.loading, () => props.fileContext], async ([text, mode, busy, context], _, onCleanup) => {
  pendingHtmlImages.value = undefined
  htmlPreviewDocument.value = ''
  if (mode !== 'preview' || busy) return
  const controller = new AbortController()
  const epoch = getAccountBoundaryEpoch()
  onCleanup(() => controller.abort())
  const current = () => !controller.signal.aborted && epoch === getAccountBoundaryEpoch()
  const local = (context?.workspaceFile || context?.filePath) ? inspectPreviewImages(text) : undefined
  function render(source: string, staticImages = false) {
    htmlPreviewLoaded.value = false
    htmlFrameVersion.value++
    htmlPreviewDocument.value = createHtmlPreviewDocument(source, htmlScroll, staticImages)
  }
  if (!local) return render(text)
  async function load() {
    if (!current() || !local) return
    let loaded = 0
    await props.loadRelativeImages(local.images, controller.signal, async (images, blob) => {
      const data = await previewImageData(blob)
      if (!current()) return
      for (const img of images) img.src = data
      loaded++
    })
    if (!current()) return
    if (local.interactive && loaded < local.images.size) showAppError(t('viewerUi.localImagesMissing'))
    if (local.interactive && !loaded) return
    pendingHtmlImages.value = undefined
    if (!loaded) return render(text)
    render(local.doc.documentElement.outerHTML, !local.interactive)
  }
  if (local.interactive) {
    pendingHtmlImages.value = { count: local.images.size, load }
    render(text)
  } else {
    htmlPreviewLoaded.value = false
    await load()
  }
}, { immediate: true })

watch([() => props.mode, () => props.loading], async ([mode, isLoading]) => {
  htmlPreviewObserver?.disconnect()
  htmlPreviewObserver = null
  if (mode !== 'preview' || isLoading) return
  htmlPreviewLoaded.value = false
  await nextTick()
  const element = htmlPreview.value
  if (!element) return
  const updateSize = () => {
    const rect = element.getBoundingClientRect()
    htmlPreviewSize.value = { width: rect.width, height: rect.height }
  }
  updateSize()
  htmlPreviewObserver = new ResizeObserver(updateSize)
  htmlPreviewObserver.observe(element)
}, { flush: 'post', immediate: true })

onMounted(() => window.addEventListener('message', onHtmlScroll))
onBeforeUnmount(() => {
  window.removeEventListener('message', onHtmlScroll)
  htmlPreviewObserver?.disconnect()
  htmlPreviewObserver = null
})
</script>

<style scoped src="./textViewer.css"></style>
