---
name: design
description: 产品设计规范摘要。Glassmorphism 视觉风格、色板系统、排版、交互规范、组件契约。涉及 UI 修改时参考，完整设计文档见 references/。
---

# 设计规范摘要

完整设计文档见 [references/frontend-design.md](references/frontend-design.md)（前台）和 [references/admin-design.md](references/admin-design.md)（Admin 后台）。

咕咕与外部智能体的工作过程统一使用共享收纳组件。贴底时用 FLIP 补偿换位，用户上翻阅读时保持可见过程展开。历史加载、会话切换和减少动态效果模式不播放自动收纳动画。可在 `/design` 的流式对话样板中复核。

[GuguChat 对话窗口设计规范](references/guguchat-design.md)涵盖 Markdown、工具信息、咕咕卡片和智能界面。

## 技术栈

- 前端：Vue 3 + Vite + TypeScript + Pinia
- 后端：Node.js + TypeScript；Web Host 使用 Fastify，Desktop/Web Host 共用 `packages/core/`、`packages/database/` 与 `packages/gateway/`，按部署配置连接 PostgreSQL/Redis
- 设计风格：Glassmorphism（毛玻璃）+ 冷紫灰调色板

## 核心设计原则

- **ToC 优先**：面向个人/小团队的项目管理工具
- **玻璃视觉**：常驻内容面板以半透明 tint、细边框和阴影建立层次；应用/Admin 导航侧栏保留真实 `backdrop-filter`，临时浮层也可按需使用
- **冷紫灰调色板**：主色 `#7b7fb2`，所有颜色通过 CSS 变量（design token）管理

## 文字层级

Desktop、Web Host、SaaS Web 和两套 Admin 统一使用 [文字令牌](../../apps/ui/src/shared/assets/styles/tokens/semantic/content.css)。在开发环境打开 `/design` 的「03 · Semantic Tokens → 文字层级」核对样例。

文字不透明度上限为三档，定义在[共享基础令牌](../../apps/ui/src/shared/assets/styles/tokens/foundation/text-opacity.css)。同档语义通过字号、字重和布局区分。SaaS 官网沿用独立中性灰基色，复用相同三档。

| 档位 | 不透明度 | 语义令牌与用途 |
| --- | ---: | --- |
| 强调 | 100% | `--content-heading` 用于页面、弹窗、内容分区标题。`--content-primary` 用于字段名称、列表项标题和关键数值。 |
| 正文 | 80% | `--content-body` 用于普通段落和默认导航项。 |
| 辅助 | 60% | `--content-secondary` 用于说明和提示，`--content-tertiary` 用于时间、计数、占位符和导航分组标签，`--content-disabled` 用于禁用控件。 |

- 禁用控件同时使用正确的禁用属性和组件状态样式，不额外降低文字透明度。
- 先判断信息用途，再选字号和字重。「消息偏好」「即时通讯」等内容分区标题即使字号小也用最高对比度。设置页分区使用 `--font-size-ui` 和 `--font-weight-semibold`。
- 组件直接写 `color: var(--content-body)` 等语义颜色。底层 `--text-opacity-*` 仅供令牌定义。不要硬编码黑白透明色、给父容器叠加透明度或单独覆盖暗色文字。占位符使用 `--input-placeholder` 并保持 `opacity: 1`。
- `--content-muted` 是元数据的兼容别名。新代码使用明确的语义令牌。选中、危险、状态和强调背景上的文字使用对应组件令牌。
- 验收时切换亮暗主题，检查实际表面上的标题、正文、说明和禁用项。修改档位时同步更新 [设计页目录](../../apps/ui/src/shared/views/Design/data/tokenCatalog.ts) 与本表，页面从 CSS 读取实际百分比。

## 字号、字重与内容间距

开发前按[跨端排版与内容间距规范](references/typography-spacing.md)选择角色。开发环境打开 `/design` 的「颜色、字体与空间」对照实际令牌和设置样例。

