<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { RiPushpinLine, RiReplyLine } from '@remixicon/vue'
import Icon from '@/components/common/icons/Icon.vue'

defineProps<{
  timestamp?: string
  copied: boolean
  showCopy: boolean
  canQuote: boolean
  canPin?: boolean
  pinned?: boolean
}>()
defineEmits<{ copy: []; quote: []; pin: [] }>()
const { t } = useI18n()
</script>

<template>
  <div v-if="timestamp || showCopy" class="msg-footer">
    <span v-if="timestamp" class="msg-time">{{ timestamp }}</span>
    <button v-if="showCopy" type="button" :aria-label="t('chat.copy')" class="msg-copy-btn" @click="$emit('copy')" :title="t('chat.copy')">
      <Icon name="status.success" v-if="copied" :size="11" />
      <Icon name="action.copy"  v-else :size="11" />
    </button>
    <button v-if="canPin && canQuote" type="button" class="msg-copy-btn"
            :aria-pressed="pinned" :title="t(pinned ? 'chatUi.unpin' : 'chatUi.pin')" :aria-label="t(pinned ? 'chatUi.unpin' : 'chatUi.pin')"
            @click="$emit('pin')"><RiPushpinLine size="12px" aria-hidden="true" /></button>
    <button v-if="canQuote" type="button" class="msg-copy-btn"
            :title="t('chatUi.quoteMessage')" :aria-label="t('chatUi.quoteMessage')" @click="$emit('quote')">
      <RiReplyLine size="12px" aria-hidden="true" />
    </button>
  </div>
</template>
