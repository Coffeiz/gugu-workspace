<template>
  <Teleport to="body">
    <Transition name="plb-fade">
      <div
        v-if="show"
        class="plb-backdrop"
        role="dialog"
        aria-modal="true"
        :aria-label="ariaLabel"
        @click.self="emit('close')"
        @mousedown.stop
      >
        <div class="plb-stage" @click.stop>
          <slot />

          <button
            v-if="showNav"
            type="button"
            class="plb-nav plb-nav--prev"
            :disabled="!hasPrev"
            :aria-label="prevLabel"
            :title="prevLabel"
            @click.stop="emit('prev')"
          >
            <Icon name="action.chevron-back" :size="18" />
          </button>
          <button
            v-if="showNav"
            type="button"
            class="plb-nav plb-nav--next"
            :disabled="!hasNext"
            :aria-label="nextLabel"
            :title="nextLabel"
            @click.stop="emit('next')"
          >
            <Icon name="action.chevron-next" :size="18" />
          </button>

          <div class="plb-toolbar" @click.stop>
            <slot name="toolbar" />
            <CloseButton v-if="showClose" :title="closeLabel" @click="emit('close')" />
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue'
import CloseButton from '@/components/common/overlays/CloseButton.vue'
import Icon from '@/components/common/icons/Icon.vue'
import './previewLightbox.css'

const props = defineProps({
  show: { type: Boolean, default: false },
  ariaLabel: { type: String, default: '' },
  hasPrev: { type: Boolean, default: false },
  hasNext: { type: Boolean, default: false },
  showNav: { type: Boolean, default: false },
  showClose: { type: Boolean, default: true },
  prevLabel: { type: String, default: 'Previous' },
  nextLabel: { type: String, default: 'Next' },
  closeLabel: { type: String, default: 'Close' },
})

const emit = defineEmits<{
  close: []
  prev: []
  next: []
}>()

const active = computed(() => props.show)

function onKeydown(event: KeyboardEvent) {
  if (!active.value) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    emit('close')
  } else if (props.showNav && event.key === 'ArrowLeft' && props.hasPrev) {
    event.preventDefault()
    emit('prev')
  } else if (props.showNav && event.key === 'ArrowRight' && props.hasNext) {
    event.preventDefault()
    emit('next')
  }
}

watch(active, (visible) => {
  if (visible) document.addEventListener('keydown', onKeydown, true)
  else document.removeEventListener('keydown', onKeydown, true)
}, { immediate: true })

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown, true)
})
</script>
