<template>
  <div ref="tableHost" class="md-table-host">
    <div ref="root" class="md-view" :data-mermaid-ready="mermaidReady ? 'true' : 'false'" v-markdown-html="rendered" @click="copyCodeBlock" />
    <Teleport v-for="(slot, index) in drawings" :key="index" :to="slot.target">
      <ChatSvg :source="slot.source" :smart-alt="slot.smartAlt" :streaming="streamMotion" />
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import ChatSvg from './ChatSvg.vue'
import { useI18n } from 'vue-i18n'
import { showAppError } from '@/composables/core/useAppToast'
import { copyTextToClipboard } from '../chat/messages/copyTextToClipboard'
import { renderMarkdown, sanitizeHtml, sanitizeChatHtml } from '@/utils/markdown'
import { normalizeMarkdownMathSource, renderMarkdownMath } from '@/utils/chart/math'
import { cleanupMarkdownMermaid, createMermaidRenderLabels, renderMarkdownMermaid } from '@/utils/chart/mermaidRenderer'
import { createMarkdownTableViewport, wrapMarkdownTablesForScroll } from './markdownTableViewport'
import { createMarkdownStreamMotion } from './markdownStreamMotion'
import type { MarkdownMathLabels } from '@/utils/chart/math'

// 全站通用的 markdown 展示组件，统一 GuguChat 聊天 / 通知气泡 / 侧边栏通知中心的 md 输出样式。
// - text：原始 markdown 文本，用轻量 renderMarkdown 渲染；
// - html：已预渲染好的 HTML（如 GuguChat 的 hljs 代码高亮 / 流式渲染产物），优先使用。
// 字号用 em 相对父容器，各处只需在外层设 font-size，元素排版（间距/配色/代码块）保持一致。
const props = defineProps({
  text: { type: String, default: '' },
  html: { type: String, default: null },
  // 聊天路径保留本地文件定位片段，业务对象操作由智能视图生成。
  chat: { type: Boolean, default: false },
  // 由支持公式的展示入口显式开启。
  renderMath: { type: Boolean, default: false },
  streamMotion: { type: Boolean, default: false },
  preserveSmartBlocks: { type: Boolean, default: false },
})
const root = ref<HTMLElement | null>(null)
const tableHost = ref<HTMLElement | null>(null)
const mermaidReady = ref(false)
const { t, locale } = useI18n()
async function copyCodeBlock(event: MouseEvent): Promise<void> {
  if (!(event.target instanceof Element)) return
  const button = event.target.closest<HTMLButtonElement>('button.md-copy-btn')
  const code = button?.closest('.md-code-block')?.querySelector('pre > code')
  if (!button || !code || !root.value?.contains(code)) return
  event.preventDefault()
  if (!await copyTextToClipboard(code.textContent ?? '')) {
    showAppError(t('chatUi.copyFailed'))
    return
  }
  button.textContent = `${t('chatUi.copied')} ✓`
  setTimeout(() => { button.textContent = t('chatUi.copy') }, 1200)
}

function createMathLabels(): MarkdownMathLabels {
  return {
    copy: t('chatUi.copy'), copied: t('chatUi.copied'), downloadPng: t('mermaidUi.formulaDownload'),
    showSource: t('mermaidUi.formulaSource'), showRendered: t('mermaidUi.formulaRendered'),
    renderFailed: t('mermaidUi.formulaRenderFailed'),
  }
}
let themeObserver: MutationObserver | null = null
let renderGeneration = 0
let tableControls: ReturnType<typeof createMarkdownTableViewport> | undefined

function wrapMarkdownTables(): void {
  if (!root.value || !tableHost.value) return
  wrapMarkdownTablesForScroll(root.value)
  if (root.value.querySelector('.md-table-scroll > table')) {
    tableControls ??= createMarkdownTableViewport(tableHost.value, root.value)
    tableControls.refresh()
  } else {
    tableControls?.dispose()
    tableControls = undefined
  }
}

async function renderMermaidBlocks(): Promise<void> {
  const element = root.value
  if (!element) return
  const generation = ++renderGeneration
  mermaidReady.value = false
  try {
    await renderMarkdownMermaid(element, createMermaidRenderLabels(t), wrapMarkdownTables)
  } finally {
    if (generation === renderGeneration && element.isConnected) mermaidReady.value = true
  }
}
// html 预渲染 prop 同样不可信（来自后端/流式），也必须消毒——不能因「已是 HTML」就跳过
const rendered = computed(() =>
  props.html != null
    ? (props.chat ? sanitizeChatHtml(props.html) : sanitizeHtml(props.html))
    : renderMarkdown(props.renderMath ? normalizeMarkdownMathSource(props.text) : props.text))

