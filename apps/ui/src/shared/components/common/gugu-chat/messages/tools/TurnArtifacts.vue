<template>
  <div v-if="artifacts.length" class="turn-artifacts" role="region" :aria-label="t('chatUi.turnArtifacts')">
    <div v-if="generatedItems.length" class="turn-artifacts-media">
      <GuguChatGeneratedImage
        v-for="item in generatedItems"
        :key="item.key"
        class="turn-artifact-image"
        :file="item.file"
        :seed="item.seed"
        @open="$emit('openFile', $event)"
      />
    </div>
    <div v-if="viewedItems.length" class="turn-artifacts-viewed">
      <button type="button" class="viewed-summary" :aria-expanded="viewedOpen" @click="viewedOpen = !viewedOpen">
        <Icon name="file.image" :size="14" />
        {{ t('chatUi.viewedImages', { count: viewedItems.length }) }}
        <FlipChevron :open="viewedOpen" :size="10" :transition="chevronTransition" aria-hidden="true" />
      </button>
      <div v-if="viewedOpen" class="viewed-strip">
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
    <template v-for="item in cardMessages" :key="item.key">
      <div class="msg ai turn-artifact-cards" :data-db-id="item.msg.dbId || ''">
        <GuguChatMessageRow
          :msg="item.msg"
          :session-id="sessionId"
          :is-group-session="isGroupSession"
          :interaction-answer-mode="interactionAnswerMode"
          :copied-id="copiedId"
          :voice-playing-id="voicePlayingId"
          :voice-bars="voiceBars"
          :has-following-message="true"
          @copy="$emit('copy', $event)"
          @quote="$emit('quote', $event)"
          @pin="$emit('pin', $event)"
          @toggle-voice="$emit('toggleVoice', $event)"
          @open-file="$emit('openFile', $event)"
          @download="$emit('download', $event)"
          @action-click="$emit('actionClick', $event)"
          @reference-click="$emit('referenceClick', $event)"
        />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import FlipChevron from '@/components/common/controls/FlipChevron.vue'
import Icon from '@/components/common/icons/Icon.vue'
import type { ChatFile, ChatMessage, ChatReference, InteractionAnswerMode } from '../../chatTypes'
import GuguChatGeneratedImage from '../GuguChatGeneratedImage.vue'
import GuguChatMessageRow from '../GuguChatMessageRow.vue'
import GuguChatViewedImage from './GuguChatViewedImage.vue'

export type TurnArtifactItem =
  | { kind: 'generated'; key: string; file: ChatFile & { reference?: string }; seed?: string }
  | { kind: 'viewed'; key: string; file: ChatFile & { reference?: string } }
  | { kind: 'cards'; key: string; msg: ChatMessage }

const props = defineProps<{
  artifacts: TurnArtifactItem[]
  sessionId: number | null
  isGroupSession: boolean
  interactionAnswerMode: InteractionAnswerMode
  copiedId: number | null
  voicePlayingId: string | null
  voiceBars: number[]
}>()

defineEmits<{
  copy: [msg: ChatMessage]
  quote: [msg: ChatMessage]
  pin: [msg: ChatMessage]
  toggleVoice: [file: ChatFile]
  openFile: [file: ChatFile]
  download: [file: ChatFile]
  actionClick: [event: MouseEvent]
  referenceClick: [reference: ChatReference]
}>()

const { t } = useI18n()
const viewedOpen = ref(true)
const chevronTransition = 'transform var(--motion-hover-card) var(--motion-ease-emphasis)'

const generatedItems = computed(() => props.artifacts.filter(
  (item): item is Extract<TurnArtifactItem, { kind: 'generated' }> => item.kind === 'generated',
))
const viewedItems = computed(() => props.artifacts.filter(
  (item): item is Extract<TurnArtifactItem, { kind: 'viewed' }> => item.kind === 'viewed',
))
const cardMessages = computed(() => props.artifacts.filter(
  (item): item is Extract<TurnArtifactItem, { kind: 'cards' }> => item.kind === 'cards',
))
</script>

<style scoped>
.turn-artifacts {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  margin: var(--space-xs) 0;
  min-width: 0;
}

.turn-artifacts-media {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: var(--space-xs);
  max-width: 88%;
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

.viewed-strip {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
  max-width: 88%;
}

.turn-artifact-cards {
  max-width: 88%;
}
</style>
