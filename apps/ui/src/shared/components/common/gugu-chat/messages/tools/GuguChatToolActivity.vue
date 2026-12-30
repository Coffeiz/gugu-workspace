<template>
  <section class="tool-activity">
    <GuguChatActivityLine button :aria-expanded="expanded" :label="displayedLabel"
      :indicator="displayedPhase === 'running' || displayedPhase === 'parallel' ? 'running' : displayedPhase === 'processing' ? 'dots' : 'arrow'"
      :typing="typing" :motion-key="displayedPhase === 'complete' && !revealCompletion ? undefined : displayedKey"
      :reveal="displayedPhase === 'complete' ? revealCompletion : !primaryTool?._replayedTool"
      :typewritten="displayedPhase === 'running' || displayedPhase === 'queued'"
      @click="$emit('toggle')">
      <template #status>
        <template v-if="displayedPhase === 'complete'">
          <span v-if="interrupted" class="activity-meta">{{ t('chatUi.toolActivityInterrupted', { count: interrupted }) }}</span>
        </template>
      </template>
      <FlipChevron :open="expanded" :size="10" :transition="chevronTransition" aria-hidden="true" />
    </GuguChatActivityLine>
    <div class="activity-timeline">
      <template v-for="{ tool, image } in timeline" :key="tool.id">
        <Transition
          :css="false"
          @before-enter="prepareRevealEnter"
          @enter="animateRevealEnter"
          @after-enter="cleanupRevealTransition"
          @enter-cancelled="cancelRevealTransition"
          @before-leave="prepareRevealLeave"
          @leave="animateRevealLeave"
          @after-leave="cleanupRevealTransition"
          @leave-cancelled="cancelRevealTransition"
        >
          <div v-if="expanded" class="activity-reveal">
            <div class="activity-details">
              <GuguChatToolBubble
                :msg="tool" :session-id="sessionId"
                :subagent-names="subagentNames" :expanded="expandedTools.has(String(tool.id))"
                @update:expanded="value => $emit('detail', tool.id, value)"
              />
            </div>
          </div>
        </Transition>
        <ImageGenerationStatus v-if="image && !hideImageGenerationStatus" :state="image.state" :aspect-ratio="image.aspectRatio" :seed="image.seed" />
      </template>
    </div>
    <div v-if="images.length && !hideViewedImages" class="viewed-images">
      <button type="button" class="viewed-summary" :aria-expanded="imagesOpen" @click="imagesOpen = !imagesOpen">
        <Icon name="file.image" :size="14" />
        {{ t('chatUi.viewedImages', { count: images.length }) }}
        <FlipChevron :open="imagesOpen" :size="10" :transition="chevronTransition" aria-hidden="true" />
      </button>
      <Transition
        :css="false"
        @before-enter="prepareRevealEnter"
        @enter="animateRevealEnter"
        @after-enter="cleanupRevealTransition"
        @enter-cancelled="cancelRevealTransition"
        @before-leave="prepareRevealLeave"
        @leave="animateRevealLeave"
        @after-leave="cleanupRevealTransition"
        @leave-cancelled="cancelRevealTransition"
      >
        <div v-if="imagesOpen" class="activity-reveal">
          <div class="activity-details">
            <div class="viewed-strip">
              <GuguChatViewedImage v-for="({ id, file }, index) in images" :key="id" :file="file" :index="index + 1"
                @open-file="$emit('openFile', $event)" @reference-click="$emit('referenceClick', $event)" />
            </div>
          </div>
        </div>
      </Transition>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import FlipChevron from '@/components/common/controls/FlipChevron.vue'
import GuguChatActivityLine from './GuguChatActivityLine.vue'
import GuguChatToolBubble from './GuguChatToolBubble.vue'
import ImageGenerationStatus from '@/components/common/models/ImageGenerationStatus.vue'
import Icon from '@/components/common/icons/Icon.vue'
import GuguChatViewedImage from './GuguChatViewedImage.vue'
import { viewedImage } from '@gugu/agent/sessions/tool-labels'
import type { ChatMessage, ChatFile, ChatReference } from '../../chatTypes'
import { imageGenerationCallKey, toolActivityIdentity, toolActivityLabel, toolImageGenerationAspectRatio, toolImageGenerationState } from './toolActivity'

