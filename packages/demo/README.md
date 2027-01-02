# @gugu/demo

咕咕官网和素材工作台共用的产品演示。它用真实的桌面组件展示虚构工作区、聊天和多智能体分工。所有演示数据仅供展示。这个私有源码包不发布到 npm，也不作为桌面应用的运行时依赖。

## 从哪里开始

先按[工作区说明](../../README.md)安装依赖，准备好 UI 和它引用的共享包。使用 Node.js 24 和工作区指定的 pnpm。在根目录执行 `pnpm --filter @gugu/demo exec pwd` 可确认包已注册。

| 要做的事 | 在哪里运行 | 命令或入口 |
| --- | --- | --- |
| 检查访客看到的效果 | gugu-saas 根目录 | `pnpm --filter gugu-saas-site dev`，打开 `/zh/#agents` 或 `/zh/docs/workspace/` |
| 审阅双语素材 | gugu-demo 根目录 | `pnpm dev`，打开 `/demo/?scene=agents_telegram&lang=zh` |
| 修改桌面本身 | 本工作区 | 在 apps/ui 维护产品组件，两个演示入口一起回归 |

两个宿主各自加载本包，无需同时运行。工作台负责壁纸、场景切换、引导和导出。官网负责顶栏、响应式布局、视口触发、渐隐、重播和静态摘要。更改共享场景前先确定属于哪一层。

## 目录与公开入口

[package.json](package.json) 的 exports 是入口清单。宿主业务代码使用下表的子路径，禁止跨仓库导入 src 内部文件。

| @gugu/demo 子路径 | 源码 | 使用方式 |
| --- | --- | --- |
| vite | [vite.ts](vite.ts) | 注册源码别名、演示适配器和静态文件 |
| workspace、WorkspaceShell、RealApp | [components](src/components/) | 挂载独立工作区、工作区外壳、文档缩放预览 |
| DemoFigure、DemoCursor、ProjectCardApp | [components](src/components/) | 自动分镜、指针和项目特写 |
| agents、phone | [agents](src/agents/) | 桌面分派与手机对话，或单独使用手机 |
| chatFixtures、projectFixtures、workspaceFixtures、pathFileFixtures | [fixtures](src/fixtures/) | 只读样例、内存修改、聊天历史和本地文件 |
| i18n、preview、stories | [i18n](src/i18n/) | 语言、预览数据和演示台词 |
| pace | [pace.ts](src/motion/pace.ts) | 指针、打字、拖动和阅读停留时间 |

## 接入 Vite

宿主沿用 apps/ui 的 Vue 插件、@ 和 @desktop 别名、依赖解析、产品样式及品牌资源。由宿主工具链编译 TypeScript 和 Vue SFC，不需要单独打包本目录。仅为演示入口启用下列配置。应用主入口不要注册这些替换。

```ts
// demoRoot 指向本目录。使用绝对路径，避免符号链接产生两份 Vue 注入键。
const { demoIntegration } = await import(pathToFileURL(resolve(demoRoot, 'vite.ts')).href)
const demo = demoIntegration(demoRoot)
const config = {
  plugins: [...uiPlugins, demo.plugin],
  resolve: {
    alias: [...demo.aliases, ...uiAliases],
    dedupe: ['vue', 'vue-router', 'pinia', 'vue-i18n'],
  },
}
```

[assets](assets/) 中的示例文档、图片和日程通过 `/demo-files/` 提供。中文放根目录，英文和日文分别使用 en-US、ja-JP。开发服务只响应清单内的文件，生产构建将它们输出到同一路径。增删文件后重启开发服务。

## 挂载与播放

先设置语言，再挂载。语言可选 zh-CN、en-US 和 ja-JP。同一页面共用语言，切换后重新挂载包含固定台词的场景。每个挂载点有独立的应用、Pinia、路由和演示数据。

```ts
import { setDemoLocale } from '@gugu/demo/i18n'
import { mountWorkspace } from '@gugu/demo/workspace'

setDemoLocale('zh-CN')
const { default: Agents } = await import('@gugu/demo/agents')
const handle = await mountWorkspace({
  el, view: 'chat', root: Agents,
  props: {
    mode: 'playback', channel: 'telegram', still: false,
    onReady(play: () => void) { play() },
    onFinished() { showReplay() },
    onFailed(error: unknown) { showError(error) },
  },
})
// 离开页面或重播前执行 handle.app.unmount()
```

- playback 根据容器宽度排版，窄屏上下排列。减少动态效果时传 still，直接展示三条消息，无需调用 play。
- interactive 用于工作台，在播放完毕后可以查看会话。capture 使用相同构图，宿主收到开始录制信号后才调用 play。
- 官网窄屏先展示手机消息，再展示桌面分工。共享聊天预览通过品牌讨论记录演示回顾决定、沿用清单格式和安排评审。
- channel 可选 wechat、qq、feishu、telegram。手机只渲染传入的消息。切换渠道时重新挂载。
- 光标以舞台和实际控件的矩形计算位置。演示代码触发真实控件点击。改动工具卡或会话结构后，检查光标尖端、点击反馈和返回汇总的时机。

## 数据边界与验收

项目、日历、文件、模型目录、语音状态、草稿和工具回执使用夹具。不要添加真实凭据、个人数据或联网兜底。聊天预览需同时注入 provideDemoChat 和 chatStartup。新增数据读取时先补对应夹具，再核对浏览器请求。

1. 在工作台服务运行时，从 gugu-demo 执行 `node --test tests/*.test.ts`，核对双语四渠道、光标、回放和导出队列。
2. 在 gugu-saas 执行 `node scripts/ci/run.ts site`，再按仓库 E2E 流程运行 tests/e2e/site/demo 和 docs。检查首屏可接管、文档只读、窄屏和减少动态效果。
3. 确认两个宿主使用同一个工作区版本。先更新工作区，再更新宿主。回滚时同时恢复匹配的公开入口和消费端。

若找不到包，检查工作区路径和 exports。若聊天一直等待，检查工具卡、模型选择器、字体和头像。若控制台提示缺失注入，检查 Vue 单例和别名顺序。若导出缓存异常，确认工作台把本包源码和示例文件计入缓存键。
