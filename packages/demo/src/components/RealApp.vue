<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { computed, onBeforeUnmount, onMounted, onUnmounted, ref, type Component } from 'vue'
import { mountWorkspace, type DemoFixtures, type WorkspaceView, type WorkspaceMount, type WorkspaceHandle } from './workspaceApp'
import WorkspaceShell from './WorkspaceShell.vue'

/** 首屏可以传入静态引入的依赖，模块随站点入口一起加载，挂载时不再二次拉取。 */
type AppLoader = () => Promise<{ mount: WorkspaceMount; root: Component }>

const { t } = useI18n()
const props = withDefaults(defineProps<{
  view: WorkspaceView
  mode?: 'shell' | 'panel'
  /** 默认只读，仅首页 Hero 允许访客接管。 */
  interactive?: boolean
  /** 设计页仅预览桌面看板和悬停，不接管导航或自动打开聊天。 */
  previewOnly?: boolean
  enableAgents?: boolean
  eager?: boolean
  loader?: AppLoader
  /** 演示面板：放开合成事件，让演示脚本能驱动真实交互（拖拽走交互运行时）。 */
  demo?: boolean
  review?: boolean
  /**
   * scale：按固定设计视口排版，再整体等比缩放到容器宽度（默认）。
   * native：舞台就是容器本身，不做缩放。上游画布用 getBoundingClientRect 量节点尺寸与连线端点，
   * 只除以画布自身的 camera.scale，舞台再缩一次就会把尺寸量小、端点算偏，连线画到卡片内部。
   */
  fit?: 'scale' | 'native'
  /** Expand the design viewport once the preview reaches this scale. */
  maxScale?: number
  /** 项目编辑卡特写要打开的那个示例项目。 */
  projectId?: number
  /** 调用方显式提供的演示夹具（无内置默认数据）。 */
  fixtures: DemoFixtures
  onReady?: (handle: WorkspaceHandle) => void
}>(), {
  mode: 'panel',
  eager: false,
  loader: undefined,
  demo: false,
  fit: 'scale',
  projectId: 1,
  onReady: undefined,
})
// 设计视口：与桌面端真实版式同宽，容器变窄时整体等比缩放，版式不被挤变形。
// 外壳固定 16:10（1440×900）；聊天窗的定位由 WorkspaceShell 按这个舞台重算。
const STAGE = { width: 1440, height: 900 }
const nativeSize = ref({ width: 0, height: 0 })
const baseWidth = computed(() => props.mode === 'shell' ? STAGE.width : props.view === 'project' || props.view === 'chat' ? 960 : 840)
const designWidth = computed(() => props.maxScale
  ? Math.max(baseWidth.value, Math.ceil(nativeSize.value.width / props.maxScale))
  : baseWidth.value)
const designHeight = computed(() => {
  const baseHeight = props.mode === 'shell' ? STAGE.height : props.view === 'project' ? 480 : props.view === 'chat' ? 580 : 540
  return Math.round(baseHeight * designWidth.value / baseWidth.value)
})
const scale = computed(() => props.fit === 'native' || !nativeSize.value.width
  ? 1
  : nativeSize.value.width / designWidth.value)
const stageStyle = computed(() => {
  if (props.fit === 'native') {
    return { width: nativeSize.value.width + 'px', height: nativeSize.value.height + 'px', transform: 'none' }
  }
  return {
    width: designWidth.value + 'px',
    height: designHeight.value + 'px',
    transform: 'scale(' + scale.value + ')',
  }
})

const viewport = ref<HTMLElement | null>(null)
const host = ref<HTMLElement | null>(null)
const status = ref<'loading' | 'ready' | 'error'>('loading')
let app: { unmount: () => void } | undefined
let mountedHost: HTMLElement | undefined
let observer: IntersectionObserver | undefined
let resize: ResizeObserver | undefined
let disposed = false

function defaultLoader(): Promise<{ mount: WorkspaceMount; root: Component }> {
  if (props.mode === 'shell') return Promise.resolve({ mount: mountWorkspace, root: WorkspaceShell })
  // 项目窗口与聊天窗特写复用各自独立组件，其余特写复用工作台面板。
  const root = props.view === 'project'
    ? import('./ProjectCardApp.vue')
    : props.view === 'chat'
      ? import('./ChatWindowApp.vue')
      : import('./WorkspacePanelApp.vue')
  return root.then(module => ({ mount: mountWorkspace, root: module.default }))
}

/** native 模式要等容器量出尺寸再挂载，否则应用会挂进 0 尺寸的舞台。 */
async function waitForNativeSize() {
  for (let i = 0; i < 60 && !disposed; i++) {
    if (nativeSize.value.width > 0 && nativeSize.value.height > 0) return true
    await new Promise(resolve => requestAnimationFrame(resolve))
  }
  return false
}

