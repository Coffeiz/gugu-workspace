<script setup lang="ts">
import { defineAsyncComponent, ref } from 'vue'
import SkeletonGate from '@/components/common/feedback/skeleton/SkeletonGate.vue'
import MailRouteSkeleton from '@/views/Mail/MailRouteSkeleton.vue'
import type { NativeDriver } from './types'

defineProps<{ targetSession?: number }>()
const emit = defineEmits<{ navigated: [number]; settings: [NativeDriver] }>()
const AgentWorkspace = defineAsyncComponent(() => import('./index.vue'))
// 模块下载和首批会话共用一次等待，缓存激活和后台刷新不重置外壳。
const ready = ref(false)
</script>

<template>
  <SkeletonGate v-if="!ready" preserve-shell>
    <MailRouteSkeleton aria-hidden="true" />
  </SkeletonGate>
  <AgentWorkspace :target-session="targetSession" @ready="ready = true"
    @navigated="emit('navigated', $event)" @settings="emit('settings', $event)" />
</template>
