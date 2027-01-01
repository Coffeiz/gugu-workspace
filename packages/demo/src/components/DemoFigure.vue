<script setup lang="ts">
// 动效演示：两类演示都不画假界面，全部走真实组件与真实交互链路。
// - chat：在真实输入区里逐字打出指令，再点真实的发送按钮；回复由夹具的 SSE 流驱动，
//         工具卡、状态行和正文都是上游消息组件自己渲染出来的；
// - drag：向真实卡片派发指针事件，交互运行时自己生成拖拽代理与落位动画，
//         松手后由看板的运行时动作调用真实的 moveProject。
// once 模式下整段只播一遍：指令发出去、视图巡游走完就停，不再还原也不再循环。
// 光标只是引导视线的浮层：它自己不发业务事件，每一下点击都派发到真实元素上，
// 所以展开聊天窗、聚焦输入区、发送、切换视图都是真实组件自己处理的。
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { RiRefreshLine } from '@remixicon/vue'
import DemoCursor from './DemoCursor.vue'
import { demoPace, workflowPace } from '../motion/pace'

defineOptions({ inheritAttrs: false })

interface DemoStop {
  nav?: number
  ready?: string
  then?: { selector: string; index?: number; action?: 'select-day' }
  spotlight?: string
}

const props = defineProps<{
  kind: 'chat' | 'drag' | 'review' | 'project'
  replayLabel?: string
  /** 外框样式：首屏用 hero-mock，其余区块用 app-figure。 */
  frame?: 'figure' | 'hero'
  /** chat：逐字打出的指令。 */
  sentence?: string
  /** chat：等这句真实回复渲染出来再进入停顿。 */
  reply?: string
  /** 停顿后把数据还原。 */
  revert?: () => void | Promise<void>
  /** chat：重置对话（重挂聊天窗，对话回到初始历史）。 */
  reset?: () => void
  /** drag：要拖的项目 id；演示只拖这一张卡，和收尾还原用的是同一个项目。 */
  projectId?: number
  /** drag：拖拽没被运行时接住时的兜底，仍然走 store 的真实移动逻辑。 */
  commit?: () => void
  /** 只播一遍：播完停在最终状态，不还原也不循环。 */
  once?: boolean
  /** 光标浮层：默认开启。 */
  cursor?: boolean
  /** 整段指令演示共用一次展开，最后一条回复后收起。 */
  expand?: boolean
  /** 回复出现后要高亮的真实元素（被工具改动的那张卡片）。 */
  spotlight?: string
  /**
   * 第二句指令：演示对话能改别的页面（说完收起聊天窗，结果留到巡游时去看）。省略就只发第一句。
   */
  second?: { sentence: string; reply: string }
  /** 首屏入场动效播完再开始演示（毫秒），只延迟第一次。 */
  delay?: number
  /** 演示开始与结束时通知外部：把整台样板锁住 / 放开，避免访客中途点断演示。 */
  lock?: (locked: boolean) => void
  /** 聊天开始前先展示指令的来源，例如打开笔记里的项目引用。 */
  intro?: DemoStop[]
  /**
   * once 模式下，指令演示结束后点真实侧栏巡游各视图。
   * nav 是侧栏第一个导航组里的第几项（0 项目、1 日历、2 笔记、3 画布、4 定时任务）；
   * ready 是切换后要等的选择器（路由懒加载）；then 是进入视图后顺手点一次的真实元素。
   */
  tour?: DemoStop[]
}>()

const root = ref<HTMLElement | null>(null)
const figure = ref<HTMLElement | null>(null)
const cursor = ref<InstanceType<typeof DemoCursor> | null>(null)

let alive = false
let looping = false
const showReplay = ref(false)
let finished = false
/**
 * 用真实的关闭按钮关掉聊天窗：收起后的小窗仍压着样板右下角，会盖住日历侧栏里的结果。
 * 走真实点击而不是样式隐藏，窗口由上游自己的关闭动画收走，右下角留下悬浮按钮。
 */
async function closeChat() {
  const button = figure.value?.querySelector<HTMLElement>('.chat-close-btn')
  if (!button) return
  await cursor.value?.moveTo(button)
  await cursor.value?.click()
  if (!alive || !button.isConnected) return
  button.click()
  await sleep(workflowPace.chatTransition)
}

