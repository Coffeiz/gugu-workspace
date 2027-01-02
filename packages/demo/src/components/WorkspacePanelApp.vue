<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { provideMailInboxStatus } from '@/views/Mail/useMailInboxStatus'
import { runtime } from '@/interaction/runtime'
import { provideRuntime } from '@/interaction/runtime/vue'
import WorkspacePanel from './WorkspacePanel.vue'
import MobileCanvasPreview from './MobileCanvasPreview.vue'

// 画布视图依赖交互运行时与邮箱状态注入，单独挂载面板时也要提供。
provideMailInboxStatus()
provideRuntime(runtime)

// demo：演示面板放开合成事件，供拖拽演示驱动真实的交互运行时。
const { demo } = defineProps<{ demo?: boolean }>()
const route = useRoute()
const panel = ref<HTMLElement | null>(null)
const compactCanvas = ref(false)
let resize: ResizeObserver | undefined

onMounted(() => {
  const element = panel.value
  if (!element || route.name !== 'canvases') return
  // The three-column fixture needs room for the cards, links and side controls.
  const updateLayout = () => { compactCanvas.value = element.clientWidth < 880 }
  updateLayout()
  resize = new ResizeObserver(updateLayout)
  resize.observe(element)
})
onBeforeUnmount(() => resize?.disconnect())
</script>

<template>
  <div ref="panel" class="workspace-panel-app">
    <MobileCanvasPreview v-if="compactCanvas && route.name === 'canvases'" />
    <WorkspacePanel v-else readonly :demo="demo" />
  </div>
</template>

<style scoped>
.workspace-panel-app {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}
</style>
