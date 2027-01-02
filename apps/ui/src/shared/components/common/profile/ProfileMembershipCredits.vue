<script lang="ts">
import type { RemoteCreditBalances } from '@gugu/auth/contracts'

const cachedBalances = new WeakMap<() => Promise<RemoteCreditBalances | null>, { epoch: number; data: RemoteCreditBalances }>()
</script>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import SkeletonBlock from '@/components/common/feedback/skeleton/SkeletonBlock.vue'
import { getAccountBoundaryEpoch } from '@/utils/accountBoundary'

const props = defineProps<{ load: () => Promise<RemoteCreditBalances | null> }>()
const { t, locale } = useI18n()
const initial = cachedBalances.get(props.load)
const initialData = initial?.epoch === getAccountBoundaryEpoch() ? initial.data : null
const balances = shallowRef<RemoteCreditBalances | null>(initialData)
const state = ref<'loading' | 'ready' | 'error' | 'unavailable'>(initialData ? 'ready' : 'loading')
let active = true

const monthlyPercent = computed(() => {
  const total = balances.value?.monthlyFree ?? 0
  if (!total) return 0
  const remaining = Math.min(Math.max(balances.value?.freeRemaining ?? 0, 0), total)
  return Math.round((remaining / total) * 100)
})

async function refresh() {
  const epoch = getAccountBoundaryEpoch()
  if (!balances.value) state.value = 'loading'
  try {
    const result = await props.load()
    if (!active || epoch !== getAccountBoundaryEpoch()) return
    balances.value = result
    if (result) {
      cachedBalances.set(props.load, { epoch, data: result })
      state.value = 'ready'
    } else {
      cachedBalances.delete(props.load)
      state.value = 'unavailable'
    }
  } catch {
    if (active && !balances.value) state.value = 'error'
  }
}

function format(amount: number) {
  return new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }).format(amount)
}

onMounted(refresh)
onUnmounted(() => { active = false })
</script>

<template>
  <section v-if="state !== 'unavailable'" class="pm-section membership-credits">
    <div v-if="state === 'error'" class="summary-card summary-error" role="status">
      <span>{{ t('profileGuguUi.creditsLoadFailed') }}</span>
      <ActionButton size="sm" variant="secondary" fit @click="refresh">{{ t('profileGuguUi.creditsRetry') }}</ActionButton>
    </div>
    <div v-else class="summary-grid" :aria-busy="state === 'loading'">
      <section v-if="state === 'loading' || balances?.plan" class="summary-card">
        <h3>{{ t('auth.membership') }}</h3>
        <SkeletonBlock v-if="state === 'loading'" style="--skeleton-width: 90px; --skeleton-height: 20px" />
        <template v-else-if="balances">
          <strong class="membership-level">{{ balances.plan === 'free' ? t('auth.freeMembership') : balances.plan?.toUpperCase() }}</strong>
          <div v-if="balances.monthlyFree > 0" class="monthly-quota">
            <div class="monthly-quota-row">
              <span>{{ t('profileGuguUi.monthlyFreeCredits') }}</span>
              <strong>{{ monthlyPercent }}%</strong>
            </div>
            <div class="monthly-meter" aria-hidden="true"><span :style="{ width: monthlyPercent + '%' }" /></div>
          </div>
        </template>
      </section>
      <section class="summary-card">
        <h3>{{ t('auth.creditBalance') }}</h3>
        <SkeletonBlock v-if="state === 'loading'" style="--skeleton-width: 100px; --skeleton-height: 26px" />
        <template v-else-if="balances">
          <div class="credit-total"><strong>{{ format(balances.paid) }}</strong> {{ t('profileGuguUi.creditsUnit') }}</div>
          <dl class="credit-breakdown">
            <div><dt>{{ t('profileGuguUi.paidCredits') }}</dt><dd>{{ format(balances.paid) }}</dd></div>
          </dl>
        </template>
      </section>
    </div>
  </section>
</template>

<style scoped>
.membership-credits { padding-block-end: 0; }
.summary-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: var(--space-sm); }
.summary-card {
  display: grid; align-content: start; gap: var(--space-sm); min-width: 0;
  padding: var(--space-md); border: 1px solid var(--subpanel-border);
  border-radius: var(--radius-sm); background: var(--subpanel-bg);
}
.summary-card h3 { margin: 0; font-size: var(--font-size-xs); color: var(--content-secondary); }
.membership-level { font-size: var(--font-size-lg); }
.monthly-quota { display: grid; gap: var(--space-xs); }
.monthly-quota-row { display: flex; align-items: center; justify-content: space-between; font-size: var(--font-size-xs); color: var(--content-secondary); font-variant-numeric: tabular-nums; }
.monthly-quota-row strong { color: var(--content-primary); font-weight: var(--font-weight-medium); }
.monthly-meter { height: 4px; border-radius: var(--radius-pill); background: var(--content-divider); overflow: hidden; }
.monthly-meter > span { display: block; height: 100%; border-radius: inherit; background: var(--content-secondary); }
@media (prefers-reduced-motion: no-preference) {
  .monthly-meter > span { transition: width 300ms ease; }
}
.credit-total, .credit-breakdown { font-variant-numeric: tabular-nums; }
.credit-total { color: var(--content-secondary); font-size: var(--font-size-xs); }
.credit-total strong { font-size: 26px; line-height: 1; color: var(--content-primary); }
.credit-breakdown { display: flex; flex-wrap: wrap; gap: var(--space-xs) var(--space-md); margin: 0; font-size: var(--font-size-xs); }
.credit-breakdown div { display: flex; gap: var(--space-xs); }
.credit-breakdown dt { color: var(--content-secondary); }
.credit-breakdown dd { margin: 0; }
.summary-error { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; }
</style>
