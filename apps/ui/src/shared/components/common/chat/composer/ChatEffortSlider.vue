<template>
  <div v-if="efforts.length > 1 || persistent !== undefined" class="chat-effort" :style="{ '--steps': efforts.length }" @mousedown.stop @click.stop>
    <div class="effort-heading">
      <span>{{ t('profileByokUi.thinkingIntensity') }}</span>
      <strong :class="{ persistent }" :title="efforts[preview]?.label">{{ persistent && pending === null ? t('profileByokUi.persistent') : efforts[preview] ? shortLabel(efforts[preview]) : '' }}</strong>
    </div>
    <div class="effort-row">
      <div v-if="efforts.length > 1" class="effort-levels" :class="{ muted: persistent && pending === null }">
        <div class="effort-scale" :class="{ pressed: pending !== null }"
          :style="{ '--fraction': position / (efforts.length - 1) }"
          @pointerenter="move" @pointerleave="hovered = null"
          @pointerdown="start" @pointermove="move" @pointerup="finish"
          @pointercancel="cancel" @lostpointercapture="cancel">
          <div ref="track" class="effort-track" aria-hidden="true">
            <i v-for="(option, i) in efforts" :key="option.value"
              :class="{ filled: i <= position, hovered: hovered === i }"></i>
            <b></b>
          </div>
          <input v-model.number="effortIndex" type="range" min="0" :max="efforts.length - 1" step="1"
            :aria-label="t('profileByokUi.thinkingIntensity')" :aria-valuetext="efforts[preview]?.label"
            @keydown.stop />
        </div>
        <div class="effort-labels">
          <button v-for="(option, i) in efforts" :key="option.value" type="button" :title="option.label"
            :class="{ hovered: hovered === i }"
            @pointerenter="hoverLabel($event, i)" @pointerleave="hovered = null"
            :aria-pressed="(!persistent || pending !== null) && i === preview" @click="selectLevel(i)">
            {{ shortLabel(option) }}
          </button>
        </div>
      </div>
      <button v-if="persistent !== undefined" type="button" class="effort-persistent"
        :title="t('profileByokUi.persistentMode')" :aria-label="t('profileByokUi.persistentMode')"
        :aria-pressed="persistent" @keydown.stop @click="emit('togglePersistent')">
        <span aria-hidden="true">∞</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useScrubberSnap } from '@/composables/useScrubberSnap'
import { nearestTick, tickPreview } from '@/utils/scrubberMotion'
import type { ThinkingOption } from '@/utils/llmThinkingOptions'

const props = withDefaults(defineProps<{ efforts: ThinkingOption[]; persistent?: boolean }>(), { persistent: undefined })
const effortIndex = defineModel<number>({ required: true })
const emit = defineEmits<{ togglePersistent: []; reselect: [index: number] }>()
function selectLevel(index: number) {
  if (props.persistent && index === effortIndex.value) emit('reselect', index)
  else effortIndex.value = index
}
const { t, locale } = useI18n()
const enShortEffort: Record<string, string> = {
  minimal: 'Min',
  low: 'Low',
  medium: 'Med',
  high: 'High',
  xhigh: 'XHigh',
  max: 'Max',
  ultra: 'Ultra',
}
function shortLabel(option: ThinkingOption) {
  if (option.value === 'default') return t('chatComposer.effortDefault')
  if (locale.value.startsWith('en') && option.value in enShortEffort) return enShortEffort[option.value]
  return option.label
}
const track = ref<HTMLElement>()
const hovered = ref<number | null>(null)
const pending = ref<number | null>(null)
const preview = computed(() => pending.value === null ? effortIndex.value : nearestTick(pending.value, props.efforts.length))
const { position, animate } = useScrubberSnap(effortIndex.value)
let drag: { id: number; left: number; width: number } | undefined

function start(event: PointerEvent) {
  if (event.button !== 0 || drag) return
  event.preventDefault()
  const bounds = track.value?.getBoundingClientRect()
  if (!bounds?.width) return
  const scale = event.currentTarget as HTMLElement
  hovered.value = null
  scale.setPointerCapture(event.pointerId)
  drag = { id: event.pointerId, left: bounds.left, width: bounds.width }
  move(event)
}
function hoverLabel(event: PointerEvent, index: number) {
  if (!drag && event.pointerType !== 'touch') hovered.value = index
}
function move(event: PointerEvent) {
  if (drag ? drag.id !== event.pointerId : event.pointerType === 'touch') return
  const bounds = drag ?? track.value?.getBoundingClientRect()
  if (!bounds?.width) return
  // 悬停与松手共用同一刻度边界，预览不改变已选档位。
  const raw = (event.clientX - bounds.left) * (props.efforts.length - 1) / bounds.width
  if (drag) pending.value = raw
  else hovered.value = nearestTick(raw, props.efforts.length)
}
function finish(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  // 快速松手时可能没有最后一次移动事件，直接按释放位置提交。
  move(event)
  drag = undefined
  selectLevel(preview.value)
  pending.value = null
}
function cancel(event: PointerEvent) {
  if (drag?.id !== event.pointerId) return
  drag = undefined
  pending.value = null
}
watch(
  () => pending.value === null ? effortIndex.value : tickPreview(pending.value, props.efforts.length),
  value => animate(value),
)
</script>

