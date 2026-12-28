<script setup lang="ts">
import { computed } from 'vue'
import { provideMailInboxStatus } from '@/views/Mail/useMailInboxStatus'
import { runtime } from '@/interaction/runtime'
import { provideRuntime } from '@/interaction/runtime/vue'
import { useProjectStore } from '@/stores/projects'
import ProjectModal from '@/views/Projects/components/ProjectModal.vue'

// 内联复用桌面项目窗口。官网特写只展示项目信息、阶段和文件。
provideMailInboxStatus()
provideRuntime(runtime)

const props = defineProps<{ projectId: number }>()
const projectStore = useProjectStore()
const project = computed(() => projectStore.projects.find(item => item.id === props.projectId) ?? null)
</script>

<template>
  <div class="project-card-app">
    <ProjectModal :project="project" native-window @close="() => {}" />
  </div>
</template>

<style scoped>
.project-card-app {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: var(--desktop-l0-surface);
}
/* 工具栏里有两个按钮在网页里没有意义：「在系统中显示」要调系统文件管理器（站点没有桌面桥），
   关闭按钮在特写里也没有可关的对象。工具栏直接子元素里的 .file-toolbar-icon-button 只有前者——
   选择模式按钮不渲染，新建文件夹的取消按钮包在 .new-folder-inline 里。 */
.project-card-app :deep(.file-browser-toolbar > .file-toolbar-icon-button),
.project-card-app :deep(.file-browser-toolbar > .app-close-button),
.project-card-app :deep(.todo-add-btn) { display: none; }
.project-card-app :deep(.left-content) { padding-block-start: var(--space-sm); }
.project-card-app :deep(.info-block > .section) { padding-block: var(--space-xs); }
.project-card-app :deep(.node-row) { padding-block: var(--space-xs); }
.project-card-app :deep(.todo-list) { padding-block: 0 var(--space-xs); }
/* 只读特写要铺开全部阶段，否则上游的内层滚动区会截断后续阶段。 */
.project-card-app :deep(.stages-section),
.project-card-app :deep(.stage-flow) { flex: none; }
.project-card-app :deep(.stage-flow) { overflow: visible; }
</style>
