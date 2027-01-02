<script setup lang="ts">
import ActionButton from '@/components/common/controls/ActionButton.vue'
import { computed, onBeforeUnmount, ref } from 'vue'
import GuguChatCitations from '@/components/common/chat/messages/GuguChatCitations.vue'
import { renderMd } from '@/components/common/chat/messages/markdown'

const props = defineProps<{ title:string; body:string }>()
const text = computed(()=>['```gugu-ui',props.body.trim(),'```'].join('\n'))
const html = computed(()=>renderMd(text.value))
const raw = ref(false)
const copied = ref(false)
let reset: ReturnType<typeof setTimeout> | undefined
async function copy() {
  await navigator.clipboard.writeText(text.value)
  copied.value = true
  clearTimeout(reset)
  reset = setTimeout(()=>{ copied.value = false },1600)
}
onBeforeUnmount(()=>clearTimeout(reset))
</script>

<template>
  <article>
    <div class="bar">
      <h2>{{ title }}</h2>
      <slot name="actions" />
      <ActionButton v-if="raw" fit size="sm" variant="secondary" @click="copy">{{ copied?'已复制':'复制' }}</ActionButton>
      <ActionButton fit size="sm" variant="secondary" :aria-expanded="raw" @click="raw=!raw">{{ raw?'收起原文':'查看原文' }}</ActionButton>
    </div>
    <pre v-if="raw">{{ text }}</pre>
    <div class="sample">
      <GuguChatCitations :text="text" :html="html" :presenting="false" />
    </div>
  </article>
</template>

<style scoped>
article { min-width:0; background:var(--gugu-chat-assistant-bg); border:1px solid var(--border-default); border-radius:var(--radius-lg); overflow:clip }
.sample { padding:var(--space-lg); container-type:inline-size }
.sample :deep(.msg-bubble) { width:100%; min-width:0 }

.bar { display:flex; align-items:center; flex-wrap:wrap; gap:var(--space-sm); padding:var(--space-sm) var(--space-lg); border-bottom:1px solid var(--content-divider) }
h2 { margin:0 auto 0 0; font-size:var(--font-size-ui); color:var(--content-secondary); font-weight:var(--font-weight-medium) }
pre { box-sizing:border-box;  background:var(--surface-card-solid); border:1px solid var(--border-default); border-radius:var(--radius-md); padding:var(--space-md); white-space:pre-wrap; overflow-wrap:anywhere; max-height:50vh; overflow:auto; user-select:text; margin:var(--space-md); font:var(--font-size-ui)/1.6 var(--font-mono) }
</style>
