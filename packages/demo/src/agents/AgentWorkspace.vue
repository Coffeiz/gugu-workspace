<script setup lang="ts">
import ExternalAgents from '@desktop/external-agents/index.vue'
import { provideStory } from './agentFixtures'

// 首屏直接浏览已完成的示例会话，不启动手机演示的播放流程。
provideStory('telegram', true)
</script>

<template>
  <ExternalAgents />
</template>
