<template>
  <div class="stat-card glass-card">
    <div class="stat-label">{{ label }}</div>
    <div class="stat-value">{{ value }}</div>
    <div class="stat-sub">
      <span :class="subClass">{{ subPrefix }}</span>
      {{ subText }}
    </div>
    <div class="stat-glow" :style="{ background: glowColor }" />
  </div>
</template>

<script setup lang="ts">
defineProps({
  label:     String,
  value:     [String, Number],
  subPrefix: String,
  subText:   String,
  subClass:  { type: String, default: 'up' },
  glowColor: { type: String, default: 'rgba(123,127,178,0.15)' },
})
</script>

<style scoped>
.stat-card {
  padding: 18px 20px;
  position: relative;
  overflow: hidden;
  cursor: default;
}
.stat-label {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  font-weight: var(--font-weight-medium);
  margin-bottom: var(--space-sm);
}
.stat-value {
  font-size: 30px;
  font-weight: var(--font-weight-semibold);
  line-height: 1;
  color: var(--text-primary);
}
.stat-sub {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  margin-top: 7px;
  display: flex;
  align-items: center;
  gap: var(--space-xs);
}
.stat-sub .up   { color: var(--color-success); font-weight: var(--font-weight-medium); }
.stat-sub .warn { color: var(--color-warning); font-weight: var(--font-weight-medium); }

.stat-glow {
  position: absolute;
  top: -20px; right: -20px;
  width: 80px; height: 80px;
  border-radius: 50%;
}
</style>
