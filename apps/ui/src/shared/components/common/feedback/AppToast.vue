<template>
  <Teleport to="body">
    <Transition name="app-toast">
      <div
        v-if="currentToast"
        :key="currentToast.id"
        class="app-toast"
        :class="`app-toast--${currentToast.kind}`"
        :role="currentToast.kind === 'error' ? 'alert' : 'status'"
        :aria-live="currentToast.kind === 'error' ? 'assertive' : 'polite'"
      >
        <span class="app-toast__message">{{ currentToast.message }}</span>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { listenForFormErrors } from '@/utils/formValidation'
import { useAppToast } from '@/composables/core/useAppToast'

const { currentToast, showAppError } = useAppToast()
let stopValidation: (() => void) | undefined
onMounted(() => { stopValidation = listenForFormErrors(showAppError) })
onUnmounted(() => stopValidation?.())
</script>

<style scoped>
.app-toast {
  position: fixed;
  z-index: 100000;
  left: 50%;
  top: 64px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: fit-content;
  max-width: min(440px, calc(100vw - 32px));
  padding: 9px 13px;
  border: 1px solid rgba(190, 95, 75, 0.3);
  border-radius: var(--radius-xs);
  background: rgba(255, 249, 247, 0.96);
  box-shadow: 0 8px 24px rgba(80, 50, 40, 0.14);
  color: #9a4739;
  font-size: var(--font-size-ui);
  line-height: 1.45;
  text-align: center;
  transform: translateX(-50%);
}

.app-toast__message { overflow-wrap: anywhere; white-space: pre-line; text-wrap: balance; }

.app-toast--success {
  border-color: rgba(78, 137, 104, 0.3);
  background: rgba(247, 253, 248, 0.96);
  box-shadow: 0 8px 24px rgba(55, 96, 67, 0.14);
  color: #397151;
}

.app-toast--info {
  border-color: rgba(0, 0, 0, 0.18);
  background: #fff;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
  color: #1a1a1a;
}

:global(html[data-theme='dark'] .app-toast--info) {
  border-color: rgba(255, 255, 255, 0.2);
  background: #1a1a1a;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.36);
  color: #fff;
}

.app-toast-enter-active,
.app-toast-leave-active { transition: opacity var(--toast-motion-duration), transform var(--toast-motion-duration); }
.app-toast-enter-from,
.app-toast-leave-to { opacity: 0; transform: translate(-50%, -8px); }
</style>
