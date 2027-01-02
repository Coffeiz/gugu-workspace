<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, type PropType } from 'vue'
import { initializeTheme } from '@/composables/core/useTheme'
import { runtime } from '@/interaction/runtime'
import { provideRuntime } from '@/interaction/runtime/vue'
import { provideMailInboxStatus } from '@/views/Mail/useMailInboxStatus'
import GlobalSearch from '@/components/common/layout/GlobalSearch.vue'
import DesktopSidebar from '@desktop/shell/components/DesktopSidebar.vue'
import { useDesktopSidebar } from '@desktop/shell/composables/useDesktopSidebar'
import ExternalAgents from '@desktop/external-agents/index.vue'
import DemoCursor from '../components/DemoCursor.vue'
import { agentPace, workflowPace } from '../motion/pace'
import avatar from '/brand/app-icon-light.svg'
import IPhoneChat from './IPhoneChat.vue'
import { provideStory, type Channel } from './agentFixtures'

const props = defineProps({
  mode: { type: String as PropType<'interactive' | 'capture' | 'playback'>, required: true },
  channel: { type: String as PropType<Channel>, default: 'telegram' },
  still: Boolean,
})
const emit = defineEmits<{ ready: [play: () => void]; finished: []; failed: [error: unknown] }>()
const embedded = props.mode === 'playback'
const host = ref<HTMLElement>()
const cursor = ref<InstanceType<typeof DemoCursor>>()
const scene = ref<HTMLElement>()
const width = ref(0)
const narrow = computed(() => embedded && width.value <= 680)
const ratio = computed(() => width.value / (narrow.value ? 1192 : 1540))
const phoneScale = computed(() => Math.min(0.8, width.value / 340))
const height = computed(() => (narrow.value ? 760 * ratio.value + 624 * phoneScale.value : 820 * ratio.value))
const story = provideStory(props.channel, props.still)

// 录制窗口独立设置主题，嵌入页面沿用宿主。
if (!embedded) initializeTheme('light', 'neutral')
provideRuntime(runtime)
provideMailInboxStatus()
const { phase, channel, english, request, ack, summary, gugu, locale } = story
const messages = computed(() =>
  [
    { id: 'request', mine: true, text: request },
    { id: 'ack', text: ack },
    { id: 'result', text: summary },
  ].slice(0, phase.value >= 5 ? 3 : phase.value >= 1 ? 2 : 1),
)
const { minWidth, maxWidth } = useDesktopSidebar()
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
let disposed = false
let playing = false
let observer: MutationObserver | undefined
let resize: ResizeObserver | undefined
let readyTimeout: ReturnType<typeof setTimeout> | undefined
async function click(selector: string, pause: number) {
  if (disposed) return
  const target = scene.value?.querySelector<HTMLElement>(selector)
  if (!target || !cursor.value) throw new Error('Missing demo control: ' + selector)
  await cursor.value.moveTo(target)
  await delay(workflowPace.actionGap)
  if (disposed || !cursor.value) return
  const feedback = cursor.value.click()
  await delay(workflowPace.cursorDown)
  if (!disposed) target.click()
  await feedback
  await delay(pause)
}

async function play() {
  if (playing || disposed || props.still) return
  playing = true
  try {
    await delay(workflowPace.heroDelay)
    if (disposed) return
    phase.value = 1
    await delay(agentPace.acknowledge)
    phase.value = 2
    await click('.tool-activity .activity-summary', agentPace.dispatch)
    phase.value = 3
    await click('.ea-page .exp-session-item:nth-child(2)', agentPace.layout)
    phase.value = 4
    await click('.ea-page .exp-session-item:nth-child(3)', agentPace.signup)
    await click('.ea-page .exp-session-item:nth-child(1)', agentPace.return)
    cursor.value?.hide()
    phase.value = 5
    await delay(agentPace.summary)
    if (!disposed) emit('finished')
  } catch (error) {
    cursor.value?.hide()
    if (!disposed) emit('failed', error)
  }
}

onMounted(async () => {
  const root = host.value!
  if (embedded) {
    resize = new ResizeObserver(([entry]) => {
      width.value = entry.contentRect.width
    })
    resize.observe(root)
    width.value = root.clientWidth
  }
  await nextTick()
  await Promise.all([
    document.fonts.ready,
    ...Array.from(root.querySelectorAll('img'), (img) => img.decode().catch(() => {})),
  ])
  if (disposed) return
  // 静态末帧不操作工具卡，无需等待播放控件。
  if (props.still) {
    emit('ready', play)
    return
  }
  const ready = () => {
    if (!root.querySelector('.tool-activity .activity-summary') || !root.querySelector('.chat-model-picker'))
      return
    observer?.disconnect()
    clearTimeout(readyTimeout)
    emit('ready', play)
  }
  readyTimeout = setTimeout(() => {
    observer?.disconnect()
    emit('failed', new Error('Agent demo controls did not mount'))
  }, 15000)
  observer = new MutationObserver(ready)
  observer.observe(root, { childList: true, subtree: true })
  ready()
})
onUnmounted(() => {
  disposed = true
  clearTimeout(readyTimeout)
  observer?.disconnect()
  resize?.disconnect()
})
</script>