const props = defineProps<{
  tools: ChatMessage[]
  subagentNames?: ReadonlyMap<string, string>
  sessionId: number | null
  expanded: boolean
  expandedTools: ReadonlySet<string>
  awaitingReply: boolean
  imageResultKeys?: ReadonlySet<string>
  hideViewedImages?: boolean
  hideImageGenerationStatus?: boolean
  replyStatus?: string
  elapsedMs?: number
}>()
defineEmits<{ openFile: [file: ChatFile]; referenceClick: [reference: ChatReference]; toggle: []; detail: [id: number, expanded: boolean] }>()

const { t, te } = useI18n()
const imagesOpen = ref(true)
const images = computed(() => props.tools.flatMap(tool => {
  if (tool.toolStatus !== 'success') return []
  const { name, input } = toolActivityIdentity(tool)
  if (name !== 'view_media') return []
  const file = tool.viewedImage ?? viewedImage(input, tool.toolResult)
  return file ? [{ id: tool.id, file }] : []
}))
const timeline = computed(() => props.tools.map(tool => {
  const key = imageGenerationCallKey(tool, tool.toolCallId)
  const waitingForImage = tool._replayedTool === false && props.awaitingReply && Boolean(key && !props.imageResultKeys?.has(key))
  const state = toolImageGenerationState(tool, waitingForImage)
  return { tool, image: state ? { state, aspectRatio: toolImageGenerationAspectRatio(tool), seed: key } : undefined }
}))
const chevronTransition = 'transform var(--motion-hover-card) var(--motion-ease-emphasis)'
const running = computed(() => props.tools.filter(tool => !tool.toolStatus || tool.toolStatus === 'running'))
// 一批并行调用只剩最后一项时，仍保持组摘要。下一批串行调用可恢复显示工具名。
const parallelTools = computed<ChatMessage[]>((previous = []) => {
  const active = running.value
  return active.length > 1 || previous.some(member => member.id === active[0]?.id) ? active : []
})
const waiting = computed(() => props.tools.find(tool => tool.toolStatus === 'waiting'))
const queued = computed(() => props.tools.find(tool => tool.toolStatus === 'queued'))
const interrupted = computed(() => props.tools.filter(tool =>
  tool.toolStatus === 'cancelled' || tool.toolStatus === 'stopped' || tool.toolStatus === 'skipped' || tool.toolStatus === 'deferred' || tool.toolStatus === 'unknown',
).length)
const phase = computed(() => {
  if (waiting.value) return 'waiting'
  if (parallelTools.value.length) return 'parallel'
  if (running.value.length) return 'running'
  if (queued.value) return 'queued'
  return props.awaitingReply ? 'processing' : 'complete'
})
const label = computed(() => {
  if (phase.value === 'processing') return props.replyStatus || t('chatUi.toolActivityPreparing')
  if (phase.value === 'waiting') return t('chatUi.toolWaiting')
  if (phase.value === 'parallel') return t('chatUi.toolActivityParallel')
  if (phase.value === 'running') return t('chatUi.toolActivityRunning', { tool: toolActivityLabel(running.value[0]!, t, te, props.subagentNames) })
  if (phase.value === 'queued') return `${toolActivityLabel(queued.value!, t, te, props.subagentNames)} · ${t('chatUi.toolQueued')}`
  const onlyTool = props.tools.length === 1 ? props.tools[0] : undefined
  if (onlyTool && toolActivityIdentity(onlyTool).name === 'shell') return toolActivityLabel(onlyTool, t, te, props.subagentNames)
  return t('chatUi.toolActivityTotal', { count: props.tools.length })
})
const primaryTool = computed(() => phase.value === 'parallel' ? undefined : waiting.value ?? running.value[0] ?? queued.value)
const activityKey = computed(() => `${phase.value}:${primaryTool.value?.id ?? ''}`)
type Activity = { key: string; phase: typeof phase.value; label: string }

