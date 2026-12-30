<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { RemoteAccountState } from '@gugu/auth/contracts'
import CloseButton from '@/components/common/overlays/CloseButton.vue'
import RemoteAccountPane from './index.vue'

const emit = defineEmits<{ close: []; signedIn: [account: RemoteAccountState] }>()
const registering = ref(false)
const { t } = useI18n()
</script>

<template>
  <div class="sidebar-login" role="dialog" aria-modal="true" aria-labelledby="sidebar-login-title">
    <header>
      <h2 id="sidebar-login-title">{{ t(registering ? 'auth.register' : 'auth.login') }}</h2>
      <CloseButton @click="emit('close')" />
    </header>
    <RemoteAccountPane v-model:registering="registering" in-dialog @signed-in="emit('signedIn', $event)" />
  </div>
</template>

<style scoped>
.sidebar-login { --card-actions-inset: var(--card-close-inset); padding: var(--card-actions-inset) var(--card-actions-inset) 0; }
.sidebar-login header { display: flex; align-items: center; justify-content: space-between; gap: var(--space-sm); margin-bottom: var(--space-md); }
.sidebar-login h2 { margin: 0; font-size: var(--font-size-lg); }
</style>
