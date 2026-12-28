<template>
  <div class="chat-empty-hero">
    <div v-if="$slots.icon" class="chat-empty-hero__icon" aria-hidden="true">
      <slot name="icon" />
    </div>
    <h2 class="chat-empty-hero__title">{{ title }}</h2>
    <p v-if="subtitle" class="chat-empty-hero__subtitle">{{ subtitle }}</p>
    <div v-if="$slots.actions" class="chat-empty-hero__actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<script setup lang="ts">
defineProps({
  title: {
    type: String,
    required: true,
  },
  subtitle: {
    type: String,
    default: '',
  },
})
</script>

<style scoped>
.chat-empty-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-md);
  width: 100%;
  min-width: 0;
  margin: auto;
  padding: var(--space-xl) var(--space-lg) clamp(24px, 10%, 72px);
  box-sizing: border-box;
  text-align: center;
  user-select: none;
}

.chat-empty-hero__icon {
  display: grid;
  place-items: center;
  color: var(--content-tertiary);
  opacity: 0.72;
  margin-bottom: var(--space-xs);
}

.chat-empty-hero__title {
  margin: 0;
  max-width: 30ch;
  color: var(--content-body);
  font-size: clamp(18px, 2vw, 22px);
  font-weight: var(--font-weight-medium);
  line-height: var(--line-height-tight);
  letter-spacing: -0.015em;
  overflow-wrap: break-word;
}

.chat-empty-hero__subtitle {
  margin: 0;
  max-width: 44ch;
  color: var(--content-tertiary);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-regular);
  line-height: var(--line-height-body);
  overflow-wrap: break-word;
}

.chat-empty-hero__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--space-sm);
  margin-top: var(--space-sm);
}
</style>
