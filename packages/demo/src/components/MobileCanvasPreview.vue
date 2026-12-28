<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import MindCanvas from '@/views/Mind/components/MindCanvas.vue'
import { mobileCanvasPreview } from '../fixtures/workspaceFixtures'

const viewport = ref<HTMLElement | null>(null)
const canvas = ref<InstanceType<typeof MindCanvas> | null>(null)
const { items, relations, anchors } = mobileCanvasPreview()
const contentWidth = Math.max(...items.map(item => item.x + (item.w ?? 0)))
const contentHeight = Math.max(...items.map(item => item.y + (item.h ?? 0)))
let resize: ResizeObserver | undefined

onMounted(() => {
  const el = viewport.value
  if (!el) return
  const fit = () => {
    const view = canvas.value
    if (!view || !el.clientWidth || !el.clientHeight) return
    const inset = Number.parseFloat(getComputedStyle(el).getPropertyValue('--space-lg')) || 16
    const width = el.clientWidth - 2 * inset
    const height = el.clientHeight - 2 * inset
    if (width <= 0 || height <= 0) return
    view.camera.scale = Math.min(width / contentWidth, height / contentHeight)
    view.centerOn(contentWidth / 2, contentHeight / 2)
  }
  fit()
  resize = new ResizeObserver(fit)
  resize.observe(el)
})
onBeforeUnmount(() => resize?.disconnect())
</script>

<template>
  <div ref="viewport" class="mobile-canvas-preview">
    <MindCanvas ref="canvas" :items="items" :relations="relations" :relation-anchors="anchors" />
  </div>
</template>

<style scoped>
.mobile-canvas-preview {
  position: relative;
  flex: 1;
  min-height: 0;
  --mind-canvas-bg: var(--glass-card-background);
}
.mobile-canvas-preview :deep(.mind-canvas) { position: absolute; }
</style>