- 用 `--font-size-*` 和 `--font-weight-*`。一级页、弹窗、面板、设置分组分别用 xl、lg、md、ui，标题统一 semibold。列表常态 ui regular，字段、选中项和常规按钮 ui medium。说明 sm，时间 xs。Markdown 由共享内容样式负责。
- 同组连续可选行用 `--option-gap`。标题到说明、紧凑卡片之间、同组按钮之间用 xs，字段之间用 sm，面板内容用 `--page-content-inset`，无分割线的独立分组用 lg。页面玻璃面板之间只用 `--page-panel-gap`。
- 父级负责间距。检查窄窗、长译文、亮暗主题和选中切换。修改基础令牌时同步设计页目录、角色示例和本规范。

## 交互规范

- Hover 提升：`translateY(-2px)` + 阴影加深
- 按下回弹：`translateY(1px)` + 透明度降低
- 拖拽代理：Interaction Runtime 管理，CSS `!important` 不得覆盖 Runtime 控制的属性
- 模态框：`BaseModal.vue` 统一管理，scale + fade 动画

## 组件规范

个人设置各页的横向分割线与上下内容之间统一使用 `--settings-divider-gap`（默认引用 `--space-md`，12px）。按内容盒边缘到线的距离计算，两侧各留一份。优先使用共享 `.pm-section` 和 `.pm-sep`。父级已有行距时，子项不要再叠加同侧外边距。内嵌详情由实际容器提供间距，不能依赖跨组件相邻选择器。侧栏分组、浮层、表格和工具栏沿用各自令牌。调整后用 `/design` 的「设置分割线」和真实设置页对照检查。

纯图标操作使用 `ActionButton icon-only`，提供本地化 `aria-label`，刷新使用 `RefreshButton`。紧凑行用 SM 方形，表单同行用 MD 方形。禁止用 `fit` 或在调用处补宽高和内边距。

控件按使用场景选尺寸。Desktop、Web 的个人设置和 Admin 设置区统一 SM（30px），单行输入、下拉触发器、同行及独立操作等高，同组控件间距 XS（4px）。个人设置由 `.pm-content-body` 提供尺寸，其他设置区在容器上使用 `.settings-controls`，复用 `.form-input`、`SelectPopup` 和 `ActionButton`。禁止按控件顺序、相邻选择器或局部固定高度修补尺寸。新增组合需验证「下拉 + 输入 + 测试 + 保存」在正常、禁用和换行时上下沿对齐。

