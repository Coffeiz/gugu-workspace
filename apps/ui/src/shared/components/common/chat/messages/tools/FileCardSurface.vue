<template>
  <div class="artifact-file" :class="{ 'app-hover-actions': canDownload }">
    <component :is="interactive ? 'button' : 'span'" :type="interactive ? 'button' : undefined"
      class="file-open" :title="name" :data-chat-file-reference="filePath"
      :data-object-type="!folder && filePath ? 'file' : undefined" @click="interactive && $emit('open')">
      <img v-if="thumbnail && !failed && !folder" :key="thumbnail" class="file-thumbnail"
        :src="thumbnail" alt="" loading="lazy" decoding="async" @error="failed = true" />
      <Icon v-else-if="folder" name="file.folder" :size="22" />
      <component v-else :is="fileListIcon(ext)" :style="{ color: fileIconColor(ext) }" size="22" aria-hidden="true" />
      <span class="file-label" :class="{ 'app-hover-action-content': canDownload }">
        <span>{{ name }}</span>
        <small v-if="details">{{ details }}</small>
      </span>
    </component>
    <button v-if="canDownload" type="button" class="file-download app-hover-action" :title="$t('chat.download')"
      :aria-label="$t('chat.download') + ' ' + name" @click.stop="$emit('download')">
      <Icon name="action.down" :size="16" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Icon from '@/components/common/icons/Icon.vue'
import { fileIconColor, fileListIcon } from '@/utils/fileTypes'
import { formatFileSize } from '@/utils/formatters'
import { useI18n } from 'vue-i18n'

const props = defineProps({
  name: { type: String, required: true },
  filePath: String,
  extension: String,
  thumbnail: String,
  size: Number,
  folder: Boolean,
  folderCount: Number,
  interactive: Boolean,
  canDownload: Boolean,
})
defineEmits<{ open: []; download: [] }>()
const { t } = useI18n()
const failed = ref(false)
watch(() => props.thumbnail, () => { failed.value = false })
const ext = computed(() => props.extension || /\.([a-z0-9]{1,12})$/i.exec(props.name)?.[1])
const details = computed(() => {
  if (props.folder) return props.folderCount == null ? t('mindEditorUi.referenceTypes.folder') : t('smartView.entries', { count: props.folderCount })
  const size = props.size
  return [ext.value?.toUpperCase(), typeof size === 'number' && Number.isFinite(size) && size >= 0
    ? formatFileSize(size) : ''].filter(Boolean).join(' · ')
})
</script>

<style scoped>
.artifact-file {
  display: flex;
  position: relative;
  align-items: center;
  box-sizing: border-box;
  flex: 0 1 216px;
  inline-size: min(216px, 100%);
  min-inline-size: 0;
  min-block-size: 58px;
  border: 1px solid var(--gugu-chat-assistant-border);
  border-radius: var(--radius-sm);
  background: var(--gugu-chat-assistant-bg);
  box-shadow: var(--card-shadow);
  transition: box-shadow var(--motion-hover-card) ease;
  color: var(--content-primary);
}
.artifact-file:has(button):is(:hover, :has(:focus-visible)), summary:hover .artifact-file {
  box-shadow: var(--card-shadow-hover);
}
.artifact-file button {
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: inherit;
  border: none;
  font: inherit;
  cursor: pointer;
  border-radius: inherit;
}
.artifact-file button:focus-visible { outline: 2px solid var(--border-focus); }
.file-open {
  display: flex;
  align-items: center;
  min-inline-size: 0;
  flex: 1;
  align-self: stretch;
  gap: var(--space-sm);
  padding: var(--space-sm);
  text-align: start;
}
.file-label { flex: 1; min-inline-size: 0; font-size: var(--font-size-md); display:grid; gap:var(--space-xs); }
.file-open > .file-thumbnail {
  margin: 0;
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: var(--radius-xs);
  background: var(--surface-soft);
  object-fit: cover;
}
.file-open > svg {
  flex: none;
  box-sizing: content-box;
  width: 20px;
  height: 20px;
  padding: 10px;
  background: var(--surface-soft);
  border-radius: var(--radius-xs);
}
.file-label > span { font-weight: var(--font-weight-medium); }
.file-label > * { min-width:0; line-height:1.5; padding-block:0.1em; margin-block:-0.1em; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.file-label small { color: var(--content-secondary); font-size: var(--font-size-sm); }
.artifact-file .file-download {
  position: absolute;
  inset-inline-end: var(--space-sm);
  inset-block: 0;
  margin-block: auto;
  inline-size: 24px;
  block-size: 24px;
  padding: 0;
  border-radius: var(--radius-compact);
  color: var(--content-secondary);
}
.artifact-file .file-download:hover { background: var(--action-soft); color: var(--action-primary); }
</style>