onMounted(() => {
  const el = host.value
  const box = viewport.value
  if (!el || !box) return
  mountedHost = el
  const measure = () => {
    nativeSize.value = { width: box.clientWidth, height: box.clientHeight }
  }
  measure()
  resize = new ResizeObserver(() => measure())
  resize.observe(box)

  const mount = async () => {
    observer?.disconnect()
    status.value = 'loading'
    if (disposed) return
    if (props.fit === 'native' && !(await waitForNativeSize())) return
    let lastError: unknown = null
    for (let attempt = 0; attempt < 8 && !disposed; attempt += 1) {
      try {
        const { mount, root } = await (props.loader ?? defaultLoader)()
        if (disposed) return
        const mounted = await mount({
          el,
          view: props.view,
          root,
          fixtures: props.fixtures,
          props: {
            ...(props.mode === 'shell' ? { showChat: !props.previewOnly, previewOnly: props.previewOnly, review: props.review, enableAgents: props.enableAgents } : {}),
            ...(props.demo ? { demo: true } : {}),
            ...(props.view === 'project' ? { projectId: props.projectId } : {}),
          },
        })
        if (disposed) {
          mounted.app.unmount()
          return
        }
        // mountWorkspace 返回 { app, router, run }，卸载要调的是里面的 app。
        app = mounted.app
        props.onReady?.(mounted)
        status.value = 'ready'
        return
      } catch (error) {
        lastError = error
        // 开发期依赖被重新优化时，动态导入会瞬时失败；退避后重试，避免区块永久空白。
        await new Promise(resolve => setTimeout(resolve, 900 * (attempt + 1)))
      }
    }
    status.value = 'error'
    console.error('[site] 真实应用面板挂载失败', lastError)
  }
  // 首屏要立刻出图，其余区块接近视口时才加载并挂载。
  if (props.eager) {
    void mount()
    return
  }
  observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return
    void mount()
  }, { rootMargin: '420px 0px' })
  observer.observe(box)
})

onBeforeUnmount(() => {
  disposed = true
  observer?.disconnect()
  resize?.disconnect()
})

// 外层 Transition 离场时 Vue 会立即清空模板 ref 并触发子组件 onUnmounted，仅推迟移除根 DOM。
// 用 mountedHost 保存真实 DOM 引用，等宿主脱离文档后再执行 app.unmount()，避免离场首帧画面被清空。
function releaseApp() {
  const target = app
  const node = mountedHost
  app = undefined
  mountedHost = undefined
  if (!target) return
  if (!node?.isConnected) {
    target.unmount()
    return
  }
  let released = false
  const finish = () => {
    if (released) return
    released = true
    clearInterval(poll)
    clearTimeout(fallback)
    target.unmount()
  }
  const poll = setInterval(() => {
    if (!node.isConnected) finish()
  }, 50)
  const fallback = setTimeout(finish, 2000)
}

onUnmounted(releaseApp)
</script>

<template>
  <div ref="viewport" class="real-app" :data-preview-status="status" :data-mode="mode" :data-view="view" :data-fit="fit" :style="{ '--stage-scale': scale }">
    <div class="real-app-stage" :style="stageStyle">
      <div ref="host" class="real-app-host" :inert="!interactive"></div>
    </div>
    <!-- 样板数据全部本地合成，没有"载入中"这回事；只有挂载失败才需要提示。 -->
    <p v-if="status === 'error'" class="real-app-status" role="alert">{{ t('site.home.preview.error') }}</p>
  </div>
</template>

<style scoped>
.real-app { position: relative; width: 100%; height: 100%; min-height: 0; overflow: hidden; }
/* 舞台按设计视口排版，再用 transform 等比缩到容器宽度。
   transform 同时让舞台成为 position: fixed 的包含块，上游浮层（画布工具条、聊天窗、模态框）
   就不会跑出面板盖住整页官网。 */
.real-app-stage { position: absolute; top: 0; left: 0; transform-origin: top left; }
.real-app-host { position: relative; width: 100%; height: 100%; }
/* 局部特写不画外框：面板里每张卡片自带圆角与描边，外层再套一圈圆角，只会在左上、右上
   多出一道和卡片对不上的弧线。舞台保持方角、无描边，底部由 .app-figure 的渐隐收尾。
   面板内缩（--workspace-inset）同时交给 .workspace-panel 当内边距用，两处保持同一个值。 */
.real-app[data-mode='panel'] {
  --workspace-inset: var(--space-sm);
  border-radius: 0;
  box-shadow: none;
}
.real-app[data-mode='panel'][data-view='canvases'] { border-radius: var(--radius-md); }
.real-app-status {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  margin: 0;
  color: var(--content-tertiary);
  font-size: 13px;
}
</style>