// 用上一份已消毒的 HTML 快照做增量 patch：
// 1. preserveSmartBlocks：保留图表、输入框和展开区域的实时 DOM 状态；
// 2. streamMotion（流式回复）：保持已生成的段落、代码块、表格节点不被重建，支持边生成边选中与操作。
let previousMarkup: HTMLTemplateElement | undefined
function patchMarkdownChildren(live: Node, previous: Node, next: Node) {
  const oldChildren = [...previous.childNodes]
  const newChildren = [...next.childNodes]
  const liveChildren = [...live.childNodes]
  newChildren.forEach((child, index) => {
    const old = oldChildren[index]
    const current = liveChildren[index]
    if (!current) { live.appendChild(child.cloneNode(true)); return }
    if (old?.isEqualNode(child)) return
    if (old instanceof Text && child instanceof Text && current instanceof Text) {
      current.nodeValue = child.nodeValue
      return
    }
    if (old instanceof HTMLElement && child instanceof HTMLElement && current instanceof HTMLElement) {
      // wrapMarkdownTables() 会原地把 <table> 包在 .md-table-scroll 内；
      // 递归 patch 内部 <table> 即可保留外层滚动容器、hover 态与横向滚动位置。
      if (current.classList.contains('md-table-scroll') && child.tagName === 'TABLE' && old.tagName === 'TABLE') {
        const innerTable = current.querySelector(':scope > table')
        if (innerTable) {
          patchMarkdownChildren(innerTable, old, child)
          return
        }
      }
      if (current.tagName === child.tagName
        && !current.classList.contains('md-table-scroll')
        && !current.classList.contains('md-mermaid')
        && old.cloneNode().isEqualNode(child.cloneNode())) {
        patchMarkdownChildren(current, old, child)
        return
      }
    }
    live.replaceChild(child.cloneNode(true), current)
  })
  liveChildren.slice(newChildren.length).forEach(child => live.removeChild(child))
}

const updateStreamMotion = createMarkdownStreamMotion()
let clearStreamMotion: (() => void) | undefined

const drawings = shallowRef<{ target: HTMLElement; source: string; smartAlt?: string }[]>([])
function syncDrawings(element: HTMLElement) {
  if (!props.chat) return
  const slots = element.querySelectorAll<HTMLElement>('.md-svg-slot > span:last-child')
  if (!slots.length && !drawings.value.length) return
  drawings.value = Array.from(slots, target => ({
    target, source: target.previousElementSibling?.textContent ?? '',
    smartAlt: target.closest<HTMLElement>('.smart-vector')?.dataset.smartAlt,
  }))
}

const vMarkdownHtml = {
  mounted(element: HTMLElement, { value }: { value: string }) {
    updateMarkup(element, value)
    syncDrawings(element)
    if (props.streamMotion) clearStreamMotion = updateStreamMotion(element, true)
  },
  updated(element: HTMLElement, { value, oldValue }: { value: string; oldValue: string }) {
    if (value === oldValue) return
    clearStreamMotion?.()
    clearStreamMotion = undefined
    updateMarkup(element, value)
    syncDrawings(element)
    wrapMarkdownTables()
    // 在本次 DOM 写入后附加动画，避免指令随后替换刚创建的动画节点。
    if (props.streamMotion) clearStreamMotion = updateStreamMotion(element, true)
  },
}
function updateMarkup(element: HTMLElement, value: string) {
  if (!props.preserveSmartBlocks && !props.streamMotion) {
    element.innerHTML = value
    previousMarkup = undefined
    return
  }
  const next = document.createElement('template')
  next.innerHTML = value
  if (previousMarkup) patchMarkdownChildren(element, previousMarkup.content, next.content)
  else element.replaceChildren(next.content.cloneNode(true))
  previousMarkup = next
}

watch(() => props.streamMotion, (active) => {
  if (!active && root.value) {
    clearStreamMotion?.()
    clearStreamMotion = undefined
    updateStreamMotion(root.value, false)
  }
}, { flush: 'post' })

watch([rendered, locale, () => props.renderMath, () => props.streamMotion], async () => {
  if (props.renderMath) await renderMarkdownMath(root.value, createMathLabels())
  await renderMermaidBlocks()
}, { flush: 'post' })

onMounted(() => {
  wrapMarkdownTables()
  if (props.streamMotion && root.value) clearStreamMotion = updateStreamMotion(root.value, true)
  if (props.renderMath) renderMarkdownMath(root.value, createMathLabels())
  renderMermaidBlocks()
  themeObserver = new MutationObserver(() => renderMermaidBlocks())
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-family'] })
})

onBeforeUnmount(() => {
  renderGeneration++
  tableControls?.dispose()
  themeObserver?.disconnect()
  themeObserver = null
  cleanupMarkdownMermaid(root.value)
})
</script>

<style scoped>
.md-table-host { position: relative; min-width: 0; }
/* 字号 / 行高 / 换行 / 标题 / 加粗 / 表格 / 语法高亮由 components/markdown.css 契约层提供。
   本文件只留契约未覆盖的间距、列表、引用、代码块与图表几何。 */
.md-view :deep(> :first-child) { margin-top: 0; }
.md-view :deep(> :last-child)  { margin-bottom: 0; }

.md-view :deep(p) { margin: 0 0 7px; }

.md-view :deep(h1), .md-view :deep(h2), .md-view :deep(h3),
.md-view :deep(h4), .md-view :deep(h5), .md-view :deep(h6) { margin: 9px 0 5px; }

.md-view :deep(del) { text-decoration: line-through; opacity: 0.6; }

