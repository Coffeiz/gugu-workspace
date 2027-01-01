<template>
  <div ref="messageContent" class="chat-assistant-content"
    @pointerover="onHover" @pointerout="onPointerOut" @focusin="onFocus" @focusout="scheduleClose" @click="onMessageClick"
    @input="onSmartInput" @load.capture="showLoadedImage">
    <div class="msg-bubble md-body">
      <div v-for="(block, index) in blocks" :key="index" class="chat-assistant-block">
        <MarkdownView :html="block.html" chat :preserve-smart-blocks="block.smart"
          :stream-motion="presenting && !block.smart"
          :render-math="!block.smart" />
      </div>
    </div>
  </div>
  <ShellTargetDialog v-if="shellCommand" :command="shellCommand.command" :anchor="shellCommand.anchor" @close="shellCommand = undefined" />
  <Teleport to="body">
    <Transition name="citation-preview">
      <aside v-if="active && source" ref="card" class="chat-citation-preview" role="dialog" :aria-label="t('chatUi.citationPreview')"
        tabindex="-1" :style="{ ...position, zIndex: previewZ }" @pointerenter="cancelClose" @pointerleave="scheduleClose"
        @focusin="cancelClose" @focusout="scheduleClose" @keydown.left.prevent="step(-1)" @keydown.right.prevent="step(1)">
        <div v-if="active.sources.length > 1" class="citation-controls">
          <button type="button" :aria-label="t('chatUi.citationPrevious')" :disabled="index === 0" @click="step(-1)">←</button>
          <button type="button" :aria-label="t('chatUi.citationNext')" :disabled="index === active.sources.length - 1" @click="step(1)">→</button>
          <span>{{ index + 1 }} / {{ active.sources.length }}</span>
        </div>
        <div class="citation-site">
          <span class="chat-source-icon" aria-hidden="true">
            <img v-if="source.icon" :key="source.icon" :src="source.icon" alt="" referrerpolicy="no-referrer"
              decoding="async" @load="showLoadedImage" />
          </span>
          <span v-if="citationTitle">{{ source.site }}</span>
          <a v-else :href="source.url" target="_blank" rel="noopener noreferrer">{{ source.site }}</a>
        </div>
        <a v-if="citationTitle" :href="source.url" target="_blank" rel="noopener noreferrer">{{ citationTitle }}</a>
        <div class="citation-url">
          <a :href="source.url" target="_blank" rel="noopener noreferrer" :title="source.url">{{ source.url }}</a>
          <CopyButton :key="source.url" :text="source.url" :title="t('chatUi.copy')" />
        </div>
        <p v-if="source.summary">{{ source.summary }}</p>
        <div v-if="source.date" class="citation-date">{{ source.date }}</div>
      </aside>
    </Transition>
  </Teleport>
  <Teleport v-for="slot in objectSlots" :key="slot.key" :to="slot.target">
    <SmartObjects :cover-alt="slot.target.dataset.smartAlt" :block="slot.block" :pool="pool" />
  </Teleport>
</template>