const charInterval = 35
const labelHold = 300
const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')
const displayedPhase = ref(phase.value)
const revealCompletion = ref(false)
const displayedLabel = ref('')
const displayedKey = ref('')
const typing = ref(false)
const queue: Activity[] = []
let current: Activity | undefined
let animation: ReturnType<typeof setTimeout> | undefined
let processingDelay: ReturnType<typeof setTimeout> | undefined

function show(activity: Activity) {
  // 仅实时状态切到完成时逐字显示，历史加载、虚拟行重挂和展开工作过程都直接展示。
  if (activity.phase === 'complete' && displayedPhase.value !== 'complete') {
    revealCompletion.value = props.tools.some(tool => !tool._replayedTool)
  }
  current = activity
  displayedKey.value = activity.key
  displayedPhase.value = activity.phase
  displayedLabel.value = activity.label
}

function playNext() {
  const activity = queue.shift()
  if (!activity) return
  show(activity)
  if (activity.phase !== 'running' && activity.phase !== 'queued') {
    playNext()
    return
  }

  displayedLabel.value = ''
  typeLabel(activity)
}

function typeLabel(activity: Activity) {
  clearTimeout(animation)
  typing.value = true
  function typeNext() {
    const target = Array.from(activity.label)
    const displayed = Array.from(displayedLabel.value)
    let prefix = 0
    while (prefix < target.length && target[prefix] === displayed[prefix]) prefix++
    displayedLabel.value = target.slice(0, prefix + 1).join('')
    if (prefix + 1 < target.length) {
      animation = setTimeout(typeNext, charInterval)
      return
    }
    void nextTick(() => { typing.value = false })
    animation = setTimeout(() => {
      animation = undefined
      playNext()
    }, labelHold)
  }
  animation = setTimeout(typeNext, charInterval)
}

function enqueue(activity: Activity) {
  if (reducedMotion && reducedMotion.matches) {
    clearTimeout(animation)
    animation = undefined
    queue.length = 0
    typing.value = false
    show(activity)
    return
  }
  const tail = queue.at(-1) ?? current
  if (tail?.key === activity.key) {
    tail.label = activity.label
    if (tail === current && !typing.value && displayedLabel.value !== activity.label) {
      if (activity.phase === 'running' || activity.phase === 'queued') typeLabel(tail)
      else displayedLabel.value = activity.label
    }
    return
  }
  queue.push(activity)
  if (animation === undefined) playNext()
}

watch([activityKey, label, () => primaryTool.value?._replayedTool], ([key, nextLabel]) => {
  clearTimeout(processingDelay)
  const activity: Activity = { key, phase: phase.value, label: nextLabel }
  if (primaryTool.value?._replayedTool || activity.phase === 'complete' || activity.phase === 'parallel') {
    clearTimeout(animation)
    animation = undefined
    queue.length = 0
    typing.value = false
    show(activity)
    return
  }
  // 短空档保持当前工具，避免「整理结果」闪现或进入播放队列。
  const last = queue.at(-1)
  if (last?.phase === 'processing' && activity.phase !== 'processing') queue.pop()
  if (activity.phase === 'processing' && current?.phase !== 'processing') {
    processingDelay = setTimeout(() => enqueue(activity), 300)
  } else {
    enqueue(activity)
  }
}, { immediate: true })

const revealTransition = 'height var(--motion-hover-card) var(--motion-ease-emphasis), opacity var(--motion-hover-card) var(--motion-ease-standard)'
const revealTransitionCleanups = new Map<HTMLElement, () => void>()

function prepareRevealEnter(element: Element) {
  const node = element as HTMLElement
  node.style.height = '0px'
  node.style.opacity = '0'
  node.style.overflow = 'hidden'
}

function prepareRevealLeave(element: Element) {
  const node = element as HTMLElement
  node.style.height = `${node.getBoundingClientRect().height}px`
  node.style.opacity = '1'
  node.style.overflow = 'hidden'
}

