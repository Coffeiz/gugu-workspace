<script setup lang="ts">
import { defineAsyncComponent, computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterView, useRoute, useRouter } from 'vue-router'
import DesktopSidebar from '@desktop/shell/components/DesktopSidebar.vue'
import DesktopBackdropDefinitions from '@desktop/shared/components/DesktopBackdropDefinitions.vue'
import GlobalSearch from '@/components/common/layout/GlobalSearch.vue'
import { provideMailInboxStatus } from '@/views/Mail/useMailInboxStatus'
import { runtime } from '@/interaction/runtime'
import { provideRuntime } from '@/interaction/runtime/vue'
import type { SelectionDraft } from '@/components/common/selection/selectionDraft'
import GuguChat from '@/components/common/chat/GuguChat.vue'
import {
  chatApprovalAccess, provideDemoChat, chatGreeting, chatImAccess, chatStartup, chatSessionAccess, chatUiLabels,
} from '../fixtures/chatFixtures'
import { demoReferences } from '../fixtures/workspaceFixtures'
import WorkspacePanel from './WorkspacePanel.vue'

const BriefReview = defineAsyncComponent(() => import('./BriefReview.vue'))
const props = withDefaults(defineProps<{ showChat?: boolean; previewOnly?: boolean; review?: boolean; enableAgents?: boolean }>(), { showChat: false })

const chat = ref<InstanceType<typeof GuguChat> | null>(null)
// 演示循环收尾时重挂聊天窗，对话回到夹具里的初始历史。
const chatKey = ref(0)
const shellEl = ref<HTMLElement | null>(null)
let composerLock: MutationObserver | undefined
if (props.showChat) {
  provideDemoChat()
}
// 样板只读：输入、发送、附件、语音对真实用户不可用；模型菜单保留可展开，用来展示菜单本身的样式。
// 不用 inert：演示脚本要往真实输入区里逐字打字再回车，inert 会让元素不可聚焦。
// 按事件来源区分即可——真实用户的事件拦掉，演示发出的合成事件（isTrusted 为 false）放行，
// 这样输入区、发送按钮、附件与语音对访客始终是锁死的，演示却能走完整的真实发送链路。
const READONLY_SELECTOR = '.chat-input-editor, .send-btn, .att-btn, .chat-composer-tools__group:not(.chat-composer-tools__end)'
const BLOCKED_EVENTS = ['keydown', 'beforeinput', 'paste', 'click', 'pointerdown', 'mousedown', 'drop'] as const
function blockUserInput(event: Event) {
  if (!event.isTrusted) return
  const target = event.target
  if (!(target instanceof Element) || !target.closest(READONLY_SELECTOR)) return
  event.preventDefault()
  event.stopPropagation()
}

/**
 * 演示进行中：整台样板对真实用户锁死，演示播完再放开，避免访客点侧栏、打断演示。
 * 演示脚本自己发的合成事件（isTrusted 为 false）照常放行，所以打字、点击、切换视图都不受影响；
 * wheel 不拦——样板嵌在官网里，访客要能正常滚动页面。
 */
const locked = ref(props.previewOnly)
const LOCK_EVENTS = ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick', 'keydown', 'keyup',
  'beforeinput', 'paste', 'drop', 'dragstart', 'contextmenu'] as const
function blockWhileLocked(event: Event) {
  if (!locked.value || !event.isTrusted || (event instanceof KeyboardEvent && event.key === 'Tab')) return
  event.preventDefault()
  event.stopPropagation()
}
function setLocked(value: boolean) { locked.value = value }

function lockComposer() {
  fitChatWindow()
  expandConnectedPlatforms()
}

async function openChat(draft?: SelectionDraft) {
  await nextTick()
  await chat.value?.openFromFab({ session: 1, text: '', references: [], expanded: false })
  if (draft) await chat.value?.receiveSelectionDraft(draft)
  lockComposer()
}

/** 演示循环收尾：重挂聊天窗，对话回到初始历史。 */
function resetChat() {
  imExpanded = false
  chatKey.value += 1
  if (!props.review) void openChat()
}
defineExpose({ resetChat, setLocked })

// 聊天窗的定位基准是固定 1440×900 的舞台，上游却按浏览器视口算 left/top：浏览器比舞台宽时，
// left 会落到舞台外，宽度被 left + right 夹成负数（越宽越窄，直到消失）。
// 这里按舞台重算定位：紧凑态覆盖 left / top / width；展开态只覆盖 left，
// top / right / bottom 保持上游的各 12px——舞台是 fixed 的包含块，窗口整块落在样板里，
// 底边贴着样板底，不跟浏览器视口走。
// 不能改 window.innerWidth 来对齐：弹层 Teleport 到 body，坐标是真实浏览器像素，
// 改了夹取边界，模型菜单等浮层会和触发按钮错位。
const COMPACT_MIN_H = 620
const COMPACT_BOTTOM = 88