<script setup lang="ts">
import { useShellButtons } from '@/views/Terminals/useShellButtons'
import { computed, defineAsyncComponent, h, nextTick, onBeforeUnmount, onMounted, onUpdated, ref, render, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { nextZ, registerPopover } from '@/composables/core/windowz'
import MarkdownView from '@/components/common/content/MarkdownView.vue'
import { decorateChatSources, type ChatSource } from '../sessions/chatSources'
import CopyButton from '@/components/common/controls/CopyButton.vue'
import { useCitationSiteNames } from './useCitationSiteNames'
import Icon from '@/components/common/icons/Icon.vue'
import FlipChevron from '@/components/common/controls/FlipChevron.vue'
import { isRemixIconName, loadSmartRemixIcon, smartViewIcons } from './smart/smartIcons'
import { updateListCount, updateSmartViewControl } from './smart/chatSmartLayout'
import { handleSmartInteractiveClick, selectSmartViewOption } from './smart/chatSmartInteractive'

import { applySmartColors } from './smart/smartColors'
import { createObjectPool } from './smart/objectData'
import { PhMapPin, PhTrendUp } from '@phosphor-icons/vue'
import { observeSmartLayout } from './smart/layout/observe'
import SmartObjects from './smart/SmartObjects.vue'
import { parseObjectBlock, type ObjectBlock } from './smart/objectBlock'

const props = defineProps<{ html: string; streamBlocks?: readonly string[]; text: string; presenting: boolean; sources?: readonly ChatSource[] }>()
const emit = defineEmits<{ 'body-click': [event: MouseEvent] }>()
function onMessageClick(event: MouseEvent) {
  if (selectSmartViewOption(event.target) || handleSmartInteractiveClick(event.target)) return
  onClick(event)
  emit('body-click', event)
}
const { t } = useI18n()
function showLoadedImage(event: Event) {
  const image = event.target
  if (image instanceof HTMLImageElement && image.parentElement?.classList.contains('chat-source-icon')) image.classList.add('is-loaded')
}
const decorated = computed(() => {
  const html = props.html
  // 生成时先占好胶囊和脚注的位置，保留普通正文的流式渲染，收尾才加载站点信息。
  if (props.presenting) {
    return html.includes('chat-smart-layout-view') && /<a\s|\[\^\d/u.test(html)
      ? decorateChatSources(html, props.sources ?? [], { streamingSmart: true })
      : { html, groups: [] }
  }
  return (props.sources?.length || /(?:来源|出处|参考链接|参考资料|Sources?|\[\^\d|<a\s)/iu.test(html))
    ? decorateChatSources(html, props.sources ?? [])
    : { html, groups: [] }
})
const siteNames = useCitationSiteNames(() => props.presenting ? [] : decorated.value.groups.flat())

function siteName(item: ChatSource) {
  return item.needsSiteName ? siteNames.value.get(new URL(item.url).origin) ?? item.site : item.site
}

const blocks = computed(() => {
  const { html } = decorated.value
  const original: { html: string; smart: boolean }[] = [{ html, smart: false }]
  if (!html.includes('chat-smart-view')) {
    if (props.presenting && props.streamBlocks && props.streamBlocks.length > 1)
      return props.streamBlocks.map(html => ({ html, smart: false }))
    return original
  }
  const content = document.createElement('template')
  content.innerHTML = html
  const result: typeof original = []
  const prose = document.createElement('template')
  function flushProse() {
    const html = prose.innerHTML.trim()
    if (html) result.push({ html, smart: false })
    prose.content.replaceChildren()
  }
  for (const node of [...content.content.childNodes]) {
    if (node instanceof HTMLElement && node.matches('section.chat-smart-view')) {
      flushProse()
      result.push({ html: node.outerHTML, smart: true })
    } else {
      prose.content.appendChild(node)
    }
  }
  flushProse()
  return result.some(block => block.smart) ? result : original
})

const messageContent = ref<HTMLElement>()
// MarkdownView 在子组件的指令钩子中写入 HTML。父级 post watcher 可能先于指令执行，
// 因此等子树完成更新后再发布本轮挂载点；Teleport 自身更新不会改变 blocks。
const renderedBlocks = shallowRef<typeof blocks.value>()
const ShellTargetDialog = defineAsyncComponent(() => import('@/views/Terminals/components/ShellTargetDialog.vue'))
const shellCommand = useShellButtons(messageContent, renderedBlocks, props)
function publishMarkup() { renderedBlocks.value = blocks.value }
onMounted(publishMarkup)
onUpdated(publishMarkup)

// 站点名晚于正文返回，只更新裸链接文字，保留已聚焦的胶囊和智能视图。
watch([renderedBlocks, siteNames], () => {
  if (!siteNames.value.size) return
  for (const anchor of messageContent.value?.querySelectorAll<HTMLAnchorElement>('a.chat-source-pill[data-chat-source]') ?? []) {
    const item = decorated.value.groups[Number(anchor.dataset.chatSource)]?.[0]
    const label = anchor.querySelector('.chat-source-title.is-site-name')
    if (!item || !label) continue
    const name = siteName(item)
    if (label.textContent !== name) label.textContent = name
  }
}, { flush: 'post' })

const pool = createObjectPool()
type ObjectSlot = { key: number; target: HTMLElement; block: ObjectBlock }
const objectSlots = shallowRef<ObjectSlot[]>([])
let sequence = 0
// MarkdownView 保留未变化的 DOM，流式追加时按挂载点复用组件。
watch(renderedBlocks, (_, __, onCleanup) => {
  const old = new Map(objectSlots.value.map(slot => [slot.target, slot]))
  const next: ObjectSlot[] = []
  let count = 0
  for (const target of messageContent.value?.querySelectorAll<HTMLElement>('.chat-smart-layout-view [data-smart-objects]') ?? []) {
    try {
      const block = parseObjectBlock(JSON.parse(target.dataset.smartObjects!))
      count += block.refs.length
      if (count > 30) throw new Error()
      next.push(old.get(target) ?? { key: ++sequence, target, block })
    } catch { target.textContent = t('smartView.unavailable') }
  }
  if (old.size || next.length) objectSlots.value = next
  if (messageContent.value) onCleanup(observeSmartLayout(messageContent.value))
}, { flush: 'post' })
const chartSlots = new Map<HTMLElement, () => void>()
watch(renderedBlocks, async (_, __, onCleanup) => {
  if (messageContent.value) applySmartColors(messageContent.value)
  const slots = new Set(messageContent.value?.querySelectorAll<HTMLElement>('.chat-smart-layout-view figure[data-smart-chart]'))
  for (const [slot, dispose] of chartSlots) {
    if (slots.has(slot)) continue
    dispose()
    chartSlots.delete(slot)
  }
  if ([...slots].every(slot => chartSlots.has(slot))) return
  let cancelled = false
  onCleanup(() => { cancelled = true })
  const { mountSmartChart } = await import('./smart/chatSmartChart')
  if (cancelled) return
  for (const slot of slots) {
    if (!chartSlots.has(slot)) chartSlots.set(slot, mountSmartChart(slot))
  }
}, { flush: 'post' })
onBeforeUnmount(() => chartSlots.forEach(dispose => dispose()))

watch(renderedBlocks, (_, __, onCleanup) => {
  const root = messageContent.value
  root?.querySelectorAll<HTMLInputElement>('input:is([data-smart-slider], [data-smart-input], [data-smart-checklist])')
    .forEach(updateSmartViewControl)
  root?.querySelectorAll<HTMLElement>('[data-smart-list]:not([data-smart-filter])').forEach(updateListCount)
  const slots = root?.querySelectorAll<HTMLElement>('.chat-smart-layout-view [data-smart-icon]')
  const asyncSlots: Array<{ slot: HTMLElement; name: string }> = []
  for (const slot of slots ?? []) {
    const name = slot.dataset.smartIcon ?? ''
    const icon = smartViewIcons.get(name)
    if (name === 'map-pin') render(h(PhMapPin, {size:15}),slot)
    else if (name === 'trend-up') render(h(PhTrendUp, {size:15}),slot)
    else if (icon) render(h(Icon, { name: icon, size: 15 }), slot)
    else if (isRemixIconName(name)) asyncSlots.push({ slot, name })
  }
  let cancelled = false
  if (asyncSlots.length) {
    void Promise.all(asyncSlots.map(async ({ slot, name }) => {
      const component = await loadSmartRemixIcon(name)
      if (cancelled || !component) return
      render(h(component, { size: 15 }), slot)
    }))
  }
  onCleanup(() => {
    cancelled = true
    slots?.forEach(slot => render(null, slot))
  })
}, { flush: 'post' })

watch(renderedBlocks, (_, __, onCleanup) => {
  const slots = messageContent.value?.querySelectorAll<HTMLElement>(
    '.chat-smart-layout-view :is(figure[data-smart-chart] > details, details.smart-collapse) > summary > [data-smart-chevron]',
  )
  const disposers: (() => void)[] = []
  for (const slot of slots ?? []) {
    const details = slot.closest('details')
    if (!details) continue
    const update = () => render(h(FlipChevron, { open: details.open }), slot)
    update()
    details.addEventListener('toggle', update)
    disposers.push(() => {
      details.removeEventListener('toggle', update)
      render(null, slot)
    })
  }
  onCleanup(() => disposers.forEach(dispose => dispose()))
}, { flush: 'post' })

function onSmartInput(event: Event) {
  if (event.target instanceof HTMLInputElement) updateSmartViewControl(event.target)
}

const active = shallowRef<{ anchor: HTMLAnchorElement; sources: ChatSource[] }>()
const card = ref<HTMLElement>()
const previewZ = ref(0)
const index = ref(0)
const source = computed(() => {
  const item = active.value?.sources[index.value]
  return item && { ...item, site: siteName(item) }
})
const citationTitle = computed(() => {
  const current = source.value
  const title = current?.title?.trim()
  return title && title.toLowerCase() !== current?.site.trim().toLowerCase() ? title : ''
})
const position = ref<{ left: string; top: string; visibility?: 'hidden' }>({ left: '0px', top: '0px', visibility: 'hidden' })
let openTimer: ReturnType<typeof setTimeout> | undefined
let closeTimer: ReturnType<typeof setTimeout> | undefined
function cancelOpen() { clearTimeout(openTimer) }
function cancelClose() { clearTimeout(closeTimer) }
function close() {
  cancelOpen()
  cancelClose()
  active.value = undefined
}
function scheduleClose() {
  cancelClose()
  closeTimer = setTimeout(() => {
    if (!card.value?.contains(document.activeElement)) close()
  }, 180)
}

function citation(target: EventTarget | null) {
  if (props.presenting) return
  const anchor = target instanceof Element ? target.closest<HTMLAnchorElement>('a[data-chat-source]') : null
  const sources = anchor && decorated.value.groups[Number(anchor.dataset.chatSource)]
  return anchor && sources && anchor.href === sources[0]?.url ? { anchor, sources } : undefined
}
function updatePosition() {
  const target = active.value?.anchor
  const panel = card.value
  if (!target?.isConnected || !panel) return
  const rect = target.getBoundingClientRect()
  const { width, height } = panel.getBoundingClientRect()
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
  const below = rect.bottom + 6
  const top = below + height <= window.innerHeight - 8 ? below : Math.max(8, rect.top - height - 6)
  position.value = { left: `${left}px`, top: `${top}px` }
}
async function open(entry: NonNullable<ReturnType<typeof citation>>, focus = false) {
  cancelOpen()
  cancelClose()
  if (active.value?.anchor !== entry.anchor) {
    position.value = { left: '0px', top: '0px', visibility: 'hidden' }
    index.value = 0
    previewZ.value = nextZ()
    active.value = entry
  }
  await nextTick()
  if (active.value?.anchor !== entry.anchor) return
  updatePosition()
  if (focus) card.value?.focus()
}
function onHover(event: PointerEvent) {
  if (event.pointerType === 'touch') return
  const entry = citation(event.target)
  if (!entry || entry.anchor.contains(event.relatedTarget as Node | null)) return
  cancelOpen()
  cancelClose()
  openTimer = setTimeout(() => { void open(entry) }, 200)
}
function onPointerOut(event: PointerEvent) {
  const entry = citation(event.target)
  if (!entry || entry.anchor.contains(event.relatedTarget as Node | null)) return
  cancelOpen()
  scheduleClose()
}
function onFocus(event: FocusEvent) {
  const entry = citation(event.target)
  if (entry) void open(entry)
}
function onClick(event: MouseEvent) {
  const entry = citation(event.target)
  if (!entry?.anchor.classList.contains('chat-source-pill')) return
  if (entry.sources.length === 1 && !(event instanceof PointerEvent && event.pointerType === 'touch')) return
  event.preventDefault()
  void open(entry, true)
}
function step(delta: number) {
  if (!active.value) return
  index.value = Math.min(active.value.sources.length - 1, Math.max(0, index.value + delta))
  void nextTick(updatePosition)
}
function onEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !active.value) return
  event.stopPropagation()
  const anchor = active.value.anchor
  if (card.value?.contains(document.activeElement)) anchor.focus()
  close()
}
function onScroll(event: Event) {
  if (active.value && !(event.target instanceof Node && card.value?.contains(event.target))) close()
}
function onOutsideClick(event: PointerEvent) {
  const target = event.target
  if (target instanceof Node && !active.value?.anchor.contains(target) && !card.value?.contains(target)) close()
}
watch(decorated, close, { flush: 'post' })
watch(active, (entry, _previous, onCleanup) => {
  if (!entry) return
  const unregisterPopover = registerPopover(z => { previewZ.value = z })
  window.addEventListener('keydown', onEscape, true)
  window.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', close)
  window.addEventListener('pointerdown', onOutsideClick)
  onCleanup(() => {
    unregisterPopover()
    window.removeEventListener('keydown', onEscape, true)
    window.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('resize', close)
    window.removeEventListener('pointerdown', onOutsideClick)
  })
})
onBeforeUnmount(close)
</script>

<style scoped>
.chat-assistant-content :deep(.md-view a.chat-source-pill) {
  display: inline-flex; align-items: center; gap: 0.35em;
  max-width: min(100%, 12em); box-sizing: border-box; padding: 0.08em 0.62em; margin-inline: 0;
  border: 1px solid transparent; border-radius: var(--radius-pill);
  background: var(--action-soft); color: var(--content-secondary);
  font-size: var(--font-size-sm); font-weight: var(--font-weight-regular);
  line-height: 1.4; vertical-align: middle; text-decoration: none;
  transition: background-color var(--motion-hover-control), border-color var(--motion-hover-control);
}
.chat-assistant-content :deep(.md-view :is(.chat-source-line,.chat-note)) {
  color: var(--content-secondary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-regular);
  overflow-wrap: anywhere;
}
.chat-assistant-content :deep(.md-view p.chat-source-line) {
  margin-block: var(--space-xs) var(--space-sm);
}
.chat-assistant-content :deep(.md-view .chat-note-number) {
  color: var(--content-secondary);
  font-size: 0.8em;
  line-height: 0;
  /* 取消全局 sup 的相对偏移，只按正文基线抬升一次。 */
  position: static;
  margin-inline: 0.06em;
  vertical-align: 0.32em;
}
.chat-assistant-content :deep(.md-view .chat-note > .chat-note-number) {
  font-size: inherit;
  vertical-align: baseline;
  font-weight: var(--font-weight-medium);
}
.chat-assistant-content :deep(.md-view a.chat-source-pill:is(:hover, :focus-visible)) {
  background: var(--action-soft-hover); border-color: var(--action-primary); opacity: 1; text-decoration: none;
}
.chat-assistant-content :deep(.md-view .chat-source-icon), .chat-source-icon {
  position: relative; display: block; flex: none; inline-size: 1em; block-size: 1em; overflow: hidden;
}
.chat-assistant-content :deep(.md-view .chat-source-icon::before), .chat-source-icon::before {
  content: ''; position: absolute; inset: 0; background: currentColor;
  mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round'%3E%3Cpath d='M10 13.5l4-4m-6 6l-1 1a3 3 0 0 1-4-4l4-4a3 3 0 0 1 4 0m5 0l1-1a3 3 0 0 1 4 4l-4 4a3 3 0 0 1-4 0'/%3E%3C/svg%3E") center / contain no-repeat;
}
.chat-assistant-content :deep(.md-view .chat-source-icon:has(img.is-loaded)::before), .chat-source-icon:has(img.is-loaded)::before { visibility: hidden; }
.chat-assistant-content :deep(.md-view .chat-source-icon img), .chat-source-icon img {
  position: absolute; inset: 0; inline-size: 100%; block-size: 100%; margin: 0; border-radius: 0;
  object-fit: contain; visibility: hidden;
}
.chat-assistant-content :deep(.md-view .chat-source-icon img.is-loaded), .chat-source-icon img.is-loaded { visibility: visible; }
.chat-assistant-content :deep(.md-view .chat-source-title) { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.chat-assistant-content :deep(.md-view .chat-source-count) { flex: none; color: var(--content-secondary); }
.chat-citation-preview {
  position: fixed;
  box-sizing: border-box; width: min(320px, calc(100vw - 16px)); max-height: calc(100dvh - 16px); overflow: auto;
  display: grid; gap: var(--space-sm); padding: var(--space-md);
  border: 1px solid var(--popup-surface-border); border-radius: var(--popup-surface-radius);
  background: var(--popup-surface-bg); box-shadow: var(--popup-surface-shadow); color: var(--content-primary);
  backdrop-filter: var(--popup-surface-blur); font-size: var(--font-size-sm); line-height: 1.5; overflow-wrap: anywhere;
}
.chat-citation-preview a { color: inherit; text-decoration: none; }
.chat-citation-preview a:hover { text-decoration: underline; }
.chat-citation-preview p, .citation-site, .citation-date, .citation-controls { color: var(--content-secondary); font-size: var(--font-size-xs); }
.citation-site { display: flex; align-items: center; gap: 0.4em; }
.chat-citation-preview p { margin: 0; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
.citation-controls { display: flex; align-items: center; gap: var(--space-xs); }
.citation-url { display: flex; align-items: center; gap: var(--space-xs); font-size: var(--font-size-xs); color: var(--content-secondary); }
.citation-url a { flex: 1; min-width: 0; }
.citation-controls span { margin-inline-start: auto; }
.citation-controls button { padding: 2px 6px; border: 0; border-radius: var(--radius-xs); background: transparent; color: inherit; cursor: pointer; }
.citation-controls button:disabled { opacity: 0.45; cursor: default; }
.citation-controls button:hover:not(:disabled) { background: var(--surface-soft-hover); }
.citation-preview-enter-active, .citation-preview-leave-active { transition: opacity var(--motion-hover-control) var(--motion-ease-standard); }
.citation-preview-enter-from, .citation-preview-leave-to { opacity: 0; }
</style>

<style scoped src="./smart/smart-view.css"></style>
<style scoped src="./smart/smart-presentation.css"></style>