普通业务表单、独立登录与注册输入框、侧栏和普通弹窗底部操作用 MD（36px，13px）。桌面独立登录与注册的底部按钮保留 SM。上置字段标题用 `.form-field-title`（12px、600、`--content-heading`）。胶囊和常规分段内项用 SM（12px medium），下拉菜单、右键菜单和普通单行选项用 SM 高度配 13px regular，选中用 medium。互斥模式优先用 SegmentedTabs，等宽铺满用 stretch。详见[控件尺寸与组合](references/typography-spacing.md#控件尺寸与组合)，同步维护 `/design` 第 05 节的真实组件示例。

个人设置、邮箱、联系人和智能体的侧栏选项共用组件令牌 `--sidebar-tab-height`，默认引用 `--control-height-md`（36px）。使用 `border-box` 与 `min-height`，双行账号信息或放大字体时允许撑高。同组行距使用 `--option-gap`。保留各自的选中和焦点状态，主导航和工具栏沿用各自的尺寸。调整后在开发环境 `/design` 的「侧栏导航」面板检查四组示例，并核对实际邮箱双行账号。

- 按钮：圆角 8-9px，主色填充或 ghost 描边
- **卡片悬浮操作按钮**：跨域契约统一定义在 `apps/ui/src/shared/assets/styles/components/card-actions.css`
  （`.file-card-btn` / `.file-list-btn`，file- 前缀仅为历史兼容）。实底 `--control-bg` +
  毛玻璃 + `--elevation-card` 投影，背景/前景 `0.15s` 淡入淡出；破坏性操作加 `del`（或
  `danger`）类取红色 hover。文件库/Dashboard/ProjectModal 直接挂类；画布卡片经
  `CardAffordances.vue` 的 `:deep(button)` 复用同一口径。**新卡片类型一律消费该契约，
  禁止另画透明底、无过渡的按钮**；改动契约时 `card-actions.css` 与 `CardAffordances.vue`
  两处声明同步（归属说明见 `assets/styles/STYLE-OWNERS.md`）。
- **卡片页脚文字操作**（「编辑 / 删除 / 测试执行」一类）：同一契约的 `.card-link-btn`（可选
  `danger`）。hover = 文字色转 `--text-primary` + `--action-soft` 药丸底，破坏性操作用
  `--status-danger` / `--status-danger-bg`，`:disabled` 半透明且不hover出药丸底。定时任务卡与
  技能卡共用这一份——发现两张卡片 hover 表现不一致时，先查是不是有人又写了本地 `.link`。
- 输入框：`--control-bg` 背景，focus 时 `--input-border-focus` 高亮描边
- 单选下拉：统一使用 `apps/ui/src/shared/components/common/controls/SelectPopup.vue`；Admin 普通选项通过 `AdminSelect` 使用，Provider 分组等特殊场景在其基础上扩展，不使用页面专用原生 `<select>` 或重复绘制列表弹窗；保存中或不可用时使用公共组件的 `disabled` 状态。
- 按钮触发的列表弹层统一以触发按钮的水平中心定位，向上或向下展开都遵循同一规则。空间不足时才向视口内平移，保留公共弹层的安全边距。使用 `PopupMenu` 的默认锚点定位。右键菜单沿用点击坐标，子菜单沿用父菜单项的级联定位。
- 所有悬停联动的侧边弹层（含级联子菜单、列表详情）须同时评估容器左右空间，优先完整展示，必要时翻转，两侧都不足时再上下排列。复用 `sidePreviewLayout` 的选边和宽度计算，详情容器通过 `data-side-preview` 使用公共定位与间隙热区，行切换复用 `useSidePreview` 的三角安全区。鼠标从当前行斜向详情近边移动时，短暂延迟切换途经项，进入详情时取消切换。移出三角区立即切换，停留最长等待 220ms。点击、键盘操作和上下排列不延迟，禁止用遮罩拦截其他行点击。
- 卡片：`--surface-card-solid` 或静态半透明 tint，圆角 12-16px；常驻内容卡默认不做背景模糊
- 侧边栏：200px 固定宽度，主站和 Admin 共用 `--sidebar-width`，使用半透明背景、边框与主题 blur

## 新增/修改 UI 时

1. 先确认使用 design token（`var(--xxx)`），不硬编码颜色
2. 参考 references/ 中的完整设计文档了解具体页面规范
3. 暗色模式通过 `html[data-theme='dark']` 选择器适配

### 表格与网格的交互层

- 表头和周末颜色保留在单元格底层。选中与悬停复用 `components/cell-overlay.css`，只切换各自覆盖层的透明度，避免相互覆盖。
- 新网格挂 `.cell-overlay`，按行反馈的表格挂 `.cell-table-rows`。变更后在亮暗主题中跨表头与正文行拖选，同时检查取消、链接点击与减少动态效果。详见 [前端设计规范](references/frontend-design.md#表格与网格)。

### 玻璃主题的边框令牌陷阱（多次踩坑）

`--border-hairline` / `--border-subtle` 等玻璃主题边框 token 在**亮色玻璃主题下接近纯白**
（如 glass-light 的 hairline 是 `rgba(255,255,255,.30)`）——它们设计给毛玻璃表面，落到
实心表面（面板、图表 canvas、表格）上会不可见。规则：

- **图表（canvas）的所有颜色——网格线、刻度/文字、线条、tooltip——一律走令牌**，
  禁止写死 `rgba(255,255,255,…)` 或按暗色风格硬编码配色；透明变体在 canvas 里用
  `color-mix()` 派生（现代浏览器 canvas 支持 CSS color-mix）。
- 实心表面上的分隔线/网格线，禁止使用玻璃边框 token；用从内容色派生的语义令牌
  （如 `--border-document-table`、`--chart-grid-line`、`--chart-tick`，定义在
  `tokens/semantic.css`，均为 `color-mix` 自内容色，随主题明暗自动反转）。
- 卡片内部的普通内容分隔线统一用 `--content-divider`，包括玻璃卡片内部。由组件定义线条，
  全局主题兼容样式不要用卡片外描边令牌覆盖；回归验收检查页面的最终计算颜色。
- 需要新的"实心表面线色"或图表专用色时，先在 `semantic.css` 加语义令牌再消费，
  不要在组件里单独写亮色兜底；canvas 图表（chart.js 不继承 CSS 颜色）用
  `getComputedStyle` 运行时解析令牌值（参考 `_shared.ts` 的 `cssVar` /
  `AdminBarChart` 的 `resolveColor`）。

### 开合箭头统一组件 FlipChevron（方向语义全站默认，勿手写）

所有「收起/展开」箭头一律使用公共组件 `apps/ui/src/shared/components/common/controls/FlipChevron.vue`，
禁止在组件里手写 svg + `transform: rotate(...)` 复刻（历史上多次因方向写反返工）。方向语义：

- **默认（不传 direction）= right-down：收起朝右（rotate -90°）、展开转回朝下（rotate 0°）**。
  这是全站统一默认——树/分组、折叠面板、下拉触发器都用它，调用点无需任何方向参数。
- 仅「收起朝下、展开朝上」的场景显式传 `direction="up-down"`（如个别顶部横向下拉）。
- 如果发现某个调用点"方向不对"，先怀疑是调用点自己传错 direction 或手写了旋转样式，
  而不是去改公共组件的默认值——默认值方向改动曾导致全站回归，不允许再动。
- 见到旧代码里遗留的 `.xxx-chev { transform: rotate(-90deg) }` 手写箭头，顺手替换为
  FlipChevron；替换时注意保留原尺寸（`size`）与过渡时长（`transition`）。

### 同类工具栏、浮动条与抽屉的尺寸对齐

历史上多次出现「不同页面工具栏高度不一致」「画布底部工具栏与右侧抽屉厚度、按钮圆、图标、间距和 hover/active 态不一致」的漂移。新增或修改同类容器时遵循以下约束：

- **单一派生令牌驱动尺寸**：禁止把同一几何尺寸在多处写死成裸像素（如 `50px`、`36px`、`18px`、`7px`）。外框厚度由内部控件尺寸与间距派生，或反向由同一令牌（如 `--toolbar-row-height`、`--canvas-toolbar-height`）计算内边距；收起态/展开态、以及对应的加载骨架屏必须引用同一公式。
- **同心圆角与等距边距**：圆形/药丸按钮放在带 `1px` 边框的药丸容器内时，内边距统一按 `calc((容器厚度 - 按钮尺寸 - 2px) / 2)` 计算，保证上下左右边距相等且内外圆角同心；不要用 `space-evenly` 导致某一边比另一边宽。
- **图标、间距与状态成组同步**：成对出现的工具栏/抽屉必须同时对齐 **按钮尺寸**（如 `--control-height-md`）、**图标令牌**（如 `--icon-size-md`）、**相邻间距**（如 `--space-xs`）、**圆角令牌**（如 `--radius-pill`）、**hover/active 浓度** 与 **过渡令牌**（`--motion-hover-control` / `--motion-ease-standard`）。改动其中一处时，顺手对照相邻同类组件及 `WorkspaceRouteSkeleton.vue` 一起核对。
- **跨层滚动与浮层归属**：带 `overflow: hidden` 的浮动壳层内的滚动容器必须显式约束 `max-height`（与运行时 `maxHeight` 一致），固定区（搜索框/页脚）放在滚动容器之外作为兄弟节点；覆盖层滚动条使用负向偏移将滑块收在壳层内侧，并核对明暗主题下选中控件使用填充令牌（`--action-primary-fill`）而非前景令牌（`--action-primary`）。