/** 演示被打断后重播时，聊天窗可能已经关掉：点右下角的悬浮按钮重新打开。 */
async function openChat() {
  if (figure.value?.querySelector('.chat-window')) return
  const fab = figure.value?.querySelector<HTMLElement>('.ai-fab')
  if (!fab) return
  await cursor.value?.moveTo(fab)
  await cursor.value?.click()
  if (!alive || !fab.isConnected) return
  fab.click()
}

let delayDone = false
let introDone = false
/** 指令已经发出去并拿到回复：被打断后重来时不再重复发一遍。 */
let commandDone = false
let secondDone = false
let observer: IntersectionObserver | undefined
let dragging = false
const lastPointer = { x: 0, y: 0 }

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function pointer(target: EventTarget, type: string, x: number, y: number) {
  target.dispatchEvent(new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: Math.round(x),
    clientY: Math.round(y),
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
  }))
}

/** 真实用户正在别处输入时让一轮，避免演示把焦点从访客的输入框里抢走。 */
function userIsTypingElsewhere() {
  const active = document.activeElement
  if (!(active instanceof HTMLElement) || active === document.body) return false
  if (figure.value?.contains(active)) return false
  return Boolean(active.closest('input, textarea, [contenteditable="true"], [contenteditable="plaintext-only"]'))
}

// 轮询间隔取 50ms：每一步等待最多多花一个间隔，120ms 时整段演示累计能白等大半秒。
const POLL_MS = 50

async function waitForText(text: string, timeout: number) {
  const deadline = Date.now() + timeout
  while (alive && Date.now() < deadline) {
    if (figure.value?.textContent?.includes(text)) return true
    await sleep(POLL_MS)
  }
  return false
}

async function waitForSelector(selector: string, timeout: number) {
  const deadline = Date.now() + timeout
  while (alive && Date.now() < deadline) {
    const found = figure.value?.querySelector<HTMLElement>(selector)
    if (found) return found
    await sleep(POLL_MS)
  }
  return null
}

async function waitUntil(check: () => boolean, timeout: number) {
  const deadline = Date.now() + timeout
  while (alive && Date.now() < deadline) {
    if (check()) return true
    await sleep(POLL_MS)
  }
  return false
}

function releaseDrag() {
  if (!dragging) return
  dragging = false
  pointer(window, 'pointerup', lastPointer.x, lastPointer.y)
}

// ---- 聊天窗：展开 / 收起都点真实按钮，窗口自己长大缩小 ----
const editor = () => figure.value?.querySelector<HTMLElement>('.chat-input-editor .ProseMirror') ?? null
const toggleButton = () => figure.value?.querySelector<HTMLElement>('.chat-header .btn-group .popup-icon-btn:not(.chat-close-btn)') ?? null
const isExpanded = () => Boolean(figure.value?.querySelector('.chat-main.is-expanded'))

/** 复用全局搜索的聚焦动效，等淡出结束再清掉高亮。 */
async function highlightResult(card: HTMLElement) {
  if (!alive || !card.isConnected) return
  card.classList.add('search-highlight')
  try {
    const pulse = card.getAnimations().find(animation =>
      animation instanceof CSSAnimation && animation.animationName === 'search-highlight-pulse')
    await pulse?.finished
  } catch {
    // 切换视图或语言时，目标卡片卸载会取消动画。
  } finally {
    card.classList.remove('search-highlight')
  }
}

/** 日历窄屏把侧栏放在月历下方。只滚动样板内部，保留访客的页面位置。 */
function revealCalendarResult(card: HTMLElement) {
  for (let container = card.parentElement; container && container !== figure.value; container = container.parentElement) {
    if (container.scrollHeight <= container.clientHeight || !/^(auto|scroll)$/.test(getComputedStyle(container).overflowY)) continue
    const frame = container.getBoundingClientRect()
    const target = card.getBoundingClientRect()
    const scale = frame.height / container.offsetHeight
    if (!scale) continue
    if (target.bottom > frame.bottom) container.scrollTop += (target.bottom - frame.bottom) / scale
    else if (target.top < frame.top) container.scrollTop -= (frame.top - target.top) / scale
  }
}

/** 演示被打断（滚出视口、组件卸载）：收起窗口、还原数据，安静停手。 */
function abortDemo(state: { typed?: boolean; sent?: boolean }) {
  if (finished) return
  cursor.value?.hide()
  if (state.typed || state.sent) {
    if (state.sent || commandDone || secondDone) props.revert?.()
    commandDone = false
    secondDone = false
    props.reset?.()
  } else if (isExpanded()) {
    toggleButton()?.click()
  }
}

