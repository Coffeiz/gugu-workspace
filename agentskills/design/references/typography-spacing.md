# 咕咕跨端排版与内容间距规范

适用于 Desktop、Web 和 Admin。开发环境打开 `/design`，在「颜色、字体与空间」查看角色示例、当前 CSS 值，在「控件尺寸与组合」操作设置分组样例。

## 先选文字角色

表中的字号、字重、行高分别对应 `--font-size-*`、`--font-weight-*`、`--line-height-*`。数值供核对，组件引用令牌。字重 regular 为 400，medium 为 500，semibold 为 600。行高 tight 为 1.25，ui 为 1.4，body 为 1.55。

| 内容 | 字号 | 字重 | 行高 | 典型位置 |
| --- | --- | --- | --- | --- |
| 一级页面标题 | xl · 20px | semibold | tight | 独立页面、后台页头 |
| 弹窗或主要栏标题 | lg · 16px | semibold | tight | 通用设置、智能体栏 |
| 面板小标题 | md · 14px | semibold | ui | 内容卡片分区、预览小标题 |
| 会话顶栏 | md · 14px | medium | ui | 当前会话名 |
| 阅读正文 | md · 14px | regular | body | 长段落、消息正文 |
| 表单分组标题 | ui · 13px | semibold | ui | 外观、即时通讯 |
| 表单上置字段标题 | sm · 12px | semibold | ui | Desktop、Web 和 Admin 共用 `.form-field-title`，标题到输入框用 XS |
| 行内字段、常规按钮、选中项 | ui · 13px | medium | ui | 文件打开方式、当前导航、已选会话 |
| 普通列表、导航、表格值 | ui · 13px | regular | ui | 文件名、未选会话 |
| 辅助说明 | sm · 12px | regular | body | 字段提示、空状态说明 |
| 元信息 | xs · 11px | regular | ui | 时间、来源、计数 |
| 导航分组标签 | xs · 11px | semibold | ui | 工作台、资源 |

- 同一选项切换状态时保持字号和行高。用背景、描边和 medium 区分选中态。未读可用 semibold。紧凑工具栏按钮可用 sm，徽标数字可用 xs medium。700 保留给特殊展示和代码语法强调。
- 标题用 `--content-heading`，字段及关键值用 `--content-primary`，均为 100%。正文、普通导航用 `--content-body`（80%）。说明用 `--content-secondary`，时间和分组标签用 `--content-tertiary`（60%）。避免额外设置父级 opacity。
- UI、标题、正文、代码分别用 `--font-family-ui`、`--font-family-heading`、`--font-family-body`、`--font-family-mono`。Markdown 使用共享 markdown.css 的相对标题比例，保留阅读字号、行高和用户缩放。单行 UI 标签、按钮、状态文字与时间元信息统一使用 `--line-height-ui`（`1.4`），禁止对含文字的节点写死 `line-height: 1`（尤其搭配 `overflow: hidden` 时会裁掉 `p/g/y/q/j` 下伸部分）；`line-height: 1` 仅用于纯符号、图标容器或大号展示数字。
- 日历格内标记、文件类型图标、缩略示意图、图表刻度、展示数字与终端由各组件按实际几何约束处理。普通业务文字从表中选取。

## 根据相邻内容的关系决定间距

| 相邻内容 | 使用令牌 | 默认值 |
| --- | --- | ---: |
| 连续菜单行、同组侧栏选项、连续会话、紧邻分段选项 | `--option-gap` | 1px |
| 字段名到说明、标题到副标题、时间与来源、紧凑标签、同组小卡片之间、同组按钮之间 | `--space-xs` | 4px |
| 同组字段之间、分组标题到首个字段、小卡片内边距 | `--space-sm` | 8px |
| 表单左右列、常规卡片内边距、并列内容块 | `--space-md` | 12px |
| 独立分组之间、弹窗标题区与主体之间 | `--space-lg` | 16px |
| 大章节之间、宽屏弹窗左右内边距 | `--space-xl` | 24px |

