import { usePreferencesStore } from '@/stores/preferences'
import { backgroundRequest } from '@/components/common/chat/messages/tools/background'
import { computed, createApp, watch, type Component } from 'vue'
import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter, matchedRouteKey } from 'vue-router'
import { installEnterDirective } from '@/directives/enter'
import { localeRegistry } from '@/i18n/registry'
import { getDemoLocale } from '../i18n'
import type { SupportedLocale } from '@/i18n/types'
import { projectAccessKey } from '@/api/projects'
import { mailAccessKey } from '@/api/mail'
import { calendarSyncAccessKey } from '@/services/calendarSyncAccess'
import { mindAccessKey } from '@/services/mindAccess'
import { scheduleAccessKey } from '@/services/scheduleAccess'
import { useProjectStore } from '@/stores/projects'
import { setupInteractionRuntime } from '@/interaction/runtime/setup'
import { pathFileAccessKey, type createPathFileFixture } from '../fixtures/pathFileFixtures'
import type { createProjectFixture } from '../fixtures/projectFixtures'
import { calendarEventsKey, readOnly, type createCalendarFixture, type mindAccess, type scheduleAccess } from '../fixtures/workspaceFixtures'

/** project 不是侧栏视图，是「项目窗口」特写；chat 是文档页里的 GuguChat 只读窗口预览。 */
export type WorkspaceView = 'projects' | 'calendar' | 'notes' | 'canvases' | 'schedules' | 'project' | 'chat'

export const workspaceViews: WorkspaceView[] = ['projects', 'calendar', 'notes', 'canvases', 'schedules']

/**
 * 每个挂载点都要有独立的 i18n 实例：vue-i18n 的 install 只会生效一次，
 * 复用同一个实例会让第二个 app 里的 useI18n() 拿不到注入。
 */
function createWorkspaceI18n() {
  return createI18n({
    legacy: false,
    locale: getDemoLocale(),
    fallbackLocale: 'zh-CN',
    messages: localeRegistry,
    missingWarn: false,
    fallbackWarn: false,
  })
}

export function createWorkspaceRouter(view: WorkspaceView) {
  // 项目窗口与聊天窗不按路由渲染，沿用看板的路由即可。
  const target = view === 'project' || view === 'chat' ? 'projects' : view
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      // 笔记页会默认选中最新一条。传入 object_id 会触发定位，并滚动外层官网。
      { path: '/', redirect: () => ({ name: target }) },
      ...workspaceViews
        .filter(name => name !== 'notes' && name !== 'canvases')
        .map(name => ({ name, path: '/' + name, components: {} })),
      { name: 'notes', path: '/notes', component: () => import('@/views/Mind/NotesThreePaneView.vue') },
      { name: 'canvases', path: '/canvases', component: () => import('@/views/Mind/CanvasView.vue') },
    ],
  })
}

export interface DemoFixtures {
  projects: () => ReturnType<typeof createProjectFixture>
  pathFiles: () => ReturnType<typeof createPathFileFixture>
  calendar: () => ReturnType<typeof createCalendarFixture>
  mind: typeof mindAccess
  schedule: typeof scheduleAccess
  /** 可选：仅在调用方需要覆盖演示语言时传入。 */
  locale?: SupportedLocale
}

export interface WorkspaceMountOptions {
  el: Element
  view: WorkspaceView
  root: Component
  props?: Record<string, unknown>
  fixtures: DemoFixtures
}

/** 挂载真实 app：上游组件 + 调用方显式提供的示例数据（无内置默认数据）。 */
export type WorkspaceMount = typeof mountWorkspace