<template>
  <div
    ref="host"
    class="agent-stage"
    :class="{ embedded, narrow }"
    :style="embedded ? { height: narrow ? `calc(${height}px + var(--device-gap))` : height + 'px', '--scale': ratio, '--phone-scale': phoneScale } : undefined"
  >
    <div ref="scene" class="scene" :inert="embedded">
      <div class="desktop" :style="{ '--nav-width': minWidth + 'px' }">
        <div class="rail" inert>
          <DesktopSidebar
            active-section="agents"
            compact
            :unread-notifications="0"
            :width="minWidth"
            :min-width="minWidth"
            :max-width="maxWidth"
          />
        </div>
        <header class="bar" inert><i /><i /><i /><GlobalSearch desktop class="topbar-search" /></header>
        <div class="panes desktop-workbench is-agents-workspace" :inert="phase < 5"><ExternalAgents /></div>
      </div>
      <IPhoneChat
        :avatar="avatar"
        :japanese="locale === 'ja-JP'"
        :channel="channel"
        :english="english"
        :title="gugu"
        :messages="messages"
      />
    </div>
    <DemoCursor ref="cursor" />
  </div>
</template>
<style scoped>
.agent-stage {
  position: relative;
  width: 100%;
}
.embedded {
  overflow: hidden;
}
.embedded .scene {
  width: 1540px;
  transform: scale(var(--scale));
  padding-top: 14px;
  --overlap: 54px;
}
.embedded .desktop {
  border-color: var(--border-strong);
  box-shadow: 0 4px 16px #0002;
}
.embedded .scene > .iphone {
  margin-top: 142px;
}
.narrow { --device-gap: var(--space-xl, 24px); }
.narrow .scene {
  display: block;
  width: 100%;
  transform: none;
  padding: 0;
  --overlap: 0px;
}
.narrow .desktop {
  position: absolute;
  top: calc(624px * var(--phone-scale) + var(--device-gap));
  transform-origin: top left;
  transform: scale(var(--scale));
}
.narrow .scene > .iphone {
  position: absolute;
  left: 50%;
  top: 0;
  margin: 0;
  transform-origin: top center;
  transform: translateX(-50%) scale(var(--phone-scale));
}

.scene {
  width: 1600px;
  height: 900px;
  transform: scale(0.8);
  transform-origin: top left;
  display: flex;
  justify-content: center;
  padding-top: 40px;
  --overlap: 86px;
}
/* 窗口延伸到手机后方，消息和操作区仍保持完整可见。 */
.scene > .iphone {
  position: relative;
  margin: 192px 0 0 calc(-1 * var(--overlap));
  filter: drop-shadow(-12px 14px 16px #241a322b);
}
.panes :deep(.chat-composer-tools),
.panes :deep(.chat-messages),
.panes :deep(.ea-messages) {
  margin-inline-end: var(--overlap);
}
.desktop {
  --desktop-topbar-height: 52px;
  --desktop-workspace-edge: var(--space-xs);
  --desktop-workspace-inset: var(--space-sm);
  display: grid;
  grid-template-columns: var(--nav-width) minmax(0, 1fr);
  grid-template-rows: var(--desktop-topbar-height) minmax(0, 1fr);
  width: calc(1136px + var(--overlap) + var(--nav-width));
  --desktop-shell-corner: 20px;
  height: 760px;
  overflow: hidden;
  background: #faf9f9e8;
  border: 1px solid #ffffffbd;
  border-radius: var(--desktop-shell-corner);
  box-shadow:
    0 20px 46px #2827422b,
    0 2px 7px #26334c1c;
}
.rail {
  grid-area: 1 / 1 / 3 / 2;
  display: grid;
  min-height: 0;
}
.bar {
  grid-area: 1 / 1 / 2 / 3;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 52px;
  padding-left: 18px;
  position: relative;
}
.topbar-search {
  position: absolute;
  left: 50%;
  width: min(400px, 48%);
  max-width: none;
  margin: 0;
  transform: translateX(-50%);
}
.topbar-search :deep(.search-input) {
  height: 36px;
  min-height: 36px;
}
.bar i {
  width: 12px;
  height: 12px;
  background: #fc605c;
  border-radius: 100%;
}
.bar i:nth-child(2) {
  background: #ffbc40;
}
.bar i:nth-child(3) {
  background: #34c849;
}
/* 对齐桌面 Shell 的浅色 L2 工作区，导航和搜索栏留在外层。 */
.panes {
  position: relative;
  grid-area: 2 / 2;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  margin: 0 var(--desktop-workspace-edge) var(--desktop-workspace-edge) 0;
  padding: var(--desktop-workspace-inset);
  border: 1px solid rgb(0 0 0 / 7%);
  border-radius: var(--radius-md);
  border-bottom-right-radius: calc(var(--desktop-shell-corner) - var(--desktop-workspace-edge));
  background: rgb(250 250 250 / 75%);
  box-shadow: 0 12px 34px rgb(0 0 0 / 8%);
}
</style>
