<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps({ source: String, group: Boolean })
const { t } = useI18n()
const platform = computed(() => {
  switch (props.source) {
    case 'qq': return 'QQ'
    case 'feishu': return t('chatUi.feishu')
    case 'wechat': return t('chatUi.wechat')
    case 'telegram': return t('chatUi.telegram')
    default: return ''
  }
})
</script>

<template>
  <span v-if="platform" class="exp-session-tag">{{ platform }}</span>
  <span v-if="group" class="exp-session-tag" :title="t('chatUi.groupChat')">{{ t('chatUi.group') }}</span>
</template>

<style scoped>
.exp-session-tag {
  flex-shrink: 0;
  padding: 2px var(--space-xs);
  border-radius: var(--radius-compact);
  color: var(--selection-fg);
  background: var(--selection-bg);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1;
}
</style>
