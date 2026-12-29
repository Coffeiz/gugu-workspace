<template>
  <PreviewLightbox
    :show="state.show.value"
    :aria-label="resolvedAriaLabel"
    :show-nav="state.items.value.length > 1"
    :has-prev="state.index.value > 0"
    :has-next="state.index.value < state.items.value.length - 1"
    :prev-label="state.prevLabel.value || t('common.actions.previous')"
    :next-label="state.nextLabel.value || t('common.actions.next')"
    :close-label="state.closeLabel.value || t('common.actions.close')"
    @prev="stepPreviewLightbox(-1)"
    @next="stepPreviewLightbox(1)"
    @close="closePreviewLightbox"
  >
    <ImageViewer
      v-if="state.activeKind.value === 'image' && state.activeUrl.value"
      :blob-url="state.activeUrl.value"
      :show-reveal-folder="state.canReveal.value"
      :reveal-label="state.revealLabel.value || t('filesUi.revealPreviewFolder')"
      @reveal="void revealPreviewLightbox()"
    />
    <audio
      v-else-if="state.activeKind.value === 'audio' && state.activeUrl.value"
      class="global-lightbox-audio"
      controls
      autoplay
      :src="state.activeUrl.value"
    />
  </PreviewLightbox>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import PreviewLightbox from './PreviewLightbox.vue'
import ImageViewer from './ImageViewer.vue'
import {
  closePreviewLightbox,
  previewLightboxState as state,
  revealPreviewLightbox,
  stepPreviewLightbox,
} from '@/composables/shared/usePreviewLightbox'

const { t } = useI18n()
const resolvedAriaLabel = computed(() =>
  state.activeItem.value?.label
  || state.ariaLabel.value
  || (state.activeKind.value === 'audio' ? t('chatUi.audioPreview') : t('chat.viewImage')),
)
</script>

<style scoped>
.global-lightbox-audio {
  max-width: 100%;
}
</style>