/**
 * 上游的展开/收起动画用 WAAPI 把窗口从旧边界过渡到新边界，位移取的是 getBoundingClientRect
 * 的屏幕差值。窗口在等比缩放的舞台里，变换量会被舞台再缩一次，起点就偏离小窗原来的位置：
 * 舞台越小偏得越远，缩到一半时看起来像从窗口中间长出来。这里把位移换算回舞台坐标，
 * 起点回到小窗原本的位置；缩放比例两边同除同一个比例，不用改。
 */
const BOUNDS_TRANSLATE = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)(\s+scale\()/
function stageScale(stage: HTMLElement) {
  const width = stage.offsetWidth
  return width ? stage.getBoundingClientRect().width / width : 1
}
function patchBoundsAnimation(win: HTMLElement, stage: HTMLElement) {
  if (win.dataset.siteBoundsPatched === '1') return
  const native = win.animate.bind(win) as Element['animate']
  win.animate = ((keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) => {
    const scale = stageScale(stage)
    if (scale && scale !== 1 && Array.isArray(keyframes)) {
      keyframes = keyframes.map(frame => {
        const transform = (frame as Keyframe)?.transform
        if (typeof transform !== 'string') return frame
        const next = transform.replace(BOUNDS_TRANSLATE, (_match, x: string, y: string, tail: string) =>
          `translate(${Number(x) / scale}px, ${Number(y) / scale}px)${tail}`)
        return next === transform ? frame : { ...(frame as Keyframe), transform: next }
      })
    }
    return native(keyframes, options)
  }) as Element['animate']
  win.dataset.siteBoundsPatched = '1'
}

/** 上游小窗默认只长到视口一半（450），样板上显得扁，给一个更高的下限；展开态保持上游的整块舞台高度。 */
function compactHeight(stage: HTMLElement) {
  return Math.min(COMPACT_MIN_H, stage.offsetHeight - COMPACT_BOTTOM - 24) + 'px'
}
function fitChatWindow() {
  if (route.name === 'agents') return
  const win = shellEl.value?.querySelector<HTMLElement>('.chat-window')
  const stage = shellEl.value?.closest<HTMLElement>('.real-app-stage')
  if (!win || !stage) return
  patchBoundsAnimation(win, stage)
  // 上游小窗 bottom 是 88px，展开态是 12px。
  const mode = win.style.bottom === `${COMPACT_BOTTOM}px` ? 'compact' : 'expanded'
  const height = mode === 'compact' ? compactHeight(stage) : ''
  // 观察器盯着 style 属性，标记和值都已就位就不写，避免自己触发自己。
  if (win.getAttribute('data-site-mode') === mode && win.style.getPropertyValue('--site-compact-h') === height) return
  win.setAttribute('data-site-mode', mode)
  if (height) win.style.setProperty('--site-compact-h', height)
  else win.style.removeProperty('--site-compact-h')
}

// 已接入的 IM 平台默认展开，样板上直接能看到各平台会话；只点一次，避免反复触发。
let imExpanded = false
function expandConnectedPlatforms() {
  if (imExpanded || route.name === 'agents') return
  const heads = shellEl.value?.querySelectorAll<HTMLElement>('.im-plat-head')
  if (!heads?.length) return
  imExpanded = true
  heads.forEach((head) => { if (head.querySelector('.im-plat-badge.on')) head.click() })
}

const mobileViewport = window.matchMedia('(max-width: 768px)')
const compactSidebar = ref(mobileViewport.matches)
const sidebarWidth = computed(() => compactSidebar.value ? 56 : 168)
function updateSidebar(event: MediaQueryListEvent) { compactSidebar.value = event.matches }

onMounted(() => {
  mobileViewport.addEventListener('change', updateSidebar)
  for (const type of LOCK_EVENTS) shellEl.value?.addEventListener(type, blockWhileLocked, true)
  if (!props.showChat) return
  for (const type of BLOCKED_EVENTS) shellEl.value?.addEventListener(type, blockUserInput, true)
  if (!props.review) void openChat()
  if (shellEl.value) {
    composerLock = new MutationObserver(lockComposer)
    composerLock.observe(shellEl.value, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] })
  }
  window.addEventListener('resize', fitChatWindow)
})
onBeforeUnmount(() => {
  mobileViewport.removeEventListener('change', updateSidebar)
  for (const type of LOCK_EVENTS) shellEl.value?.removeEventListener(type, blockWhileLocked, true)
  for (const type of BLOCKED_EVENTS) shellEl.value?.removeEventListener(type, blockUserInput, true)
  composerLock?.disconnect()
  window.removeEventListener('resize', fitChatWindow)
})

