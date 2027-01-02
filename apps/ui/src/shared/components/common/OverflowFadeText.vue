<template>
  <span ref="container" class="overflow-fade-text" :class="{ 'is-overflowing': overflowing }">
    <span ref="content" class="content"><slot /></span>
  </span>
</template>

<script setup lang="ts">
import { ref, watchEffect } from 'vue'

const container = ref<HTMLElement | null>(null)
const content = ref<HTMLElement | null>(null)
const overflowing = ref(false)
watchEffect((onCleanup) => {
  const outer = container.value
  const inner = content.value
  if (!outer || !inner) return
  const update = () => { overflowing.value = outer.scrollWidth > outer.clientWidth }
  update()
  const observer = new ResizeObserver(update)
  observer.observe(outer)
  observer.observe(inner)
  onCleanup(() => observer.disconnect())
}, { flush: 'post' })
</script>

<style scoped>
.overflow-fade-text {
  display:block;
  min-width:0;
  white-space:nowrap;
  overflow:hidden;
  mask-image:linear-gradient(to right, #000 calc(100% - 1em), transparent);
  mask-repeat:no-repeat;
  mask-size:calc(100% + 1em) 100%;
  transition:mask-size var(--hover-motion-control);
}
.content { display:inline-block; }
.overflow-fade-text.is-overflowing { text-overflow:clip; mask-size:100% 100%; }
@media (prefers-reduced-motion:reduce) {
  .overflow-fade-text { transition:none; }
}
</style>
