<template>
<Transition name="chat-scroll-to-bottom-fade">
  <button
    v-if="visible"
    class="chat-scroll-to-bottom"
    type="button"
    :aria-label="t('chatUi.scrollToLatest')"
    :title="t('chatUi.scrollToLatest')"
    @click="jump"
  >
    <Icon name="action.skip-down" :size="20" />
  </button>
</Transition>
</template>

<script lang="ts">
export const SCROLL_TO_BOTTOM_THRESHOLD = 240
</script>

<script setup lang="ts">
import Icon from '@/components/common/icons/Icon.vue'
import { useI18n } from 'vue-i18n'

defineProps<{ visible: boolean }>()
const emit = defineEmits<{ jump: [behavior: 'auto' | 'smooth'] }>()
function jump() {
  emit('jump', window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth')
}
const { t } = useI18n()
</script>

<style scoped>
.chat-scroll-to-bottom {
  --scroll-button-glass: color-mix(in srgb, var(--popup-surface-bg) 82%, transparent);
  position: absolute; left: 50%; bottom: 16px; z-index: 2;
  display: grid; place-items: center; width: 32px; height: 32px; padding: 0;
  border: 1px solid var(--popup-surface-border); border-radius: 50%;
  background: var(--scroll-button-glass); color: var(--action-primary);
  backdrop-filter: var(--popup-surface-blur);
  -webkit-backdrop-filter: var(--popup-surface-blur);
  box-shadow: var(--popup-surface-shadow); cursor: pointer;
  transform: translateX(-50%);
  transition: background-color var(--motion-hover-control) var(--motion-ease-standard), transform var(--motion-hover-control) var(--motion-ease-standard);
}
.chat-scroll-to-bottom:hover { background: color-mix(in srgb, var(--scroll-button-glass), var(--action-primary) 5%); }
.chat-scroll-to-bottom:active { transform: translate(-50%, 1px); }
.chat-scroll-to-bottom:focus-visible { outline: 2px solid var(--border-focus); outline-offset: 2px; }
.chat-scroll-to-bottom-fade-enter-active,
.chat-scroll-to-bottom-fade-leave-active { transition: opacity var(--motion-hover-control) var(--motion-ease-standard); }
.chat-scroll-to-bottom-fade-enter-from,
.chat-scroll-to-bottom-fade-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .chat-scroll-to-bottom, .chat-scroll-to-bottom-fade-enter-active, .chat-scroll-to-bottom-fade-leave-active {
    transition: none;
  }
}
</style>