const route = useRoute()
const router = useRouter()
const visibleSections = new Set(['projects', 'calendar', 'notes', 'canvases', 'schedules'])
// 只放开示例内的浏览操作。
const interactiveSections = new Set(['notes', 'calendar'])
if (props.enableAgents) {
  router.addRoute({ name: 'agents', path: '/agents', component: () => import('../agents/AgentWorkspace.vue') })
  visibleSections.add('agents')
  interactiveSections.add('agents')
}
function navigate(next: string) {
  if (!visibleSections.has(next) || next === route.name) return
  // 笔记页默认选中最新条目，深链接定位会连同外层网页一起滚动。
  void router.push({ name: next })
}

function stopInteraction(event: Event) {
  event.preventDefault()
  event.stopPropagation()
}

// 日历只放开工具栏：周/月、今天、前后翻页是视图切换，不改数据。
// 鼠标由 WorkspacePanel 的 pointer-events 规则拦，键盘和输入在这里拦。
const CALENDAR_TOOLBAR = '.cal-toolbar'
function handleWorkbenchInteraction(event: Event) {
  if (route.name === 'agents' && event.target instanceof Element) {
    if (event.target.closest('.ea-search')) return
    if (event.target.closest('.mail-nav-row, .activity-summary')) return
    if (event.target.closest('.exp-session-item') && !event.target.closest('button')) return
    if (event instanceof KeyboardEvent && event.key === 'Tab') return
    stopInteraction(event)
    return
  }
  if (event.type === 'beforeinput') {
    event.preventDefault()
    return
  }
  if (route.name === 'notes') {
    handleNoteInteraction(event)
    return
  }
  if (route.name === 'calendar' && event.target instanceof Element && event.target.closest(CALENDAR_TOOLBAR)) return
  stopInteraction(event)
}

// 引用位于编辑器内，按下时阻止编辑器抢焦点，保留后续的点击跳转。
function keepNoteReferenceReadonly(event: MouseEvent) {
  if (route.name === 'notes' && event.target instanceof Element && event.target.closest('.mind-ref')) {
    stopInteraction(event)
  }
}

function handleNoteInteraction(event: Event) {
  if (route.name !== 'notes' || !(event.target instanceof Element)) return
  const target = event.target
  const referenceChip = target.closest('.mind-ref')
  if (referenceChip && (event.type === 'click' || ['Enter', ' '].includes((event as KeyboardEvent).key))) {
    const reference = demoReferences().find(item => referenceChip.hasAttribute('data-ref-type')
      ? referenceChip.getAttribute('data-ref-type') === item.type &&
        Number(referenceChip.getAttribute('data-ref-id')) === item.id
      : referenceChip.querySelector('.mind-ref-label')?.textContent.trim() === item.label)
    stopInteraction(event)

    if (reference) navigate(reference.section)
    return
  }
  const noteCard = target.closest('.ntp-item')
  if (noteCard && !target.closest('button') && (event.type === 'click' || (event as KeyboardEvent).key === 'Enter')) return
  if ((event as KeyboardEvent).key === 'Tab') return
  stopInteraction(event)
}

provideMailInboxStatus()
provideRuntime(runtime)
</script>

<template>
  <div ref="shellEl" class="desktop-shell" :class="{ 'is-demo-locked': locked, 'has-compact-sidebar': compactSidebar }"
    :style="{ '--preview-sidebar-width': sidebarWidth + 'px' }">
    <DesktopBackdropDefinitions />
    <div class="window-controls" aria-hidden="true"><i></i><i></i><i></i></div>
    <DesktopSidebar :active-section="String(route.name)" :unread-notifications="0" :compact="compactSidebar"
      :width="sidebarWidth" :min-width="sidebarWidth" :max-width="sidebarWidth" @navigate="navigate" />
    <header class="desktop-topbar" inert>
      <GlobalSearch desktop class="topbar-search" />
    </header>
    <main class="desktop-workbench" :class="{ 'is-canvas-workspace': route.name === 'canvases', 'is-agents-workspace': route.name === 'agents' }"
      :inert="!previewOnly && !interactiveSections.has(String(route.name))" @click.capture="handleWorkbenchInteraction"
      @keydown.capture="handleWorkbenchInteraction" @mousedown.capture="keepNoteReferenceReadonly"
      @beforeinput.capture="handleWorkbenchInteraction">
      <RouterView v-if="route.name === 'agents'" />
      <WorkspacePanel v-else />
    </main>
    <BriefReview v-if="review" @ask="openChat" @reset="resetChat" />
    <GuguChat v-bind="chatStartup" v-if="showChat && route.name !== 'agents'" :key="chatKey" ref="chat" :session-access="chatSessionAccess" :approval-access="chatApprovalAccess" :im-access="chatImAccess"
      :greeting-access="chatGreeting" :read-ui-labels="chatUiLabels" />
  </div>
</template>

