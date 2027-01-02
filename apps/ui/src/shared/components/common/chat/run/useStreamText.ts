import { chatPageActiveKey } from '../sessions/sessionLifecycle'
import { composingRecently, queueStreamPaint, trackStreamInput } from './streamPaint'
import { computed, getCurrentInstance, inject, onScopeDispose, shallowRef, watch } from 'vue'
import { markdownStreamMotionDuration } from '../../content/markdownStreamMotion'
import { createStreamMarkdownRenderer, scanChatMarkdownFences } from '../messages/markdown'

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const revealInterval = 25
const graphemesPerReveal = 5
const maxCatchUpBatches = 12
const maxCatchUpPerReveal = 32

function prefixEnd(text: string, start: number, count: number): number {
  let end = start
  for (const { segment } of graphemes.segment(text.slice(start))) {
    end += segment.length
    if (--count === 0) break
  }
  return end
}

/** 只调节展示文本，消息及 SSE 历史仍保留完整内容。 */
export function useStreamText(source: () => {
  key: string
  text: string
  streaming: boolean
  hasFollowingMessage: boolean
  revealOnArrival?: boolean
}) {
  const mounted = !!getCurrentInstance()
  const pageActive = mounted ? inject(chatPageActiveKey, null) : null
  let cancelPaint: (() => void) | undefined
  let paused = false
  const displayed = shallowRef('')
  const presenting = shallowRef(false)
  if (mounted) watch(() => presenting.value && pageActive?.value !== false, (active, _, cleanup) => {
    if (active) cleanup(trackStreamInput())
  })
  let key: string | undefined
  let target = ''
  let batchSize = graphemesPerReveal
  let smartRanges: ReturnType<typeof scanChatMarkdownFences>['smartRanges'] = []
  let streaming = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let finishTimer: ReturnType<typeof setTimeout> | undefined

  function stopTimer() {
    cancelPaint?.()
    cancelPaint = undefined
    clearTimeout(timer)
    timer = undefined
  }

  function stopFinishTimer() {
    clearTimeout(finishTimer)
    finishTimer = undefined
  }

  function settle() {
    stopTimer()
    stopFinishTimer()
    batchSize = graphemesPerReveal
    displayed.value = target
    presenting.value = streaming
  }

  function schedule() {
    if (displayed.value === target) {
      batchSize = graphemesPerReveal
      if (!streaming && finishTimer === undefined) {
        // 正文全部显示后，给末批文字留出完整的淡入时间。
        finishTimer = setTimeout(settle, markdownStreamMotionDuration)
      }
      return
    }
    stopFinishTimer()
    if (timer !== undefined || cancelPaint) return
    // 长回复合并相邻增量，保持字速和每批淡入时长。
    const visibleLength = displayed.value.length - smartRanges.reduce((sum, range) =>
      sum + Math.max(0, Math.min(range.end, displayed.value.length) - range.start), 0)
    const typing = streaming && mounted && composingRecently() && typeof requestAnimationFrame === 'function'
    const cadence = typing ? 3 : visibleLength >= 2048 && streaming ? 2 : 1
    const commit = () => {
      cancelPaint = undefined
      const start = displayed.value.length
      const next = prefixEnd(target, start, batchSize * cadence)
      const smartRange = smartRanges.find(range => range.start < next && range.end > start)
      displayed.value = target.slice(0, Math.max(next, smartRange?.end ?? 0))
      schedule()
    }
    timer = setTimeout(() => {
      timer = undefined
      if (typing && !document.hidden) cancelPaint = queueStreamPaint(commit)
      else commit()
    }, revealInterval * cadence)
  }

  watch(() => pageActive?.value === false ? null : source(), current => {
    if (!current) {
      paused = true
      stopTimer()
      stopFinishTimer()
      return
    }
    // 恢复时直接对齐后台累计的正文，后续增量继续播放。
    const resumed = paused
    paused = false
    // 整段到达的新回复也可分批展示，执行状态仍以真实事件为准。
    const isInitial = key === undefined
    const reveal = isInitial && current.revealOnArrival && !!current.text
    const replaced = !isInitial && key !== current.key
    const append = current.text.startsWith(target)
    const wasStreaming = streaming
    key = current.key
    target = current.text
    smartRanges = target.includes('gugu-ui') ? scanChatMarkdownFences(target.split('\n')).smartRanges : []
    streaming = current.streaming
    if (resumed || replaced || !append || current.hasFollowingMessage
      || (isInitial && !reveal && !!current.text)
      || ((streaming || wasStreaming || reveal) && typeof window !== 'undefined'
        && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)) {
      settle()
      return
    }
    if (!streaming && !wasStreaming && !presenting.value && !reveal) {
      settle()
      return
    }
    if (streaming || reveal) {
      stopFinishTimer()
      presenting.value = true
      if (!displayed.value && target) displayed.value = target.slice(0, prefixEnd(target, 0, 1))
    }
    // 按当前积压动态计算批大小并限制流式上限，TPS 回落后自动恢复细腻节奏；结束后快速排空。
    const needed = Math.ceil((target.length - displayed.value.length) / maxCatchUpBatches)
    batchSize = Math.max(graphemesPerReveal, streaming ? Math.min(maxCatchUpPerReveal, needed) : needed)
    schedule()
  }, { immediate: true })

  onScopeDispose(() => {
    stopTimer()
    stopFinishTimer()
  })
  return { displayed, presenting }
}

// 流式阶段只渲染已展示的前缀，末批淡入结束后再交给各端的完整 Markdown 渲染。
export function useAssistantMarkdown(source: Parameters<typeof useStreamText>[0], complete: () => string) {
  const { displayed, presenting } = useStreamText(source)
  // 结束展示时释放分块缓存，历史消息只保留最终渲染结果。
  const renderer = computed(() => presenting.value ? createStreamMarkdownRenderer() : undefined)
  const streamBlocks = computed(() => renderer.value?.(displayed.value))
  const assistantHtml = computed(() => streamBlocks.value?.join('') ?? complete())
  return { displayed, presenting, assistantHtml, streamBlocks }
}
