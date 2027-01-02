<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { quotaPercent, resetParts, windowDuration } from '@gugu/external-agents/contracts'
import { getLocale } from '@/i18n'
import Icon from '@/components/common/icons/Icon.vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import PopupMenu from '@/components/common/overlays/PopupMenu.vue'
import type { UsageSnapshot } from '../types'
import { local } from '../utils/locale'

const props = defineProps<{ inline?: boolean; state?: UsageSnapshot; wallet: boolean; name: string; model?: string }>()
const emit = defineEmits<{ retry: [] }>()
const anchor = ref<HTMLButtonElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const open = ref(false)
const pinned = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
const usage = computed(() => props.state?.usage)
const loading = computed(() => !props.state || props.state.refreshing)
const kind = computed(() => props.wallet ? local('账户余额', 'Balance', '残高') : local('剩余额度', 'Quota', '残り枠'))
const groups = computed(() => usage.value?.type === 'quota' ? usage.value.groups : [])
const active = computed(() => {
  const family = props.model?.match(/gemini|claude|gpt/i)?.[0]?.toLowerCase()
  return groups.value.find(group => family && group.name.toLowerCase().includes(family)) ?? groups.value[0]
})
const remaining = computed(() => {
  const windows = active.value?.windows.filter(w => !w.disabled)
  return windows?.length ? Math.min(...windows.map(w => w.remaining_percent)) : undefined
})
const credits = computed(() => {
  const credit = usage.value?.type === 'quota' && usage.value.credits
  if (!credit) return
  if (credit.unlimited) return local('无限', 'Unlimited', '無制限')
  if (credit.balance !== undefined) return credit.balance
  if (credit.has_credits !== undefined) return credit.has_credits
    ? local('可用', 'Available', '利用可能') : local('不可用', 'Unavailable', '利用不可')
})
const hasCredits = computed(() => credits.value !== undefined ||
  (usage.value?.type === 'quota' && usage.value.reset_credits !== undefined))
const period = (n: number) => n === 10080 ? local('每周', 'Weekly', '週間')
  : n % 60 === 0 ? local(n / 60 + ' 小时', windowDuration(n), n / 60 + ' 時間')
    : local(n + ' 分钟', windowDuration(n), n + ' 分')
const formatUpdatedAt = (time: number) => new Date(time).toLocaleString(local('zh-CN', 'en-US', 'ja-JP'), {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
})
const now = ref(Date.now())
// 隐藏面板不计时。仅在一小时内按秒更新，不触发客户端额度查询。
watch(() => (props.inline || open.value) ? groups.value : [], (visible, _, cleanup) => {
  let timeout: ReturnType<typeof setTimeout>
  const tick = () => {
    now.value = Date.now()
    const next = Math.min(...visible.flatMap(group => group.windows.map(w => Date.parse(w.reset_at ?? '') - now.value))
      .filter(ms => ms > 0))
    if (!Number.isFinite(next)) return
    const delay = next <= 3_600_000 ? Math.min(next, 1000) : Math.min(next - 3_600_000, 60_000)
    timeout = setTimeout(tick, delay)
  }
  tick()
  cleanup(() => clearTimeout(timeout))
}, { immediate: true })

const durationUnits = computed(() => {
  const locale = getLocale()
  return {
    second: new Intl.NumberFormat(locale, { style: 'unit', unit: 'second', unitDisplay: 'long' }),
    day: new Intl.NumberFormat(locale, { style: 'unit', unit: 'day', unitDisplay: 'long' }),
    hour: new Intl.NumberFormat(locale, { style: 'unit', unit: 'hour', unitDisplay: 'long' }),
    minute: new Intl.NumberFormat(locale, { style: 'unit', unit: 'minute', unitDisplay: 'long' }),
  }
})

function resetRemaining(time: string) {
  const duration = resetParts(time, now.value).map(([unit, n]) => durationUnits.value[unit].format(n)).join(' ')
  return duration ? local('距重置', 'Resets in', 'リセットまで') + ' · ' + duration
    : local('已到重置时间', 'Reset due', 'リセット時刻に到達')
}
const money = (amount: number, currency: string) => new Intl.NumberFormat(local('zh-CN', 'en-US', 'ja-JP'),
  { style: 'currency', currency, maximumFractionDigits: 6 }).format(amount)

function hide() {
  clearTimeout(timer)
  pinned.value = open.value = false
}
function enter() {
  clearTimeout(timer)
  if (!open.value) timer = setTimeout(() => { open.value = true }, 200)
}
function leave() {
  clearTimeout(timer)
  if (!pinned.value) timer = setTimeout(hide, 150)
}
function toggle() {
  clearTimeout(timer)
  if (pinned.value) hide()
  else pinned.value = open.value = true
}
function outside(e: Event) {
  const target = e.target as Node
  if (!anchor.value?.contains(target) && !panel.value?.contains(target)) hide()
}
function escape(e: KeyboardEvent) {
  if (e.key === 'Escape') hide()
}
watch(open, (visible, _, cleanup) => {
  if (!visible) return
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('focusin', outside)
  document.addEventListener('keydown', escape)
  cleanup(() => {
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('focusin', outside)
    document.removeEventListener('keydown', escape)
  })
})
onScopeDispose(() => clearTimeout(timer))
</script>

