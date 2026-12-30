<script setup lang="ts">
import { computed, type PropType } from 'vue'
import antigravityIcon from '@lobehub/icons-static-svg/icons/antigravity.svg?url'
import claudeIcon from '@lobehub/icons-static-svg/icons/claude.svg?url'
import codexIcon from '@lobehub/icons-static-svg/icons/codex.svg?url'
import deepseekIcon from '@lobehub/icons-static-svg/icons/deepseek.svg?url'
import minimaxIcon from '@lobehub/icons-static-svg/icons/minimax.svg?url'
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
  minimax: minimaxIcon,
  workbuddy: workbuddyIcon,
  claude: claudeIcon,
}

// 部分第三方单色 SVG 图形几乎顶满 viewBox，按视觉面积微缩以对齐小鸟等图标的留白。
const MASK_SCALES: Partial<Record<ExternalAgentDriverId | 'claude', string>> = {
  antigravity: '86%',
}

const maskUrl = computed(() => `url("${ICONS[props.driverId] ?? claudeIcon}")`)
const maskSize = computed(() => MASK_SCALES[props.driverId] ?? 'contain')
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
      maskSize,
      WebkitMaskSize: maskSize,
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