连续选择行共享选中背景的排布节奏。每行仍保留自身点击区域。侧栏页签最小高度使用 `--sidebar-tab-height`（36px），双行内容允许撑高。普通图标与文字间隔用 SM，Web 主导航等宽栏沿用 MD。带说明的独立表单字段使用 SM。

### 页面和弹窗

- 玻璃面板之间使用 `--page-panel-gap`，桌面工作区为 8px，Web 和 Admin 默认为 12px。工作区内层从宿主继承该值。面板内容和工具栏分别用 `--page-content-inset` 和 `--toolbar-inset`，默认均为 12px。
- 设置页复用 `.pm-section`、`.pm-field-desc`、`.pm-sep`。分割线上下各留一份 `--settings-divider-gap`（12px），组内行距 8px，字段到说明 4px。避免同时给标题加下外边距和给父级加行距。
- Admin 页头到第一个页签、工具栏或正文用 `--admin-page-header-gap`（16px）。页签到正文用 `--admin-page-body-gap`（12px）。纵向卡片用 `--admin-page-panel-gap`（默认 12px）。保留后台布局统一管理的页面外边距。
- 布局容器统一提供 gap 和内边距。子组件只处理内部排版。使用分割线时由两侧容器各承担一侧间距。固定图标尺寸、边框、拖放热区及虚拟列表测量值单独维护。

## 示例

```css
.settings-group {
  display: grid;
  gap: var(--space-sm);
  padding-block: var(--settings-divider-gap);
}
.settings-group h3 {
  color: var(--content-heading);
  font: var(--font-weight-semibold) var(--font-size-ui)/var(--line-height-ui) var(--font-family-heading);
}
.field-description { display: grid; gap: var(--space-xs); }
.field-description small {
  color: var(--content-secondary);
  font: var(--font-weight-regular) var(--font-size-sm)/var(--line-height-body) var(--font-family-body);
}
```

## 开发验收

1. 从[基础令牌](../../../apps/ui/src/shared/assets/styles/tokens/primitives.css)与[组件令牌](../../../apps/ui/src/shared/assets/styles/tokens/components.css)选取已有值。新增角色同步更新[目录](../../../apps/ui/src/shared/views/Design/data/tokenCatalog.ts)和[设计页样例](../../../apps/ui/src/shared/views/Design/components/TypeSpacingGuide.vue)。
2. 在浏览器核对计算字号、字重、行高、相邻内容盒距离。重点检查切换选中态、长中英文名称、双行说明、窄窗和字体放大。
3. 检查亮暗主题下的分组对比度，确认辅助字未被二次降透明度。验证阅读区标题、代码、列表与普通 UI 互不覆盖。
4. 在仓库根目录运行 `corepack pnpm --dir apps/ui exec vitest run tests/design`，再运行涉及页面的行为测试。

## 控件尺寸与组合

Desktop、Web、Admin 共用以下规则。高度取 `--control-height-*`，按包含边框的最小高度计算。常规设置只选 SM 与 MD，主次色、危险态、禁用态、加载态都不改变尺寸。

