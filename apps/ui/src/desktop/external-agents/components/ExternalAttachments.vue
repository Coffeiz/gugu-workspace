<script setup lang="ts">
import { computed, ref } from 'vue'
import BaseModal from '@/components/common/overlays/BaseModal.vue'
import CloseButton from '@/components/common/overlays/CloseButton.vue'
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
const preview = ref('')
const src = (file: MediaContent) => 'data:' + file.mimeType + ';base64,' + file.data
</script>

<template>
  <div v-if="message.media?.length" class="msg-files"
       :class="{ 'has-image-gallery': message.media.length > 1 && message.media.every(f => f.type === 'image') }">
    <template v-for="(file, index) in message.media" :key="index">
      <button v-if="file.type === 'image'" class="msg-image-attachment" type="button" @click="preview = src(file)">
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
  <BaseModal v-if="preview" :show="true" teleport-to="body" width="88vw" height="84vh"
             background="var(--surface-card-solid)" @close="preview = ''">
    <div class="ea-preview card-close-anchor" role="dialog" aria-modal="true" :aria-label="local('图片预览', 'Image preview', '画像プレビュー')">
      <ImageViewer :blob-url="preview" />
      <CloseButton card-corner :title="label('关闭')" @click="preview = ''" />
    </div>
  </BaseModal>
</template>

<style scoped>
.ea-preview { position: relative; height: 100%; min-height: 0; }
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