.md-view :deep(ul), .md-view :deep(ol) { margin: 4px 0 7px; padding-left: 18px; }
.md-view :deep(ul) { list-style: disc; }
.md-view :deep(ol) { list-style: decimal; }
.md-view :deep(li) { margin: 3px 0; display: list-item; }
.md-view :deep(li > p) { margin: 0; }
.md-view :deep(li > ul), .md-view :deep(li > ol) { margin: 2px 0; }

.md-view :deep(.md-table-scroll) {
  max-width: 100%;
  margin: 7px 0;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-inline: contain;
}
.md-view :deep(.md-table-scroll > table) { margin: 0; }

.md-view :deep(blockquote) {
  margin: 7px 0; padding: 2px 0 2px 10px;
  border-left: 2.5px solid var(--color-primary); color: var(--text-secondary);
}
.md-view :deep(blockquote > :first-child) { margin-top: 0; }
.md-view :deep(blockquote > :last-child) { margin-bottom: 0; }
.md-view :deep(hr) { border: none; border-top: 1px solid var(--content-divider); margin: 9px 0; }

.md-view :deep(table) { margin: 7px 0; }
.md-view :deep(th), .md-view :deep(td) { padding: 4px 7px; }

.md-view :deep(img) { max-width: 100%; max-height: 240px; border-radius: 8px; object-fit: contain; display: block; margin: 4px 0; }

/* 代码块：GuguChat 的 hljs 渲染产物（.md-code-block + 头部语言标签 + 复制按钮 + token 配色）。
   轻量 renderMarkdown 产出的是裸 <pre><code>，由下面的 pre 兜底样式接管。 */
.md-view :deep(pre) { margin: 7px 0; padding: 9px 12px; overflow-x: auto; background: rgba(20,22,40,0.05); border-radius: 8px; }
.md-view :deep(pre code) { font-family: var(--font-mono, var(--font-family-mono)); background: none; color: var(--text-primary); padding: 0; border-radius: 0; font-size: 0.9em; }
.md-view :deep(.md-mermaid) {
  width: 100%; margin: 9px 0; padding: 10px; box-sizing: border-box;
  overflow-x: auto; border: 1px solid var(--border-default);
  border-radius: 8px; background: var(--surface-card-solid); user-select: none;
}
.md-view :deep(.md-mermaid svg) { display: block; max-width: 100%; height: auto; margin: 0 auto; }
.md-view :deep(.md-mermaid) { position: relative; cursor: default; touch-action: none; }
.md-view :deep(.md-mermaid-dragging) { cursor: grabbing; }
.md-view :deep(.md-mermaid-error) {
  white-space: pre-wrap; color: var(--text-secondary); font-family: var(--font-family-mono, monospace);
}
.md-view :deep(.md-code-block) { margin: 8px 0; border: 1px solid color-mix(in srgb, var(--action-primary) 22%, transparent); border-radius: 8px; overflow: hidden; background: transparent; font-size: 0.9em; }
.md-view :deep(.md-code-block pre) { margin: 0; background: none; border-radius: 0; }
.md-view :deep(.md-code-header) { display: flex; align-items: center; justify-content: space-between; min-height: 28px; box-sizing: border-box; padding: 5px 12px; background: color-mix(in srgb, var(--action-primary) 10%, transparent); border-bottom: 1px solid color-mix(in srgb, var(--action-primary) 16%, transparent); }
html[data-theme='dark'] .md-view:deep(.md-code-header) { background: rgba(255,255,255,0.05); border-bottom-color: rgba(255,255,255,0.09); }
html[data-theme='dark'] .md-view:deep(.md-code-block) { border-color: rgba(255,255,255,0.12); }
.md-view :deep(.md-code-lang) { margin-right: auto; font-size: var(--font-size-xs); font-weight: var(--font-weight-semibold); color: var(--color-primary); opacity: 0.85; text-transform: lowercase; letter-spacing: 0.04em; }
.md-view :deep(.md-copy-btn) { font-size: var(--font-size-xs); font-weight: var(--font-weight-semibold); color: var(--color-primary); background: none; border: none; cursor: pointer; padding: 0; opacity: 0.7; transition: opacity 0.15s; }
.md-view :deep(.md-copy-btn:hover) { opacity: 1; }
/* Diff/patch 保持整行淡底色，长行横向滚动时底色也覆盖完整代码宽度。 */
.md-view :deep(pre:has(> code:is(.language-diff, .language-patch))) {
  background: var(--diff-code-bg);
}
.md-view :deep(code:is(.language-diff, .language-patch)) {
  display: block; width: max-content; min-width: 100%;
}
.md-view :deep(code:is(.language-diff, .language-patch) :is(.hljs-addition, .hljs-deletion)) {
  display: inline-block; min-width: 100%; box-sizing: border-box;
}
.md-view :deep(code:is(.language-diff, .language-patch) .hljs-addition) {
  color: var(--diff-addition-fg); background: var(--diff-addition-bg);
}
.md-view :deep(code:is(.language-diff, .language-patch) .hljs-deletion) {
  color: var(--diff-deletion-fg); background: var(--diff-deletion-bg);
}
</style>
