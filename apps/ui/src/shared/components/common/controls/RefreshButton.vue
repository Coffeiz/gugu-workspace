<template>
  <ActionButton icon-only variant="glass" :size="size"
    class="icon-btn"
    :class="{ spinning: loading || spinning }"
    :disabled="disabled || loading"
    :title="title"
    :aria-label="ariaLabel || title"
    type="button"
    @click="handleClick"
  >
    <Icon name="action.refresh" size="sm" />
  </ActionButton>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import ActionButton from './ActionButton.vue'
import Icon from '@/components/common/icons/Icon.vue'

withDefaults(defineProps<{
  size?: 'sm' | 'md'
  title: string
  ariaLabel?: string
  loading?: boolean
  disabled?: boolean
}>(), { loading: false, disabled: false })

const emit = defineEmits<{ click: [] }>()
const spinning = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

function handleClick() {
  spinning.value = true
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { spinning.value = false }, 550)
  emit('click')
}

onBeforeUnmount(() => { if (timer) clearTimeout(timer) })
</script>

<style scoped>
.icon-btn.spinning :deep(svg) {
  animation: refresh-button-spin 0.5s ease-out;
  transform-box: fill-box; transform-origin: center;
}
@keyframes refresh-button-spin { to { transform: rotate(360deg); } }
</style>
