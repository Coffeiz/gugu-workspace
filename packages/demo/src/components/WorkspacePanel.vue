<script setup lang="ts">
import { defineAsyncComponent, inject } from 'vue'
import { useRoute } from 'vue-router'
import ProjectsPage from '@desktop/projects/index.vue'
import { calendarEvents, calendarEventsKey, readOnly } from '../fixtures/workspaceFixtures'

const SchedulesPage = defineAsyncComponent(() => import('@/views/Schedules/index.vue'))
const DesktopCalendar = defineAsyncComponent(() => import('@desktop/calendar/index.vue'))
const route = useRoute()

// 样板只读：日历只放开工具栏——周/月、今天、前后翻页是视图切换，不改数据；
// 日期格子与事件卡片保持不可点，避免弹出事件编辑。局部特写（readonly）连其他视图一起锁住。
const CALENDAR_TOOLBAR = '.cal-toolbar'
const { readonly, demo } = defineProps<{ readonly?: boolean; demo?: boolean }>()
// 每个挂载点注入自己的日历夹具；没注入时退回模块级那份。
const events = inject(calendarEventsKey, null) ?? calendarEvents

function guardReadonly(event: Event) {
  if (!readonly) return
  // 演示脚本发出的合成事件放行：拖拽演示靠真实指针事件驱动交互运行时，
  // 真实用户的指针事件照旧拦掉，访客拖不动也点不开。
  if (demo && !event.isTrusted) return
  if (event.target instanceof Element && event.target.closest(CALENDAR_TOOLBAR)) return
  event.preventDefault()
  event.stopPropagation()
}
</script>

<template>
  <section class="workspace-panel"
    :class="{ 'is-canvas-workspace': route.name === 'canvases', 'is-readonly': readonly, 'is-demo': demo }"
    @click.capture="guardReadonly" @keydown.capture="guardReadonly" @beforeinput.capture="guardReadonly"
    @pointerdown.capture="guardReadonly" @mousedown.capture="guardReadonly" @dragstart.capture="guardReadonly">
    <ProjectsPage v-if="route.name === 'projects'" />
    <section v-else-if="route.name === 'calendar'" class="desktop-calendar-page">
      <DesktopCalendar :events="events" :initial-loading="false" :busy="false"
        :save-event="readOnly" :remove-event="readOnly" />
    </section>
    <section v-else-if="route.name === 'notes' || route.name === 'canvases'" class="desktop-mind-page">
      <RouterView />
    </section>
    <SchedulesPage v-else-if="route.name === 'schedules'" />
  </section>
</template>

<style scoped>
/* 面板结构对应上游桌面工作台；官网首屏之外的区块直接复用同一份视图。 */
.workspace-panel {
  /* 面板特写里没有桌面顶栏，也没有工作区边距：按 0 处理，上游画布页才能把工具栏换算到
     画布底部居中、抽屉换算到右侧居中。变量缺失时 calc 整体失效，两个浮层会退回静态位置
     （工具栏贴到画布顶部、抽屉跑到左上角）。 */
  --desktop-topbar-height: 0px;
  --desktop-workspace-edge: 0px;
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  padding: var(--workspace-inset, var(--space-xs));
}
.workspace-panel:has(.desktop-calendar-page) { overflow: hidden; }
.workspace-panel:has(.desktop-mind-page) { overflow: hidden; }
.workspace-panel.is-canvas-workspace { --workspace-inset: 0px; }
/* 日历样板只放开工具栏：格子与事件卡片不接收鼠标事件，拖拽和新建事件都起不来。 */
.workspace-panel :deep(.desktop-calendar-page) { pointer-events: none; }
.workspace-panel :deep(.desktop-calendar-page .cal-toolbar),
.workspace-panel :deep(.desktop-calendar-page .cal-toolbar *) { pointer-events: auto; }
/* 局部特写整面板只读。上游画布有一批元素自己写了 pointer-events: auto——连线命中区、连线手柄、
   便签缩放手柄、卡片删除按钮、抽屉折叠开关——会盖掉面板上的 none，访客能拖连线、缩放便签、删卡片。
   这里对只读面板的后代统一压成 none，日历工具栏再单独放开（两条同特异性，后者靠书写顺序生效）。
   演示面板要保留 pointer-events：交互运行时靠 elementFromPoint 找落点目标，
   整层 none 会让拖拽找不到目标列。真实用户的指针事件由 guardReadonly 拦掉。 */
.workspace-panel.is-readonly:not(.is-demo),
.workspace-panel.is-readonly:not(.is-demo) :deep(*) { pointer-events: none; }
.workspace-panel.is-readonly:not(.is-demo) :deep(.cal-toolbar),
.workspace-panel.is-readonly:not(.is-demo) :deep(.cal-toolbar *) { pointer-events: auto; }
.desktop-calendar-page {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--preview-panel-gap, var(--space-xs));
  min-width: 0;
  min-height: 0;
}
.desktop-mind-page {
  position: relative;
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  box-sizing: border-box;
}
.desktop-mind-page :deep(.search-highlight) { animation: none; }
.desktop-mind-page :deep(.ntp-layout) { box-sizing: border-box; width: 100%; padding: 0; }
/* 工具栏按钮统一高度，但不动分段控件：上游 SegmentedTabs 自己定了轨道 32px / 选项 26px，
   一旦被覆盖成 30px，选项就比轨道内容区高出 4px，而轨道带 overflow-x: auto 会派生出
   纵向裁切，选项文字会被削掉上半截。 */
.workspace-panel :deep(.page-toolbar button:not(.segment-tab)) {
  box-sizing: border-box;
  height: var(--toolbar-compact-control-height);
}
.workspace-panel :deep(.desktop-projects-page .projects-page),
.workspace-panel :deep(.desktop-projects-page .kanban),
.workspace-panel :deep(.desktop-cal-layout),
.workspace-panel :deep(.ntp-layout) {
  gap: var(--preview-panel-gap, var(--space-xs));
}
.workspace-panel :deep(.sched-page .scrollable-card-layout__toolbar) {
  margin-bottom: var(--preview-panel-gap, var(--space-xs));
}
/* 预览的看板和日历随官网一起切换布局。 */
@media (max-width: 768px) {
  .workspace-panel :deep(.desktop-projects-page),
  .workspace-panel :deep(.desktop-projects-page .projects-page),
  .workspace-panel :deep(.desktop-projects-page .kanban) { height: auto; }
  .workspace-panel :deep(.desktop-projects-page .projects-page) { grid-template-rows: auto auto; }
  .workspace-panel :deep(.desktop-projects-page .kanban) { grid-template-columns: minmax(0, 1fr); }
  .workspace-panel :deep(.desktop-projects-page :is(.column, .projects-loading-column, .done-col)) {
    min-height: 240px;
  }
}
@media (width > 768px) {
  .workspace-panel :deep(.desktop-cal-layout) {
    grid-template-columns: minmax(0, 1fr) 260px;
    overflow: visible;
  }
  .workspace-panel :deep(.desktop-cal-grid),
  .workspace-panel :deep(.desktop-cal-info) { min-height: 0; overflow: hidden; }
}
</style>
