<template>
  <button v-if="canPreview && !expired" type="button" class="viewed-image" :style="{ aspectRatio: ratio }"
    :aria-label="label" :title="failed ? t('viewerUi.imageLoadFailed') : label" @click="open">
    <Icon v-if="failed || !loaded" name="file.image" :size="18" />
    <img v-if="!failed && file._thumbUrl" :class="{ 'is-loaded': loaded }" :src="file._thumbUrl" loading="lazy" alt="" @load="loaded = true" @error="failed = true" />
    <img v-else-if="!failed && file.reference" :class="{ 'is-loaded': loaded }" :src="thumbnail" loading="lazy" alt="" @load="loaded = true" @error="failed = true" />
    <img v-else-if="!failed && useLazyThumb" :class="{ 'is-loaded': loaded }" v-lazy-thumb="file.file_path || file.attach_id" alt="" @load="loaded = true" @error="failed = true" />
  </button>
  <div v-else class="viewed-image-info" :aria-label="label">
    <span class="viewed-image-icon"><Icon name="file.image" :size="18" /></span>
    <span class="viewed-image-info-text">
      <span>{{ expired ? t('chatUi.previewExpired') : label }}</span>
      <span class="viewed-image-meta">{{ format }}<template v-if="dimensions"> · {{ dimensions }}</template></span>
    </span>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Icon from '@/components/common/icons/Icon.vue'
import { decodeMindFileReference } from '@/composables/mind/fileReference'
import { usePathFileAccess } from '@/services/pathFileAccess'
import type { ChatFile, ChatReference } from '../../chatTypes'
import { chatAttachmentImageKey } from '../../messages/chatPresentationAccess'
import { API_BASE } from '../../chatConstants'
import { makeLazyThumbDirective } from '../lazyThumbDirective'

const props = defineProps<{ file: ChatFile & { reference?: string }; index: number }>()
const emit = defineEmits<{ openFile: [file: ChatFile]; referenceClick: [reference: ChatReference] }>()
const { t } = useI18n()
const files = usePathFileAccess()
const failed = ref(false)
const loaded = ref(false)
const useLazyThumb = computed(() => Boolean(props.file.attach_id || props.file.file_path?.startsWith('/personal/')))
const canPreview = computed(() => Boolean(props.file._thumbUrl || props.file.reference || props.file.file_path || props.file.attach_id))
const format = computed(() => (props.file.ext ?? '').toUpperCase())
const dimensions = computed(() => props.file.img_width && props.file.img_height
  ? `${props.file.img_width} × ${props.file.img_height}` : '')
const expired = ref(false)
const readAttachment = inject(chatAttachmentImageKey, undefined)
watch(
  [() => props.file.attach_id, () => props.file.reference, () => props.file._thumbUrl, () => props.file.file_path],
  () => { expired.value = false; failed.value = false; loaded.value = false },
)
// 有期限的预览不使用无限期驻留的缩略图缓存。只向宿主请求附件，不重新访问原始 URL。
async function readPreview(id: string) {
  if (readAttachment) return readAttachment(id)
  const response = await fetch(`${API_BASE}/agent/attachment/${encodeURIComponent(id)}/thumb?size=card`, {
    credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error('预览请求失败', { cause: response.status })
  return response.blob()
}
const vLazyThumb = makeLazyThumbDirective('card', props.file.cachedPreview ? readPreview : readAttachment, error => {
  if (props.file.cachedPreview && ((error as { code?: string })?.code === 'not_found'
    || (error instanceof Error && [404, 410].includes(Number(error.cause))))) expired.value = true
  else failed.value = true
})
const ratio = computed(() => Math.max(0.45, Math.min(1.8, (props.file.img_width || 1) / (props.file.img_height || 1))))
const label = computed(() => props.file.file_path?.split('/').pop()?.replace(/\.[^.]+$/u, '') || `${t('agent.image')} ${props.index}`)
const thumbnail = computed(() => {
  const id = props.file.reference
  if (!id) return
  const file = decodeMindFileReference(id)
  return file ? files.thumbnailUrl(file) : files.systemReferenceUrl?.(id, true)
})
function open() {
  emit('openFile', { ...props.file, kind: 'image', name: label.value })
}
</script>

<style scoped>
.viewed-image {
  display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); place-items: center; block-size: 80px; max-width: 100%; padding: 0;
  border: 1px solid var(--panel-divider); border-radius: var(--radius-sm);
  background: var(--surface-soft-hover); background-clip: padding-box; color: var(--content-secondary); overflow: hidden; cursor: zoom-in;
  transition: border-color var(--motion-hover-control) var(--motion-ease-standard);
}
.viewed-image > * { grid-area: 1 / 1; }
.viewed-image:hover { border-color: var(--content-secondary); }
.viewed-image img {
  display: block; width: 100%; height: 100%; min-width: 0; min-height: 0;
  border: 0; object-fit: cover; opacity: 0; pointer-events: none;
  transition: opacity var(--motion-hover-control) var(--motion-ease-standard);
}
.viewed-image img.is-loaded { opacity: 1; }
.viewed-image-info {
  display: flex; align-items: center; gap: var(--space-sm);
  padding: var(--space-sm);
  border: 1px solid var(--panel-divider);
  border-radius: var(--radius-sm);
  background: var(--surface-soft-hover);
  color: var(--content-primary);
  font-size: var(--font-size-xs);
}
.viewed-image-icon {
  display: grid; flex: none; place-items: center;
  inline-size: 32px; block-size: 32px;
  border: 1px solid var(--panel-divider);
  border-radius: var(--radius-sm);
  color: var(--content-secondary);
}
.viewed-image-info-text { display: grid; gap: var(--space-xs); }
.viewed-image-meta { color: var(--content-secondary); font-variant-numeric: tabular-nums; }
</style>
