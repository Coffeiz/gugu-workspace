<script setup lang="ts">
import { computed, type PropType } from 'vue'
import antigravityIcon from '@lobehub/icons-static-svg/icons/antigravity.svg?url'
import claudeIcon from '@lobehub/icons-static-svg/icons/claude.svg?url'
import codexIcon from '@lobehub/icons-static-svg/icons/codex.svg?url'
import deepseekIcon from '@lobehub/icons-static-svg/icons/deepseek.svg?url'
import workbuddyIcon from '@lobehub/icons-static-svg/icons/workbuddy.svg?url'
import type { ExternalAgentDriverId } from '../types'

const props = defineProps({
  driverId: {
    type: String as PropType<ExternalAgentDriverId | 'claude'>,
    required: true,
  },
  size: {
    type: Number,
    default: 14,
  },
})

const ICONS: Record<ExternalAgentDriverId | 'claude', string> = {
  gugu: '/brand/bird-solid.svg',
  codex: codexIcon,
  antigravity: antigravityIcon,
  dsh: deepseekIcon,
  workbuddy: workbuddyIcon,
  claude: claudeIcon,
}

const maskUrl = computed(() => `url("${ICONS[props.driverId] ?? claudeIcon}")`)
</script>

<template>
  <!-- 统一使用单色 SVG mask 随 currentColor 适配明暗主题；外部品牌图标来自 @lobehub/icons-static-svg -->
  <span
    class="ea-driver-icon"
    :style="{
      width: `${size}px`,
      height: `${size}px`,
      maskImage: maskUrl,
      WebkitMaskImage: maskUrl,
    }"
    aria-hidden="true"
  />
</template>

<style scoped>
.ea-driver-icon {
  display: block;
  flex: none;
  background-color: currentColor;
  mask-position: center;
  mask-repeat: no-repeat;
  mask-size: contain;
  -webkit-mask-position: center;
  -webkit-mask-repeat: no-repeat;
  -webkit-mask-size: contain;
}
</style>
