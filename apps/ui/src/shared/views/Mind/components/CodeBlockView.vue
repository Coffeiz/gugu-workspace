<!-- 代码块的自定义 NodeView：@tiptap/extension-code-block-lowlight 本身只挂语法高亮的
     decoration，不显示语言名——纯靠颜色猜不出自动识别到底生没生效。这里按共享的代码块契约
     （见 components/markdown.css 的 .md-code-block）渲染头部语言标签和复制按钮，跟只读预览
     （mdToPreviewHtml 输出同一套类名）视觉保持一致；语言名用 lowlight 实时计算，和 decoration
     插件各算一遍——代码块内容短、算得快，为了不碰插件内部状态，这个重复可以接受。
     复制按钮放在 NodeViewContent 之外并标 contenteditable="false"，不进入 ProseMirror 文档，
     复制内容只读 node.textContent，不会把语言标签/按钮文案带进剪贴板。 -->
<template>
  <NodeViewWrapper class="md-code-block">
    <div class="md-code-header" contenteditable="false">
      <span class="md-code-lang">{{ displayLang }}</span>
      <button class="md-copy-btn" type="button" contenteditable="false"
              @mousedown.prevent @click.prevent.stop="copyCode">{{ copyLabel }}</button>
    </div>
    <pre><NodeViewContent as="code" /></pre>
  </NodeViewWrapper>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { NodeViewContent, NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3'
import { useI18n } from 'vue-i18n'
import { resolveCodeLanguage } from '@/composables/mind/useMindEditor'
import { copyCodeBlockText } from '@/components/common/content/markdownCodeBlock'

const props = defineProps(nodeViewProps)
const { t } = useI18n()
const displayLang = computed(() => resolveCodeLanguage(props.node.attrs.language, props.node.textContent))

const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | null = null
const copyLabel = computed(() => copied.value ? `${t('chatUi.copied')} ✓` : t('chatUi.copy'))

async function copyCode(): Promise<void> {
  if (!await copyCodeBlockText(props.node.textContent, { copyFailed: t('chatUi.copyFailed') })) return
  copied.value = true
  if (copiedTimer) clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => { copied.value = false; copiedTimer = null }, 1200)
}
onBeforeUnmount(() => { if (copiedTimer) clearTimeout(copiedTimer) })
</script>