export async function mountWorkspace({ el, view, root, props, fixtures }: WorkspaceMountOptions) {
  // 交互运行时全局装一次即可（内部幂等）：项目卡的拖拽代理、落位动画与运动参数都在这里注册，
  // 不装的话拖拽会退化成默认视觉，不是真实应用里的那套手感。
  setupInteractionRuntime()
  const router = createWorkspaceRouter(view)
  const app = createApp(root, props)
  const workspaceI18n = createWorkspaceI18n()
  if (fixtures.locale) workspaceI18n.global.locale.value = fixtures.locale
  const pinia = createPinia()
  app.use(pinia).use(workspaceI18n).use(router)
  usePreferencesStore(pinia).$patch({ loaded: true, automaticModeEnabled: true })
  if (!fixtures.locale) app.onUnmount(watch(getDemoLocale, locale => { workspaceI18n.global.locale.value = locale }))
  // 每个挂载点一份独立夹具：由调用方显式注入，不保留默认夹具。
  const projects = fixtures.projects()
  app.provide(projectAccessKey, projects.access)
  // 项目文件：列表、预览、编辑保存都走上游接口，这里换成内存里的一棵树。
  app.provide(pathFileAccessKey, fixtures.pathFiles())
  app.provide(mindAccessKey, fixtures.mind)
  // 日历同样每个挂载点一份：首屏演示新增的日程不会串到下面的局部特写里。
  const calendar = fixtures.calendar()
  app.provide(calendarEventsKey, calendar.events)
  app.provide(scheduleAccessKey, fixtures.schedule)
  app.provide(calendarSyncAccessKey, {
    api: {
      status: async () => ({ google: false }), connections: async () => [],
      authorize: readOnly, complete: readOnly, calendars: readOnly, select: readOnly, unselect: readOnly,
      refresh: readOnly, disconnect: readOnly, events: readOnly,
    },
    importIcs: readOnly, openAuthorization: readOnly,
    consumeAuthorization: () => undefined,
  })
  app.provide(backgroundRequest, async () => ({ items: [] }))
  app.provide(mailAccessKey, { request: async <T>() => [] as T })
  await router.isReady()
  // 笔记和画布面板直接挂载，没有 RouterView 为编辑器的离开守卫提供当前路由。
  if (view === 'notes' || view === 'canvases') app.provide(matchedRouteKey, computed(() => router.currentRoute.value.matched[0]))
  await app.runWithContext(() => useProjectStore().fetchProjects())
  installEnterDirective(app)
  const instance = app.mount(el)
  // run 让站点脚本能在真实应用的上下文里执行（拿 pinia、改 store），而不是另起一套数据。
  const run = <T>(task: () => T) => app.runWithContext(task)
  return { app, router, run, projects, calendar, root: instance as unknown as WorkspaceRoot }
}

/** 挂载根组件对外暴露的能力（<script setup> 只有 defineExpose 的成员可见）。 */
export interface WorkspaceRoot {
  /** 重置聊天窗口：演示循环收尾时把对话换回初始历史。 */
  resetChat?: () => void
  /** 演示进行中锁住整台样板（真实用户点不动），播完放开。 */
  setLocked?: (locked: boolean) => void
}

/** 挂载后交回站点的句柄：卸载应用、在应用上下文里执行任务。 */
export type WorkspaceHandle = Awaited<ReturnType<WorkspaceMount>>

/** 项目卡和日历项目条读取同一个 store。本地夹具接住更新请求。 */
export function setProjectDeadline(handle: WorkspaceHandle, id: number, deadline: string) {
  return handle.run(() => useProjectStore().updateProject(id, { deadline }))
}

/** 演示收尾：把项目还原成初始状态，夹具与 store 一起还原，下一轮循环才是干净的起点。 */
export function restoreProject(handle: WorkspaceHandle, id: number) {
  const original = handle.projects.original(id)
  if (!original) return
  handle.projects.restore(id)
  handle.run(() => {
    const project = useProjectStore().projects.find(item => item.id === id)
    if (!project) return
    Object.assign(project, structuredClone(original))
    delete (project as { _stageBeforeDone?: unknown })._stageBeforeDone
  })
}