<style scoped>
/* The mounting frame follows apps/ui/src/desktop/shell/index.vue.
   Sidebar, global search, project toolbar and board render upstream components. */
.desktop-shell {
  --desktop-topbar-height: 52px;
  --desktop-workspace-edge: var(--space-xs);
  --preview-panel-gap: var(--space-xs);
  --desktop-workspace-inset: var(--preview-panel-gap);
  position: relative;
  isolation: isolate;
  height: 100%;
  width: 100%;
  overflow: hidden;
  display: grid;
  grid-template-columns: var(--preview-sidebar-width) minmax(0, 1fr);
  grid-template-rows: var(--desktop-topbar-height) minmax(0, 1fr);
  color: var(--text-primary);
  background: var(--desktop-l0-surface);
}
/* 演示进行中：禁用鼠标命中与悬停高亮，避免访客在播完前误点；脚本的合成事件与页面滚动不受影响。 */
.desktop-shell.is-demo-locked { pointer-events: none; }
.desktop-shell.is-demo-locked,
.desktop-shell.is-demo-locked :deep(*) { cursor: default; }
.window-controls {
  position: absolute;
  z-index: 3;
  top: 19px;
  left: 17px;
  display: flex;
  gap: var(--space-sm);
}
.window-controls i {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  box-shadow: var(--elevation-window-dot);
}
.has-compact-sidebar .window-controls { left: var(--space-sm); gap: var(--space-xs); }
.has-compact-sidebar .window-controls i { width: 10px; height: 10px; }
.window-controls i:nth-child(1) { background: #ff5f57; }
.window-controls i:nth-child(2) { background: #febc2e; }
.window-controls i:nth-child(3) { background: #28c840; }
.desktop-shell :deep(.desktop-sidebar nav) {
  flex: none;
  margin-bottom: 0;
  padding-bottom: 0;
  overflow: visible;
}
.desktop-shell :deep(.nav-group:nth-child(2)) {
  pointer-events: none;
  -webkit-mask-image: linear-gradient(to bottom, black 38%, rgb(0 0 0 / 22%) 95%, transparent);
  mask-image: linear-gradient(to bottom, black 38%, rgb(0 0 0 / 22%) 95%, transparent);
}
.desktop-shell :deep(.nav-group:nth-child(2) .nav-item:nth-of-type(n + 3)),
.desktop-shell :deep(.nav-group:nth-child(n + 3)),
.desktop-shell :deep(.sidebar-footer),
.desktop-shell :deep(.sidebar-resize) { display: none; }
.desktop-topbar {
  position: relative;
  grid-column: 2;
  grid-row: 1;
  min-width: 0;
  margin-inline-end: var(--space-sm);
}
.topbar-search {
  position: absolute;
  top: 50%;
  left: calc(50% + (var(--space-sm) - var(--desktop-workspace-edge)) / 2);
  width: min(400px, 48%);
  max-width: none;
  margin: 0;
  transform: translate(-50%, -50%);
}
.topbar-search :deep(.search-input) { height: 36px; min-height: 36px; }
.desktop-workbench {
  /* 面板按 flex:1 撑满工作台；工作台是 block 时，画布这类用 height:100% 的视图会塌成 0 高。 */
  display: flex;
  flex-direction: column;
  --desktop-workspace-surface: light-dark(#fafafa, var(--palette-page-mid));
  --desktop-workspace-border: light-dark(rgb(0 0 0 / 7%), rgb(255 255 255 / 7%));
  grid-column: 2;
  grid-row: 2;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  margin: 0 var(--desktop-workspace-edge) var(--desktop-workspace-edge) 0;
  padding: var(--desktop-workspace-inset);
  border: 1px solid var(--desktop-workspace-border);
  border-radius: var(--radius-md);
  background: rgb(from var(--desktop-workspace-surface) r g b / 75%);
  box-shadow: var(--elevation-workbench);
}
.desktop-workbench.is-agents-workspace { position: relative; overflow: hidden; }
.desktop-workbench.is-canvas-workspace { --desktop-workspace-inset: 0px; }
/* 聊天窗定位按舞台重算，覆盖上游按浏览器视口算出的行内值。 */
.desktop-shell :deep(.chat-window[data-site-mode='compact']) {
  left: auto !important;
  width: 360px !important;
  top: calc(100% - 88px - var(--site-compact-h, 620px)) !important;
}
/* 展开态保持上游的 top / right / bottom 各 12px：舞台是 fixed 的包含块，窗口整块落在样板里，
   底边贴着样板底，不跟浏览器视口走。 */
.desktop-shell :deep(.chat-window[data-site-mode='expanded']) {
  left: max(232px, calc(40% - 12px)) !important;
  top: 12px !important;
  right: 12px !important;
  bottom: 12px !important;
  height: auto !important;
}
</style>