<template>
  <button v-if="!inline" ref="anchor" type="button" class="usage-trigger" :aria-expanded="open"
    :aria-label="name + ' · ' + (remaining !== undefined ? local('剩余', 'Remaining ', '残り') + quotaPercent(remaining) : kind)" :class="{ warning: state?.expired }"
    @mouseenter="enter" @mouseleave="leave" @focus="enter" @blur="leave" @click.stop="toggle">
    <svg v-if="remaining !== undefined" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
      <circle cx="8" cy="8" r="6" :opacity="remaining === 0 ? 1 : 0.22" :class="{ danger: remaining === 0 }" />
      <circle cx="8" cy="8" r="6" pathLength="100" transform="rotate(-90 8 8)"
        :stroke-dasharray="remaining + ' 100'" :class="{ danger: remaining < 5, warning: remaining >= 5 && remaining <= 20 }" />
    </svg>
    <Icon v-else :name="wallet || hasCredits ? 'resource.wallet' : loading ? 'status.loading' : 'status.warning'" :size="14" />
  </button>
  <component :is="inline ? 'div' : PopupMenu" v-bind="inline ? {} : { show: open, anchor, placement: 'top' }">
    <div ref="panel" class="usage-detail" :class="{ inline }" @mouseenter="!inline && enter()" @mouseleave="!inline && leave()">
      <section v-if="!usage" role="status">
        <strong>{{ name }}</strong>
        <div class="usage-line">
          <span v-if="loading">{{ local('正在查询…', 'Checking…', '確認中…') }}</span>
          <template v-else>
            <span>{{ kind + local('暂不可用', ' unavailable', 'を取得できません') }}</span>
            <ActionButton fit variant="secondary" @click="emit('retry')">
              {{ local('重试', 'Retry', '再試行') }}
            </ActionButton>
          </template>
        </div>
      </section>
      <template v-else-if="usage.type === 'quota'">
        <section v-for="group in groups" :key="group.name">
          <strong>{{ group.name }}</strong>
          <div v-for="item in group.windows" :key="item.window_minutes" class="usage-window">
            <div class="usage-line">
              <span>{{ period(item.window_minutes) }}</span>
              <span v-if="item.disabled">{{ local('已停用', 'Disabled', '無効') }}</span>
              <span v-else>{{ local('剩余', 'Remaining', '残り') }} {{ quotaPercent(item.remaining_percent) }}</span>
            </div>
            <div v-if="!item.disabled" class="track"><div :style="{ width: item.remaining_percent + '%' }" /></div>
            <small v-if="item.reset_at">{{ resetRemaining(item.reset_at) }}</small>
          </div>
        </section>
        <section v-if="hasCredits">
          <div v-if="credits !== undefined" class="usage-line">
            <span>{{ local('额外积分', 'Credits', 'クレジット') }}</span>
            <strong>{{ credits }}</strong>
          </div>
          <div v-if="usage.reset_credits !== undefined" class="usage-line">
            <span>{{ local('可用重置券', 'Available resets', 'リセット可能回数') }}</span>
            <strong>{{ usage.reset_credits }}</strong>
          </div>
        </section>
      </template>
      <section v-else>
        <strong>{{ name }}</strong>
        <div v-for="wallet in usage.wallets" :key="wallet.currency + wallet.bonus" class="usage-line">
          <span>{{ wallet.bonus ? local('赠金余额', 'Bonus balance', 'ボーナス残高') : local('充值余额', 'Paid balance', 'チャージ残高') }}</span>
          <strong>{{ money(wallet.balance, wallet.currency) }}</strong>
        </div>
      </section>
      <section v-if="usage && state?.updatedAt" class="usage-line">
        <small>
          <span v-if="state.expired" class="warning">{{ local('数据已过期', 'Outdated', '期限切れ') }} · </span>
          <span v-else-if="state.failed" class="warning">{{ local('刷新失败', 'Refresh failed', '更新失敗') }} · </span>
          {{ local('更新于', 'Updated', '更新') }} {{ formatUpdatedAt(state.updatedAt) }}
        </small>
        <small v-if="loading">{{ local('更新中…', 'Updating…', '更新中…') }}</small>
        <ActionButton v-else-if="state.failed || state.expired" fit variant="secondary" @click="emit('retry')">
          {{ local('重试', 'Retry', '再試行') }}
        </ActionButton>
      </section>
    </div>
  </component>
</template>

<style scoped>
.usage-trigger {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--content-secondary);
  cursor: pointer;
}
.usage-trigger:is(:hover, [aria-expanded="true"]) { background: var(--surface-soft); color: var(--content-primary); }
.warning { color: var(--status-warning); }
.danger { color: var(--status-danger); }
.usage-detail { width: min(224px, 75vw); padding: var(--space-sm); font-size: var(--font-size-xs); color: var(--content-primary); font-variant-numeric: tabular-nums; }
section + section { border-top: 1px solid var(--content-divider); margin-top: var(--space-md); padding-top: var(--space-md); }
.usage-detail.inline { width: auto; padding: var(--settings-divider-gap) 0 0; }
.inline section + section {
  border-color: var(--panel-divider);
  margin-top: var(--settings-divider-gap);
  padding-top: var(--settings-divider-gap);
}
.usage-window, section > .usage-line:not(:first-child) { margin-top: var(--space-sm); }
.usage-line { display: flex; justify-content: space-between; gap: var(--space-sm); }
.track { height: 4px; margin: 5px 0; background: var(--content-divider); border-radius: var(--radius-pill); }
.track > div { height: 100%; background: var(--content-secondary); border-radius: inherit; }
small { color: var(--content-secondary); font-size: var(--font-size-xs); }
@media (prefers-reduced-motion: no-preference) {
  circle { transition: stroke-dasharray 300ms ease; }
  .track > div { transition: width 300ms ease; }
}
</style>