/** 视图巡游：光标先落到真实侧栏导航项上，再点它，路由自己切换。 */
async function runTour(stops: DemoStop[]) {
  // 侧栏随真实应用挂载才出现：先等它，否则整段 intro 会被静默跳过（introDone 仍标记为已完成）。
  const group = await waitForSelector('.desktop-sidebar .nav-group', 4000)
  const items = group ? [...group.querySelectorAll<HTMLElement>('.nav-item')] : []
  if (!items.length) return
  const cur = cursor.value
  for (const step of stops) {
    if (!alive) return
    const target = step.nav === undefined ? null : items[step.nav]
    if (target) {
      await cur?.moveTo(target, { dx: 0.32 })
      await cur?.click()
      if (!alive) return
      target.click()
    }
    if (step.ready) await waitForSelector(step.ready, 4000)
    if (target) await sleep(workflowPace.actionGap)
    if (!alive) return
    if (step.then) {
      const matches = [...(figure.value?.querySelectorAll<HTMLElement>(step.then.selector) ?? [])]
      const el = matches[step.then.index ?? 0]
      if (el) {
        await cur?.moveTo(el, { dx: 0.4 })
        await cur?.click()
        if (!alive) return
        if (step.then.action === 'select-day') {
          // 日历在 mouseup 选中日期，侧栏能展示被月视图折叠的活动。
          el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
          el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
        } else {
          el.click()
        }
      }
    }
    let highlight: Promise<void> | undefined
    if (step.spotlight) {
      const spot = await waitForSelector(step.spotlight, 2000)
      if (spot) {
        if (step.then?.action === 'select-day') revealCalendarResult(spot)
        await cur?.moveTo(spot, { dx: 0.34, dy: 0.55 })
        await cur?.click()
        highlight = highlightResult(spot)
      }
    }
    await Promise.all([highlight, sleep(workflowPace.read)])
  }
}

async function setChatExpanded(expanded: boolean) {
  if (!props.expand || isExpanded() === expanded) return
  const button = toggleButton()
  if (!button) return
  await cursor.value?.moveTo(button)
  await cursor.value?.click()
  if (!alive || !button.isConnected || isExpanded() === expanded) return
  button.click()
  await sleep(workflowPace.chatTransition)
}

/** 在真实聊天窗里发送一条指令并等待回复。 */
async function runCommand(command: { sentence: string; reply: string }) {
  const cur = cursor.value

  // 光标落进输入区，点一下聚焦，再逐字打出指令。
  const input = editor()
  if (!input) { abortDemo({}); return false }
  await cur?.moveTo(input, { dx: 0.34, dy: 0.55 })
  await cur?.click()
  if (!alive || !input.isConnected || userIsTypingElsewhere()) return false
  // 只读样板不能获取焦点，通过编辑器的粘贴事件逐字插入，不影响页面当前输入。
  const readonly = !!input.closest('[inert]')
  if (!readonly) input.focus({ preventScroll: true })
  await sleep(workflowPace.actionGap)
  function paste(text: string) {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    input?.dispatchEvent(new ClipboardEvent('paste', {
      clipboardData, bubbles: true, cancelable: true,
    }))
  }
  let typed = false
  for (const char of command.sentence) {
    if (!alive || !input.isConnected || (!readonly && document.activeElement !== input)) {
      abortDemo({ typed })
      return false
    }
    // execCommand 会触发 beforeinput/input，ProseMirror 照常把 DOM 变化同步进文档状态。
    if (readonly) paste(char)
    else document.execCommand('insertText', false, char)
    if (!typed && char.trim() && !input.textContent?.trim()) {
      typed = true
      break
    }
    typed = true
    await sleep(workflowPace.typeCharacter)
    if (!alive) break
  }
  // WebKit 会把 execCommand 触发的 beforeinput 标为真实输入，样板会拦下它。
  // 用编辑器已有的粘贴路径补入文本，真实访客仍无法修改演示输入。
  if (alive && typed && !input.textContent?.trim()) {
    paste(command.sentence)
  }
  if (!alive) {
    // 半句话被打断：重挂聊天窗，下一轮从头来，不会叠成两句。
    abortDemo({ typed })
    return false
  }
  await sleep(workflowPace.actionGap)

  // 点真实的发送按钮；按钮没接住就退回回车，发送链路是同一条。
  const send = figure.value?.querySelector<HTMLElement>('.send-btn:not([disabled])')
  if (send) {
    await cur?.moveTo(send)
    await cur?.click()
    if (!alive || !send.isConnected) return false
    send.click()
  }
  const sent = await waitUntil(() => (editor()?.textContent ?? '').trim() === '', 900)
  if (!sent) {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))
  }
  if (!alive) { abortDemo({ typed, sent: true }); return false }
  const replied = await waitForText(command.reply, 6000)
  if (props.kind === 'review' && alive && !replied) {
    finished = true
    return false
  }
  if (!alive) { abortDemo({ sent: true }); return false }

  return true
}

