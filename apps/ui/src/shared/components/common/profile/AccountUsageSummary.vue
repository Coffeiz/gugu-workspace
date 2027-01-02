<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { RemoteCreditBalances } from '@gugu/auth/contracts'

const props = defineProps<{
  summary?: RemoteCreditBalances | null
  loading?: boolean
}>()

const { t, locale } = useI18n()

const planLabel = computed(() => {
  const plan = props.summary?.plan
  return plan && plan !== 'free' ? plan.toUpperCase() : t('auth.freeMembership')
})

const remainingPercent = computed(() => {
  const total = props.summary?.monthlyFree ?? 0
  if (!total) return 0
  const remaining = Math.min(Math.max(props.summary?.freeRemaining ?? 0, 0), total)
  return Math.round((remaining / total) * 100)
})

const paidLabel = computed(() => {
  if (!props.summary) return t(props.loading ? 'auth.creditBalanceLoading' : 'auth.creditBalanceUnavailable')
  return props.summary.paid.toLocaleString(locale.value, { maximumFractionDigits: 1 })
})
</script>

<template>
  <div class="usage-summary">
    <strong v-if="summary" class="usage-summary-plan">{{ planLabel }}</strong>
    <div v-if="summary && summary.monthlyFree > 0" class="usage-summary-window">
      <div class="usage-summary-line">
        <span>{{ t('profileGuguUi.monthlyFreeCredits') }}</span>
        <strong>{{ remainingPercent }}%</strong>
      </div>
      <div class="usage-summary-track" aria-hidden="true">
        <div :style="{ width: remainingPercent + '%' }" />
      </div>
    </div>
    <div class="usage-summary-line usage-summary-credits">
      <span>{{ t('auth.creditBalance') }}</span>
      <strong>{{ paidLabel }}</strong>
    </div>
  </div>
</template>

<style scoped>
.usage-summary {
  display: grid;
  gap: var(--space-sm);
  font-size: var(--font-size-xs);
  color: var(--content-primary);
  font-variant-numeric: tabular-nums;
}
.usage-summary-plan {
  font-weight: var(--font-weight-semibold);
}
.usage-summary-window {
  display: grid;
  gap: 5px;
}
.usage-summary-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
}
.usage-summary-line > span {
  color: var(--content-secondary);
}
.usage-summary-line > strong {
  font-weight: var(--font-weight-medium);
  color: var(--content-primary);
}
.usage-summary-track {
  height: 4px;
  background: var(--content-divider);
  border-radius: var(--radius-pill);
  overflow: hidden;
}
.usage-summary-track > div {
  height: 100%;
  background: var(--content-secondary);
  border-radius: inherit;
}
.usage-summary-credits {
  padding-top: var(--space-xs);
  border-top: 1px solid var(--content-divider);
}
@media (prefers-reduced-motion: no-preference) {
  .usage-summary-track > div { transition: width 300ms ease; }
}
</style>
