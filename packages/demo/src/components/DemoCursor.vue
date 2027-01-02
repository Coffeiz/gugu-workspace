<script setup lang="ts">
// 演示光标：只用来引导视线，不替代任何应用界面，也不发业务事件。
// 每一下点击都由调用方派发到真实元素上（el.click()），所以展开窗口、聚焦输入区、
// 发送、切换视图都是真实组件自己处理的；光标自己只负责移动和按下时的涟漪。
// 光标上不带任何文字：步骤说明由演示下方的分步条承担，光标只留箭头与点击效果。
import { ref } from 'vue'
import { workflowPace } from '../motion/pace'

// 箭头尖端在 24×24 视图里的位置：位移要把尖端对到目标点上。
const TIP_X = 3
const TIP_Y = 2

const el = ref<HTMLElement | null>(null)
const ripple = ref<HTMLElement | null>(null)
const visible = ref(false)
const pressing = ref(false)
const duration = ref(0)
const pos = ref({ x: 0, y: 0 })

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** 光标是绝对定位的，坐标基准就是它的 offsetParent（.demo-figure）。 */
function origin() {
  const parent = el.value?.offsetParent
  return parent instanceof HTMLElement ? parent.getBoundingClientRect() : null
}

function pointOf(target: Element, dx: number, dy: number) {
  const base = origin()
  if (!base) return null
  const box = target.getBoundingClientRect()
  return { x: box.left - base.left + box.width * dx, y: box.top - base.top + box.height * dy }
}

/** 移到目标元素上的某一点；dx / dy 是相对元素宽高的落点比例。 */
async function moveTo(target: Element, opts: { dx?: number; dy?: number } = {}) {
  const next = pointOf(target, opts.dx ?? 0.5, opts.dy ?? 0.5)
  if (!next) return
  if (!visible.value) {
    // 第一次出现：先落在目标右下方，再滑过去，避免从容器左上角横穿整个舞台。
    duration.value = 0
    pos.value = { x: next.x + 96, y: next.y + 64 }
    visible.value = true
    await sleep(workflowPace.cursorAppear)
  }
  duration.value = workflowPace.cursorMove
  pos.value = next
  await sleep(workflowPace.cursorMove)
}

/** 按下反馈：箭头缩一下，尖端出一圈涟漪。不派发任何事件。 */
async function click() {
  pressing.value = true
  ripple.value?.classList.remove('is-on')
  void ripple.value?.offsetWidth // 重启动画
  ripple.value?.classList.add('is-on')
  await sleep(workflowPace.cursorDown)
  pressing.value = false
  await sleep(workflowPace.cursorUp)
}

function hide() { visible.value = false }
function show() { visible.value = true }

defineExpose({ moveTo, click, hide, show })
</script>

<template>
  <div ref="el" class="demo-cursor" :class="{ 'is-visible': visible, 'is-pressing': pressing }" aria-hidden="true"
    :style="{ transform: `translate3d(${pos.x - TIP_X}px, ${pos.y - TIP_Y}px, 0)`, '--cursor-duration': `${duration}ms` }">
    <span ref="ripple" class="demo-cursor-ripple"></span>
    <svg class="demo-cursor-arrow" width="24" height="24" viewBox="0 0 24 24">
      <path d="M3 2v16.5l4.4-4.1 3 6.8 2.8-1.2-3-6.7h6z" fill="currentColor" stroke="#fff" stroke-width="1.5" stroke-linejoin="round" />
    </svg>
  </div>
</template>

<style scoped>
/* 光标：绝对定位在 .demo-figure 里，位移由脚本按目标元素的真实位置算。 */
.demo-cursor {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 2147483647;
  pointer-events: none;
  opacity: 0;
  color: var(--text-primary);
  transition:
    transform var(--cursor-duration, var(--demo-ripple-duration, 420ms)) var(--motion-ease-emphasis),
    opacity var(--motion-hover-control) linear;
  will-change: transform;
}
.demo-cursor.is-visible { opacity: 1; }
.demo-cursor-arrow {
  display: block;
  filter: drop-shadow(0 2px 3px rgb(0 0 0 / 32%));
  transform-origin: 3px 2px;
  transition: transform var(--motion-hover-micro) var(--motion-ease-standard);
}
.demo-cursor.is-pressing .demo-cursor-arrow { transform: scale(.84); }
.demo-cursor-ripple {
  position: absolute;
  top: 2px;
  left: 3px;
  width: 36px;
  height: 36px;
  translate: -50% -50%;
  border-radius: 50%;
  border: 2px solid var(--action-primary, currentColor);
  background: color-mix(in srgb, var(--action-primary, currentColor) 16%, transparent);
  opacity: 0;
  transform: scale(.25);
}
.demo-cursor-ripple.is-on { animation: demo-cursor-ripple var(--demo-ripple-duration, 420ms) var(--motion-ease-emphasis) forwards; }
@keyframes demo-cursor-ripple {
  from { opacity: .9; transform: scale(.25); }
  to { opacity: 0; transform: scale(1.25); }
}
 .demo-cursor[data-dragging] .demo-cursor-arrow { transform: scale(.84); }
.demo-cursor[data-dragging] { transition: transform 690ms cubic-bezier(.42,0,.2,1); }
</style>