async function clickStep(selector: string) {
  const target = await waitForSelector(selector, 3500)
  if (!target || !alive) return false
  await cursor.value?.moveTo(target)
  await cursor.value?.click()
  if (!alive || !target.isConnected) return false
  target.click()
  await sleep(workflowPace.read)
  return alive
}

async function projectCycle() {
  const list = await waitForSelector('.file-browser-toolbar .segment-tab:last-child', 5000)
  if (!list || !alive) return false
  if (list.getAttribute('aria-selected') !== 'true') {
    await sleep(workflowPace.read * 2)
    if (!alive || !await clickStep('.file-browser-toolbar .segment-tab:last-child')) return false
  }
  return clickStep('[data-path-folder] button[aria-expanded="false"]')
}

async function selectGoal() {
  const goal = await waitForSelector('.brief-sheet .tv-md h2:nth-of-type(2) + p', 5000)
  if (!goal) return false
  await cursor.value?.moveTo(goal, { dx: 0.01 })
  if (!alive) return false
  goal.classList.add('review-selection')
  goal.animate([{ backgroundSize: '0% 100%' }, { backgroundSize: '100% 100%' }], {
    duration: workflowPace.cursorMove, easing: 'ease-in-out',
  })
  await cursor.value?.moveTo(goal, { dx: 0.99 })
  figure.value?.querySelector('.brief-sheet')?.dispatchEvent(new Event('review-select'))
  if (!await clickStep('.review-ask')) return false
  return !!await waitForSelector('.chat-input-editor .mind-ref', 3500)
}

/**
 * 指令演示：真实输入区里打字、点真实发送按钮，回复与工具卡由真实消息组件渲染。
 * 返回 false 表示这一轮没走完（聊天窗没挂好、访客正在别处输入、样板滚出了视口），外层稍后重试；
 * 只有整段播完才返回 true，once 模式到此为止。
 */
async function chatCycle(): Promise<boolean> {
  const cur = cursor.value
  if (props.kind === 'review' && !introDone) {
    if (!await selectGoal()) return false
    introDone = true
  } else {
    await openChat()
  }
  if (props.intro?.length && !introDone) {
    await runTour(props.intro)
    if (!alive) { abortDemo({}); return false }
    introDone = true
  }
  if (!commandDone || (props.second && !secondDone)) {
    if (!(await waitForSelector('.chat-input-editor .ProseMirror', 6000))) {
      await sleep(demoPace.retry)
      return false
    }
    if (!alive || userIsTypingElsewhere()) return false
    // 不再等样板底边进视口：样板被裁掉一部分也照常开演，访客滚下去就能看到下半段。
    await setChatExpanded(true)
    if (!alive) { abortDemo({}); return false }
  }
  if (!commandDone) {
    commandDone = await runCommand({ sentence: props.sentence ?? '', reply: props.reply ?? '' })
    if (!commandDone) return false
  }

  // 两句指令在同一个展开的聊天窗口里发送，结果留到巡游时展示。
  if (props.second && !secondDone) {
    await sleep(workflowPace.read)
    if (!alive) { abortDemo({}); return false }
    secondDone = await runCommand(props.second)
    if (!secondDone) return false
  }
  if (props.kind === 'review') {
    figure.value?.querySelector('.brief-sheet')?.dispatchEvent(new Event('review-edited'))
  }
  await sleep(props.kind === 'review' ? demoPace.chatResult : workflowPace.read)
  if (!alive) return false

  // 小窗收起后仍压在右下角，会盖住日历侧栏里的结果：直接关掉窗口，后面的巡游才看得见。
  await closeChat()
  if (!alive) { abortDemo({}); return false }

  if (props.kind === 'review') {
    const scroll = figure.value?.querySelector<HTMLElement>('.brief-sheet .tv-scroll')
    const section = scroll?.querySelector<HTMLElement>('h2:nth-of-type(2)')
    if (scroll && section) {
      const scale = scroll.getBoundingClientRect().width / scroll.offsetWidth
      const top = (section.getBoundingClientRect().top - scroll.getBoundingClientRect().top) / scale
      scroll.scrollBy({ top: top - 24, behavior: 'smooth' })
      await sleep(workflowPace.read)
    }
    return true
  }

  // 聊天窗收起后，光标再回到被工具改动的项目卡。
  if (props.spotlight) {
    const card = await waitForSelector(props.spotlight, 2000)
    if (card) {
      await cur?.moveTo(card, { dy: 0.42 })
      await cur?.click()
      await highlightResult(card)
    }
    if (!alive) { abortDemo({}); return false }
  }

  if (props.once) {
    if (props.tour?.length) await runTour(props.tour)
    cur?.hide()
    return true
  }
  await sleep(demoPace.chatResult)
  if (!alive) return true
  props.revert?.()
  props.reset?.()
  introDone = false
  commandDone = false
  secondDone = false
  await sleep(demoPace.chatReset)
  return true
}