function animateReveal(element: Element, targetHeight: string, targetOpacity: string, done: () => void) {
  if (reducedMotion && reducedMotion.matches) {
    done()
    return
  }
  const node = element as HTMLElement
  revealTransitionCleanups.get(node)?.()
  let finished = false
  let timer: number | undefined
  let frame: number | undefined
  const dispose = () => {
    if (finished) return
    finished = true
    node.removeEventListener('transitionend', onEnd)
    delete node.dataset.collapseAnimating
    if (timer !== undefined) window.clearTimeout(timer)
    if (frame !== undefined) window.cancelAnimationFrame(frame)
    revealTransitionCleanups.delete(node)
  }
  const finish = () => {
    if (finished) return
    dispose()
    done()
  }
  const onEnd = (event: TransitionEvent) => {
    if (event.target === node && event.propertyName === 'height') finish()
  }
  node.addEventListener('transitionend', onEnd)
  node.dataset.collapseAnimating = '1'
  // 强制回流锁定起始高度，确保收起到精确的 0px 后再卸载，避免底部跳动。
  void node.offsetHeight
  node.style.transition = revealTransition
  frame = window.requestAnimationFrame(() => {
    frame = undefined
    if (finished) return
    node.style.height = targetHeight
    node.style.opacity = targetOpacity
  })
  timer = window.setTimeout(finish, 380)
  revealTransitionCleanups.set(node, dispose)
}

function animateRevealEnter(element: Element, done: () => void) {
  const node = element as HTMLElement
  animateReveal(node, `${node.scrollHeight}px`, '1', done)
}

function animateRevealLeave(element: Element, done: () => void) {
  animateReveal(element, '0px', '0', done)
}

function cancelRevealTransition(element: Element) {
  const node = element as HTMLElement
  revealTransitionCleanups.get(node)?.()
  cleanupRevealTransition(node)
}

function cleanupRevealTransition(element: Element) {
  const node = element as HTMLElement
  delete node.dataset.collapseAnimating
  node.style.height = ''
  node.style.opacity = ''
  node.style.overflow = ''
  node.style.transition = ''
  node.dispatchEvent(new CustomEvent('gugu-collapse-settled', { bubbles: true }))
}

onScopeDispose(() => {
  clearTimeout(animation)
  clearTimeout(processingDelay)
  for (const cancel of revealTransitionCleanups.values()) cancel()
})
</script>

<style scoped>
.tool-activity {
  inline-size: var(--chat-assistant-bubble-max-width, 88%);
  color: var(--content-secondary);
}
.viewed-summary {
  display: inline-flex; align-items: center; gap: var(--space-xs); padding: 0 var(--space-sm);
  min-height: var(--gugu-chat-tool-capsule-min-height); cursor: pointer;
  background: transparent; border: 0; border-radius: var(--radius-sm);
  color: var(--content-secondary); font-size: var(--font-size-xs);
}
.viewed-summary:hover { background: var(--surface-soft-hover); }
.viewed-strip {
  display: flex; flex-wrap: wrap; gap: var(--space-xs); margin: var(--space-xs) 0 6px 14px;
  padding-inline-start: 12px; border-inline-start: 1px solid var(--panel-divider);
}
.activity-timeline > .image-generation-status { margin-block-start: var(--space-xs); }
.activity-meta { font-size: var(--font-size-xs); color: var(--content-secondary); }
:deep(.tool-event-head) {
  border-radius: var(--radius-sm);
  transition: background-color var(--motion-hover-control) var(--motion-ease-standard);
}
:deep(.tool-event-head:hover) { background-color: var(--surface-soft-hover); }
/* 统一由 JS height 动画收起到精确 0px，内部间距改用 padding 随裁剪层一起归零。 */
.activity-reveal { min-block-size: 0; overflow: hidden; }
.activity-details { min-height: 0; overflow: hidden; }
.activity-timeline .activity-details { padding-block-start: var(--space-xs); }
@media (prefers-reduced-motion: reduce) {
  :deep(.tool-event-head), :deep(.flip-chevron) { transition: none; }
}
</style>
