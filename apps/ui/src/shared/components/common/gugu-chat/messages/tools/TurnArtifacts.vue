<template>
  <div v-if="artifacts.length" class="turn-artifacts" role="region" :aria-label="t('chatUi.turnArtifacts')">
    <div v-if="mediaItems.length" class="turn-artifacts-media">
      <template v-for="item in mediaItems" :key="item.key">
        <GuguChatGeneratedImage
          v-if="item.kind === 'generated'"
          class="turn-artifact-image"
          :file="item.file"
          :seed="item.seed"
          @open="$emit('openFile', $event)"
        />
        <ImageGenerationStatus
          v-else
          class="turn-artifact-image"
          :state="item.state"
          :aspect-ratio="item.aspectRatio"
          :seed="item.seed"
        />
      </template>
    </div>
    <div v-if="viewedItems.length" class="turn-artifacts-viewed">
      <button type="button" class="viewed-summary" :aria-expanded="viewedOpen" @click="viewedOpen = !viewedOpen">
        <Icon name="file.image" :size="14" />
        {{ t('chatUi.viewedImages', { count: viewedItems.length }) }}
        <FlipChevron :open="viewedOpen" :size="10" :transition="chevronTransition" aria-hidden="true" />
      </button>
      <Transition
        :css="false"
        @before-enter="prepareEnter"
        @enter="animateEnter"
        @after-enter="cleanup"
        @enter-cancelled="cancel"
        @before-leave="prepareLeave"
        @leave="animateLeave"
        @after-leave="cleanup"
        @leave-cancelled="cancel"
      >
        <div v-if="viewedOpen" class="viewed-reveal">
          <div class="viewed-strip">
            <GuguChatViewedImage
              v-for="(item, index) in viewedItems"
              :key="item.key"
              :file="item.file"
              :index="index + 1"
              @open-file="$emit('openFile', $event)"
              @reference-click="$emit('referenceClick', $event)"
            />
          </div>
        </div>
      </Transition>
    </div>
    <div v-if="sentItems.length" class="artifact-files">
      <ArtifactFileCard v-for="item in sentItems" :key="item.key" :file="item.file"
        @open="$emit('openFile', $event)" @download="$emit('download', $event)" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import FlipChevron from '@/components/common/controls/FlipChevron.vue'
import Icon from '@/components/common/icons/Icon.vue'
import type { ChatFile, ChatReference } from '../../chatTypes'
import GuguChatGeneratedImage from '../GuguChatGeneratedImage.vue'
import ImageGenerationStatus from '@/components/common/models/ImageGenerationStatus.vue'
import ArtifactFileCard from './ArtifactFileCard.vue'
import type { TurnArtifactItem } from './turnArtifacts'
import GuguChatViewedImage from './GuguChatViewedImage.vue'
import { useCollapseReveal } from './useCollapseReveal'

const props = defineProps<{ artifacts: TurnArtifactItem[] }>()

defineEmits<{
  openFile: [file: ChatFile]
  download: [file: ChatFile]
  referenceClick: [reference: ChatReference]
}>()

const { t } = useI18n()
const viewedOpen = ref(true)
const chevronTransition = 'transform var(--motion-hover-card) var(--motion-ease-emphasis)'
const { prepareEnter, animateEnter, prepareLeave, animateLeave, cleanup, cancel } = useCollapseReveal()

const mediaItems = computed(() => props.artifacts.filter(
  (item): item is Extract<TurnArtifactItem, { kind: 'generated' | 'generated_status' }> =>
    item.kind === 'generated' || item.kind === 'generated_status',
))
const viewedItems = computed(() => props.artifacts.filter(
  (item): item is Extract<TurnArtifactItem, { kind: 'viewed' }> => item.kind === 'viewed',
))
const sentItems = computed(() => props.artifacts.filter(
  (item): item is Extract<TurnArtifactItem, { kind: 'file' }> => item.kind === 'file',
))
</script>

<style scoped>
.turn-artifacts {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  inline-size: var(--chat-assistant-bubble-max-width);
  min-width: 0;
}

.turn-artifacts-media {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: var(--space-xs);
}

.turn-artifact-image {
  inline-size: min(140px, 44%);
  aspect-ratio: 4 / 3;
}

.turn-artifact-image :deep(img) {
  object-fit: cover;
}

.turn-artifacts-viewed {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-xs);
}

.viewed-summary {
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
  padding: 2px 0;
  border: 0;
  background: transparent;
  color: var(--content-secondary);
  font: inherit;
  font-size: var(--font-size-xs);
  cursor: pointer;
}

.viewed-summary:hover {
  color: var(--content-primary);
}

.viewed-reveal {
  inline-size: 100%;
  min-block-size: 0;
  overflow: hidden;
}

.viewed-strip {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
}

.artifact-files {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
  min-inline-size: 0;
}
</style>