/** 拖拽演示：真实指针事件驱动交互运行时，代理、落位动画与移动逻辑都是真实的那套。 */
async function dragCycle() {
  const fig = figure.value
  if (!fig) {
    await sleep(demoPace.retry)
    return
  }
  // 看板三列的类名不统一（完成列是 done-col），统一按「有列头」来认列。
  const columns = [...fig.querySelectorAll<HTMLElement>('.kanban > *')]
    .filter(column => column.querySelector('.col-header'))
  const from = columns.find(column => column.querySelector('.col-header')?.textContent?.includes('进行中'))
  const to = columns.find(column => column.querySelector('.col-header')?.textContent?.includes('完成'))
  const card = from?.querySelector<HTMLElement>(`.proj-card[data-project-id="${props.projectId ?? ''}"]`)
  const list = to?.querySelector<HTMLElement>('.col-body')
  const name = card?.querySelector('.proj-name')?.textContent?.trim()
  if (!card || !list || !to || !name) {
    await sleep(demoPace.targetRetry)
    return
  }

  const cardBox = card.getBoundingClientRect()
  const listBox = list.getBoundingClientRect()
  const startX = cardBox.left + cardBox.width / 2
  const startY = cardBox.top + cardBox.height / 2
  const endX = listBox.left + listBox.width / 2
  const endY = listBox.top + Math.min(56, listBox.height / 2)

  await sleep(demoPace.prepare)
  if (!alive) return
  dragging = true
  lastPointer.x = startX
  lastPointer.y = startY
  pointer(card, 'pointerdown', startX, startY)
  await sleep(demoPace.press)
  if (!alive) return
  // 先越过拖拽阈值，运行时才会把这次按下升级成拖拽。
  pointer(window, 'pointermove', startX + 9, startY + 7)
  await sleep(demoPace.threshold)
  const steps = 28
  for (let step = 1; step <= steps; step += 1) {
    const t = step / steps
    const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
    lastPointer.x = startX + (endX - startX) * eased
    lastPointer.y = startY + (endY - startY) * eased
    pointer(window, 'pointermove', lastPointer.x, lastPointer.y)
    await sleep(demoPace.step)
    if (!alive) return
  }
  await sleep(demoPace.settle)
  if (!alive) return
  dragging = false
  pointer(window, 'pointerup', endX, endY)
  await sleep(demoPace.drop)
  if (!alive) return

  const landed = [...to.querySelectorAll('.proj-card .proj-name')].some(el => el.textContent?.trim() === name)
  if (!landed) props.commit?.()
  await sleep(demoPace.result)
  if (!alive) return
  props.revert?.()
  await sleep(demoPace.reset)
}

async function loop() {
  looping = true
  // 演示一开始就锁住样板，播完（或中途停手）在 finally 里放开。
  props.lock?.(true)
  let retries = 0
  try {
    if (props.delay && !delayDone) {
      delayDone = true
      await sleep(props.delay)
    }
    while (alive && !finished) {
      const done = await (props.kind === 'project' ? projectCycle() : props.kind === 'drag' ? dragCycle() : chatCycle())
      if (done === false) {
        // 聊天窗还没挂好，或访客正在别处输入：稍后重试，但不让演示无限期占着样板。
        if (++retries > 30) break
        continue
      }
      retries = 0
      if (props.once) finished = true
    }
  } finally {
    looping = false
    const done = finished || retries > 30
    if (done) showReplay.value = true
    releaseDrag()
    cursor.value?.hide()
    if (done || !props.once) props.lock?.(false)
  }
}

// 滚出视口就停手（回到视口再重播）；比例要密一点，滚动时能及时收手。
const KEEP_RATIO = 0.3
const RATIOS = Array.from({ length: 51 }, (_, index) => index / 50)