<style scoped>
.chat-effort {
  --thumb: 1.9em;
  --mode-gap: var(--space-xs);
  --scale-inset: max(0px, calc(50% / max(1, var(--steps)) - var(--thumb) / 2));
  min-width: min(76vw, max(17em, calc(var(--steps) * 3.6em)));
  margin-top: var(--space-xs); padding: var(--space-md) var(--space-xs) var(--space-xs);
  border-top: 1px solid var(--panel-divider); font-size: var(--font-size-xs); color: var(--content-secondary);
}
.effort-heading { display: flex; justify-content: space-between; align-items: center; gap: var(--space-md); padding-inline: var(--space-xs); white-space: nowrap; }
.effort-heading:has(+ .effort-row .effort-levels) { padding-inline: var(--space-xs); }
/* 有持续按钮时，扣除按钮和间隔对首档中心位置的影响。 */
.effort-heading:has(+ .effort-row .effort-persistent) { padding-inline-end: var(--space-xs); }
.effort-heading:has(+ .effort-row .effort-levels + .effort-persistent) {
  padding-inline-start: var(--space-xs);
}
.effort-heading strong { color: var(--content-primary); font-weight: var(--font-weight-semibold); }
.effort-row { display: flex; align-items: flex-start; gap: var(--mode-gap); }
.effort-levels { flex: 1; min-width: 0; }
.effort-levels.muted .effort-track::before { background: var(--switch-track-bg); }
.effort-levels.muted .effort-track b { opacity: .6; }
.effort-heading strong.persistent { color: var(--chat-persistent-fg); }
.effort-persistent {
  flex: none; display: grid; place-items: center; box-sizing: border-box;
  margin: var(--space-sm) var(--space-xs) 0 auto; padding: 0; width: var(--thumb); height: var(--thumb);
  font: inherit; border: 1px solid var(--panel-divider); border-radius: 50%;
  background: var(--action-soft); color: var(--content-primary); cursor: pointer;
}
.effort-persistent span { font-size: 1.5em; line-height: 1; }
.effort-persistent:hover { border-color: var(--chat-persistent-fg); }
.effort-persistent[aria-pressed=true] { background: var(--chat-persistent-fill); color: var(--content-on-accent); }
.effort-persistent:focus-visible { outline: 2px solid var(--chat-persistent-fg); outline-offset: 2px; }
.effort-scale {
  --track-height: calc(var(--thumb) * 0.95);
  touch-action: none; cursor: pointer; user-select: none;
  position: relative; margin: var(--space-sm) var(--space-xs) var(--space-xs); height: var(--thumb);
}
.effort-scale::before, .effort-track::before {
  content: ''; position: absolute; top: 50%; height: var(--track-height);
  transform: translateY(-50%); border-radius: var(--radius-pill);
}
.effort-scale::before { inset-inline: 0; background: var(--switch-track-bg); }
.effort-track {
  position: absolute; inset: 0 calc(var(--thumb) / 2); display: flex;
  justify-content: space-between; align-items: center;
}
/* 填充右端跟随球心，接近默认档时左端同步缩进，避免露出深色月牙。 */
.effort-track::before {
  left: max(calc(var(--thumb) / -2), calc(-100% * var(--fraction)));
  right: calc(100% * (1 - var(--fraction)));
  background: var(--action-primary-bg);
}
.effort-track i {
  position: relative; width: .35em; height: .35em; margin: 0 -.175em; border-radius: 50%;
  background: var(--content-secondary); opacity: .45;
}
.effort-track i.filled { background: var(--switch-thumb-bg); }
.effort-track i.hovered {
  opacity: 1; transform: scale(2);
  background: var(--content-primary);
}
.effort-levels:not(.muted) .effort-track i.filled.hovered { background: var(--switch-thumb-bg); }
.effort-track b {
  position: absolute; left: calc(100% * var(--fraction)); border-radius: 50%; background: var(--switch-thumb-bg);
  width: var(--thumb); height: var(--thumb); margin: 0 calc(var(--thumb) / -2);
  opacity: 1; box-shadow: 0 1px 4px color-mix(in srgb, var(--content-primary) 20%, transparent);
}
/* 指针只由轨道处理，原生 range 保留键盘与辅助技术操作。 */
.effort-scale input {
  position: absolute; inset: 0; width: 100%; height: 100%;
  margin: 0; opacity: 0; pointer-events: none;
}
.effort-scale:not(.pressed) .effort-track b { cursor: grab; }
.effort-scale.pressed { cursor: grabbing; }
@media (prefers-reduced-motion: no-preference) {
  .effort-track i, .effort-track b {
    transition: transform var(--motion-hover-control) var(--motion-ease-standard),
      opacity var(--motion-hover-control) var(--motion-ease-standard);
  }
  .effort-scale.pressed b { transform: scale(1.22); }
}
.effort-scale:has(input:focus-visible) { outline: 2px solid var(--action-primary-bg); outline-offset: 2px; }
.effort-labels { display: grid; grid-template-columns: repeat(var(--steps), minmax(0, 1fr)); column-gap: var(--space-xs); }
.effort-labels button {
  padding: var(--space-xs) 0; border: 0; background: transparent; color: inherit; font: inherit;
  border-radius: var(--radius-sm); cursor: pointer; overflow-wrap: anywhere;
}
.effort-labels button.hovered {
  color: var(--control-fg-strong);
}
.effort-labels button[aria-pressed=true] { font-weight: var(--font-weight-medium); color: var(--content-primary); }
</style>
