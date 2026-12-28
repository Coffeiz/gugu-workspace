<script setup lang="ts">
import { computed, ref } from 'vue'
import PreviewLightbox from '@/components/common/viewers/PreviewLightbox.vue'
import ImageViewer from '@/components/common/viewers/ImageViewer.vue'
import Icon from '@/components/common/icons/Icon.vue'
import { label, local } from '../utils/locale'
import type { ExternalMessage, MediaContent } from '../types'

const props = defineProps<{ message: ExternalMessage; files: { name: string; content: string }[] }>()
// 原生历史可能同时返回资源名称和行内引用。每个文件引用只抵消一个同名标签。
const fileLabels = computed(() => {
  const { role, fileLabels = [], references = [] } = props.message
  if (role !== 'user' || !references.length) return fileLabels
  const labels = [...fileLabels]
  for (const reference of references) {
    if (reference.type !== 'file' && reference.type !== 'folder') continue
    const index = labels.indexOf(reference.label)
    if (index >= 0) labels.splice(index, 1)
  }
  return labels
})
const images = computed(() => (props.message.media ?? []).filter(f => f.type === 'image'))
const previewIndex = ref(-1)
const src = (file: MediaContent) => 'data:' + file.mimeType + ';base64,' + file.data
const previewUrl = computed(() => {
  const file = images.value[previewIndex.value]
  return file ? src(file) : ''
})
function openImage(file: MediaContent) {
  const index = images.value.indexOf(file)
  if (index >= 0) previewIndex.value = index
}
</script>

<template>
  <div v-if="message.media?.length" class="msg-files"
       :class="{ 'has-image-gallery': message.media.length > 1 && message.media.every(f => f.type === 'image') }">
    <template v-for="(file, index) in message.media" :key="index">
      <button v-if="file.type === 'image'" class="msg-image-attachment" type="button" @click="openImage(file)">
        <img :src="src(file)" :alt="local('查看图片', 'View image', '画像を表示')" loading="lazy" decoding="async" />
      </button>
      <audio v-else controls preload="none" :src="src(file)" />
    </template>
  </div>
  <div v-if="files.length || fileLabels.length" class="msg-files">
    <span v-for="(name, index) in fileLabels" :key="index" class="ea-file">
      <Icon name="file.document" :size="15" /> {{ name }}
    </span>
    <details v-for="(file, index) in files" :key="file.name + index" class="ea-file">
      <summary>{{ file.name }}</summary>
      <pre>{{ file.content }}</pre>
    </details>
  </div>
  <PreviewLightbox
    :show="Boolean(previewUrl)"
    :aria-label="local('图片预览', 'Image preview', '画像プレビュー')"
    :show-nav="images.length > 1"
    :has-prev="previewIndex > 0"
    :has-next="previewIndex >= 0 && previewIndex < images.length - 1"
    :prev-label="local('上一张', 'Previous', '前へ')"
    :next-label="local('下一张', 'Next', '次へ')"
    :close-label="label('关闭')"
    @prev="previewIndex = Math.max(0, previewIndex - 1)"
    @next="previewIndex = Math.min(images.length - 1, previewIndex + 1)"
    @close="previewIndex = -1"
  >
    <ImageViewer v-if="previewUrl" :blob-url="previewUrl" />
  </PreviewLightbox>
</template>

<style scoped>
audio { max-width: 100%; }
.ea-file {
  max-width: 100%;
  box-sizing: border-box;
  padding: var(--space-sm) var(--space-md);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-card-solid);
  color: var(--content-primary);
  overflow-wrap: anywhere;
}
summary { cursor: pointer; }
pre { margin-bottom: 0; max-height: 240px; overflow: auto; white-space: pre-wrap; }
</style>