onMounted(() => {
  // 用户要求减少动效时不播演示，界面保持静态并立即放开交互。
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    showReplay.value = true
    finished = true
    props.lock?.(false)
    return
  }
  props.lock?.(true)
  observeStage()
})

function observeStage() {
  observer?.disconnect()
  observer = new IntersectionObserver(([entry]) => {
    if (entry.intersectionRatio < KEEP_RATIO) {
      alive = false
      releaseDrag()
      return
    }
    // intro（点侧栏、看笔记、高亮项目卡）全在样板上半部，样板可见就能开演；
    // 需要底边的打字环节由 chatCycle 自己等。
    alive = true
    if (!looping && !finished) void loop()
  }, { threshold: RATIOS })
  if (root.value) observer.observe(root.value)
}

// cloneNode 不复制滚动位置。挂载副本后、复位真实界面前，同步所有嵌套滚动区。
function captureReplayFrame(stage: HTMLElement) {
  // 用无交互的末帧遮住复位过程，实际工作台只保留一个实例。
  const still = stage.cloneNode(true) as HTMLElement
  still.inert = true
  still.setAttribute('aria-hidden', 'true')
  still.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'))
  Object.assign(still.style, { position: 'absolute', inset: '0', zIndex: '1', pointerEvents: 'none' })
  stage.after(still)
  const originals = [stage, ...stage.querySelectorAll('*')]
  const copies = [still, ...still.querySelectorAll('*')]
  originals.forEach((node, index) => {
    if (node.scrollTop || node.scrollLeft) {
      copies[index]?.scrollTo({ top: node.scrollTop, left: node.scrollLeft, behavior: 'instant' })
    }
  })
  return still
}

// 仅复位演示数据和播放进度，保留已挂载的工作台与预览器。
async function replay() {
  const stage = figure.value
  if (looping || !showReplay.value || !stage) return
  showReplay.value = false
  props.lock?.(true)
  observer?.disconnect()
  const still = captureReplayFrame(stage)
  stage.style.opacity = '0'
  stage.inert = true
  try {
    if (props.kind === 'review') {
      stage.querySelector('.brief-sheet')?.dispatchEvent(new Event('review-reset'))
    } else if (props.kind === 'project') {
      const expanded = stage.querySelector<HTMLElement>('[data-path-folder] button[aria-expanded="true"]')
      expanded?.click()
      if (expanded) await sleep(workflowPace.read)
      stage.querySelector<HTMLElement>('.file-browser-toolbar .segment-tab')?.click()
    } else {
      await props.revert?.()
      props.reset?.()
    }
    await nextTick()
    await sleep(workflowPace.chatTransition)
    if (!stage.isConnected) return
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const timing = { duration: workflowPace.cursorMove, easing: 'ease-in-out', fill: 'forwards' as const }
      const fades = [stage.animate({ opacity: [0, 1] }, timing), still.animate({ opacity: [1, 0] }, timing)]
      await Promise.all(fades.map(fade => fade.finished))
      fades.forEach(fade => fade.cancel())
    }
  } finally {
    stage.style.opacity = ''
    stage.inert = false
    still.remove()
  }
  if (!stage.isConnected) return
  finished = introDone = commandDone = secondDone = false
  observeStage()
}

function takeOver(event: Event) {
  if (!event.isTrusted || finished || showReplay.value) return
  if (props.kind !== 'chat' || props.once) return
  if (!looping) showReplay.value = true
  finished = true
  alive = false
  observer?.disconnect()
  cursor.value?.hide()
  props.lock?.(false)
}

onBeforeUnmount(() => {
  finished = true
  alive = false
  releaseDrag()
  cursor.value?.hide()
  props.lock?.(false)
  observer?.disconnect()
})
</script>

<template>
  <div ref="root" v-bind="$attrs" class="demo-figure" @click.capture="takeOver" @pointerdown.capture="takeOver" @keydown.capture="takeOver">
    <div ref="figure" :class="[frame === 'hero' ? 'hero-mock' : 'app-figure', { 'is-project-window': kind === 'project' }]"><slot /></div>
    <DemoCursor v-if="cursor !== false" ref="cursor" />
  </div>
  <button v-if="replayLabel" class="home-replay" :class="{ 'is-visible': showReplay }" type="button"
    :disabled="!showReplay" @click="replay">
    <RiRefreshLine aria-hidden="true" />{{ replayLabel }}
  </button>
</template>
