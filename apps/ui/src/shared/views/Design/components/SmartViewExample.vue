<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import GuguChatCitations from '@/components/common/gugu-chat/messages/GuguChatCitations.vue'
import { renderMd } from '@/components/common/gugu-chat/messages/markdown'

const props = defineProps<{ title:string; body:string; resizable?:boolean }>()
const text = computed(()=>['```gugu-ui',props.body.trim(),'```'].join('\n'))
const html = computed(()=>renderMd(text.value))
const narrow = ref(false)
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
  <article :class="{ narrow }">
    <div class="bar">
      <h2>{{ title }}</h2>
      <button v-if="resizable" :aria-pressed="narrow" @click="narrow=!narrow">{{ narrow?'还原宽度':'窄窗' }}</button>
      <button v-if="raw" @click="copy">{{ copied?'已复制':'复制' }}</button>
      <button :aria-expanded="raw" @click="raw=!raw">{{ raw?'收起原文':'查看原文' }}</button>
    </div>
    <pre v-if="raw">{{ text }}</pre>
    <div class="sample">
      <GuguChatCitations :text="text" :html="html" :presenting="false" />
    </div>
  </article>
</template>

<style scoped>
article { min-width:0; max-width:1200px; margin:0 auto var(--space-xl); scroll-margin-top:90px }
article.narrow { max-width:360px }
.bar { display:flex; align-items:center; flex-wrap:wrap; gap:var(--space-sm); margin-bottom:var(--space-sm) }
h2 { margin:0 auto 0 0; font-size:var(--font-size-lg) }
button { cursor:pointer; font-size:var(--font-size-ui); border-radius:var(--radius-sm); color:var(--content-secondary); background:transparent; padding:var(--space-xs) var(--space-sm); border:1px solid var(--border-default) }
button:hover,button[aria-pressed=true],button[aria-expanded=true] { background:var(--surface-soft-hover); color:var(--content-primary) }
pre,.sample { background:var(--gugu-chat-assistant-bg); border:1px solid var(--border-default); border-radius:var(--radius-md); padding:var(--space-md) }
pre { white-space:pre-wrap; overflow-wrap:anywhere; max-height:50vh; overflow:auto; user-select:text; margin:0 0 var(--space-sm); font:var(--font-size-ui)/1.6 monospace }
.sample { container-type:inline-size }
.sample :deep(.msg-bubble) { width:100%; min-width:0 }
</style>