| 场景 | 档位 | 字号与字重 | 组件及布局 |
| --- | --- | --- | --- |
| 小型关闭、辅助图标 | XS 22px | 纯图标 | 限紧凑辅助操作，提供可访问名称 |
| 纯图标操作 | SM 30×30 或 MD 36×36 | 图标居中 | `ActionButton icon-only` 零内边距，按同行选择尺寸，提供可访问名称。刷新用 `RefreshButton`，文字加图标仍按文字按钮处理 |
| 设置区单行输入、下拉触发器、同行按钮 | SM 30px | ui 13px，输入和选择 regular，按钮 medium | 设置容器统一提供高度，同组控件间距 XS 4px |
| 设置行内连接、查看、解绑等操作 | SM 30px | sm 12px medium | `ActionButton fit size="sm"`，图标文字间距 XS 4px，左右 SM 各 8px |
| 单选胶囊、分段内项 | SM 30px | sm 12px medium | `.choice-chip` 与存量 `.pm-style-chip` 共用规则，分段用 `SegmentedTabs`，左右各 12px |
| 列表行内图标操作 | SM 30px | 图标 14px | 正方形，保留焦点环与名称 |
| 普通表单单行输入、日期、下拉触发器 | MD 36px | ui 13px regular | `.form-input`、`SelectPopup`（图标文字与箭头间距 XS 4px，左右 SM 各 8px），Admin 通过 `AdminSelect` 复用 |
| 下拉、右键菜单、普通单行选择列表 | SM 30px | ui 13px regular，选中 medium | `PopupMenu` 的 `.popup-menu-item`（图标文字间距 XS 4px，左右 SM 各 8px）或共享 `.search-list-item`，连续行间距用 `--option-gap` |
| 侧栏选择行 | MD 36px | ui 13px，选中 medium | 通过 `--sidebar-tab-height` 引用，双行可增高 |
| 普通表单同行操作、弹窗底部保存和取消 | MD 36px | ui 13px medium | 默认 `ActionButton`，按内容宽度用 `fit`，图标文字间距 XS 4px，左右 SM 各 8px；工具栏主新建操作叠加 `.page-toolbar__action`，统一使用 `--toolbar-action-min-width`（96px）避免切页跳宽 |
| 独立大入口 | LG 42px | 按入口文字角色 | 仅用于已有大尺寸入口，普通设置不使用 |

- Desktop、Web 的个人设置使用 `.pm-content-body`，Admin 设置区和设计样例使用 `.settings-controls`。容器将 `--input-control-height` 设为 `--control-height-sm`，输入行高同步继承。单行输入、下拉、测试、保存和更新等操作统一 30px，控件调换顺序或禁用时尺寸保持一致。窄屏允许整项换行，每一行的控件上下沿都要对齐。不要按相邻关系或组件顺序覆盖高度。
- 普通业务表单、独立登录和注册输入框保持 MD（36px）。桌面独立登录和注册的底部按钮沿用 SM，标题和关闭按钮在同一行居中对齐。上置字段标题用 `.form-field-title`（12px、600、`--content-heading`）。开关保持原有轨道与滑块比例，多行编辑器按内容排版。
- 设置区 `.pm-field-row` 最小高度 SM，字段名与说明相隔 XS（4px），同行文字和控件相隔 MD（12px）。独立行之间用 SM（8px），同组输入、选择和操作之间用 XS（4px），分组分隔线上下各用 `--settings-divider-gap`（12px）。
- 胶囊组用 XS，连续菜单和分段内项用 `--option-gap`（1px）。互斥模式优先用 `SegmentedTabs`，需要铺满一行时传 `stretch`。常规分段的 30px 指单个选项，外框另含内边距与描边。紧凑工具栏的 compact 分段按外框 30px 对齐。
- 窄栏允许说明和控件组换行，保留完整点击区域。不要压缩字号来适配长文案。有副标题、描述或多行内容的列表项允许自然增高。页面只负责排列，共享组件负责高度、字重、内边距和交互状态。
- 验收时对照 `/design` 第 05 节与实际设置、管理端表单，在亮暗主题和窄宽度下切换选项、展开菜单、编辑后取消或保存，检查行高、焦点、换行与禁用态。设计页展示值从 CSS 读取，不另写一套数值或用伪元素覆盖文字。

### 浏览器回归

前端服务就绪后，在 `apps/ui` 运行 `corepack pnpm exec playwright test e2e/control-layout.spec.ts --project=chromium --no-deps`。用例使用独立空白登录态和模拟数据，验证桌面和 Web 的能力凭据行、Admin 配置、独立登录、项目表单、管理端邮件与 MCP 表单。布局测试需要浏览器计算实际边界，组件单测另行验证事件、选择状态和数据流。
