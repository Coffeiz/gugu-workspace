<template>
  <div ref="root" :style="{ paddingTop: start * height + 'px', paddingBottom: Math.max(0, items.length - end) * height + 'px' }">
    <div v-for="(item, i) in items.slice(start, end)" :key="start + i" :style="{ height: height + 'px' }">
      <slot :item="item" :index="start + i" />
    </div>
  </div>
</template>

<script setup lang="ts" generic="T">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps<{ items: T[]; height: number; active?: number; resetKey?: string | number; rowKey?: (item: T) => string }>()
const root = ref<HTMLElement>()
const start = ref(0)
const count = ref(40)
const end = computed(() => start.value + count.value)
let viewport: HTMLElement | null = null
let resize: ResizeObserver | undefined

function measure() {
  if (!root.value || !viewport) return
  const offset = viewport.scrollTop - root.value.offsetTop
  start.value = Math.min(props.items.length, Math.max(0, Math.floor(offset / props.height) - 6))
  count.value = Math.ceil(viewport.clientHeight / props.height) + 14
}

onMounted(() => {
  viewport = root.value?.closest('[data-search-scroll]') ?? null
  if (!viewport) return
  viewport.addEventListener('scroll', measure, { passive: true })
  if (typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver(measure)
    resize.observe(viewport)
  }
  measure()
})
onBeforeUnmount(() => {
  viewport?.removeEventListener('scroll', measure)
  resize?.disconnect()
})
watch([() => props.resetKey, () => props.items, () => props.items.length, () => props.active],
  ([query, rows, length, active], [oldQuery, previous, , oldActive]) => {
    if (!viewport || !root.value) return
    const key = props.rowKey
    if (query !== oldQuery || !length) viewport.scrollTop = 0
    else if (key && rows !== previous && viewport.scrollTop > 0) {
      // 新分组插到文件前面时，让用户正在看的那一行留在原处。
      const first = Math.max(0, Math.floor((viewport.scrollTop - root.value.offsetTop) / props.height))
      const anchor = previous[first]
      if (anchor !== undefined && (rows[first] === undefined || key(rows[first]) !== key(anchor))) {
        const id = key(anchor)
        const next = rows.findIndex(row => key(row) === id)
        if (next >= 0) viewport.scrollTop += (next - first) * props.height
      }
    }
    // 批次合并导致同一选中项换行时，不当作键盘导航。
    if (active !== undefined && active !== oldActive && rows[active] !== undefined &&
        !(key && oldActive !== undefined && previous[oldActive] !== undefined && key(rows[active]) === key(previous[oldActive]))) {
      const top = root.value.offsetTop + active * props.height - viewport.scrollTop
      if (top < 0) viewport.scrollTop += top
      else if (top + props.height > viewport.clientHeight) viewport.scrollTop += top + props.height - viewport.clientHeight
    }
    measure()
  }, { flush: 'post' })
</script>
