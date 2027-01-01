# 会话时间线与交互架构

[English](en/16-AGENT-SESSION.md) · [专题索引](00-INDEX.md) · [消息协议](09-MESSAGE-PROTOCOL.md) · [桌面外部智能体](14-EXTERNAL-AGENTS.md)

本文档说明咕咕主会话与桌面外部智能体（Codex / Antigravity / MiniMax Code / WorkBuddy / DSH）共用的**会话渲染架构与交互规则**：一轮对话分成哪几个区域、哪些内容会被收起、以及修改对应行为时去哪找代码和测试。

后端事件流与持久化历史见[消息协议](09-MESSAGE-PROTOCOL.md)，客户端驱动与进程生命周期见[桌面外部智能体](14-EXTERNAL-AGENTS.md)。

会话消息与用户锚点由 [Core](../../packages/core/src/sessions/) 管理。运行版本、事件序号、续接和去重由 [Store](../../packages/agent-store/src/run/) 管理。重挂载先恢复阅读位置并校准快照。实时事件按游标推进，补读不得产生新的成功提醒。

## 一轮对话的渲染结构

```mermaid
flowchart TD
  R[原始消息行] --> P[projectChatRows 投影]
  P --> S[工作摘要区 planTurnWorkSummaries]
  P --> A[产物区 extractTurnArtifacts]
  P --> F[最终回复区 末尾连续已确认正文]
  S --> L[ChatMessageList 渲染]
  A --> L
  F --> L
```

一轮已完成对话从上到下由三部分组成：**工作摘要区**（显示为「工作了 xx」）、**产物区（Artifacts）** 和 **最终回复区**。

## 1. 工作摘要区（Work Summary）与白名单机制

为了不让大量工具调用把聊天刷屏，一轮对话完成后，中间过程会自动收起为一行 **`工作了 xx`**（没有可靠时间戳时显示「工作过程」），点击展开查看全部步骤。

折叠采用 **白名单机制**：只把明确列在白名单里的行留在摘要外，其余所有中间步骤统一收进工作摘要区。这样后续新增内部步骤时不会意外散落在聊天正文里。

**白名单（始终留在摘要外）：**
- `user`（触发消息）：作为回合起点和摘要唯一 key。
- **最终回复区（末尾连续已确认 `assistant` 正文）**：从末尾向前扫描，只要连续都是已完成的助手正文就全部保留（1..N 条）。这样后台任务完成后的简短确认，或 Agent 分多条说完的回复，都不会把前面的主回复收进摘要。
- `member` / `interaction`：智能体间消息、确认/审批卡，不进入摘要，并在其前后切开独立分段。
- `keepVisible` 保留围栏代码（含 `gugu-ui`、Mermaid）、超过两行非空内容的报告、已渲染的智能视图、表格和预格式化块，以及含显式 HTTP(S) Markdown 导航链接的消息。单独出现的裸网址和行内代码不触发保留。
- 所有区段统一应用上述规则，覆盖多次 `ask_user` 问答及 `steer` 引导消息前后。问答卡保留原位，引导消息结算前一轮并开启新一轮。
- `send_link_buttons` 的导航按钮随原消息保留，即使正文为空也可见。工具调用记录可折叠，Artifacts 继续提取图片和文件，不重复展示按钮。

**默认收进工作摘要区：**
- 普通工具调用（读/改文件、执行命令、搜索等）
- 工具之间夹着的短过渡语（1–2 行，含行内代码也照常收纳）
- 上下文压缩提示（`context_compacted`）与系统过程提示（`system`）

**不折叠条件**：该轮仍在执行或流式输出、存在待确认（`waiting`）或中断行、或末尾最后一条不是已确认的 `assistant` 正文。

**分段与动画锚点**：
- 运行中插入引导消息（`isSteer`）时，其前面的过程会提前结算为独立的工作摘要区。
- 末尾保留多条连续回复时，`finalIndex` 指向这组回复的**首条**可见消息，用于对齐收起动画；总耗时仍计算到最后一条回复。

## 2. 产物区（Artifacts）

所有媒体/文件产出及生图进度统一归位到 **Artifacts 产物区**（`TurnArtifacts`）：
- 生成图片
- **生图状态占位卡（`generated_status`）**：从开始到完成固定待在产物区，避免先出现在工具列表里、出图后再跳位置
- Agent 查看过的图片
- 发送出的文件附件

归入产物区后，普通工具列表不再重复显示同一项。咕咕主会话与外部智能体共用这套提取和渲染逻辑。

## 3. 工具活动行

- **分类图标**：按工具类型映射固定图标（终端、文件、搜索、MCP 等），未匹配项使用兜底图标。
- **状态配色**：进行中使用中性主色呼吸动效，失败/异常才使用危险色，避免把正常执行误看成报错。
- **间距令牌**：工具行、展开详情与抽屉间距统一使用 `--space-xs`。

## 4. 输入框、三档授权与滚动

- **三档授权（`ApprovalMode`）**：
  - `confirm`（请求确认，默认）：每次操作前询问；
  - `smart`（智能授权）：由驱动原生智能审阅自动判断风险，低风险放行、高风险仍询问（Codex / Antigravity / MiniMax Code / WorkBuddy 支持）；
  - `full`（完全授权）：自动放行（是否受原生沙箱约束以各驱动说明为准）。
  - 各驱动在 `nativeProviders[driver].approvals` 自声明支持档位，`ChatComposer` 自动渲染 2 档或 3 档，不在 UI 里硬编码驱动分支。
  - 切换工作区、切换账号或重连时自动重置回 `confirm`；咕咕 MCP 的删除等危险操作在任何档位均需本人确认；旧值 `'auto'` 由 `normalizeApprovalMode()` 按驱动真实能力迁移（WorkBuddy → `smart`，其余 → `full`）。
- **附件与草稿恢复**：切换会话恢复已有附件时保留 `sendDisabled`，不额外叠加「处理中…」标签；上传新附件时显示带旋转图标、虚线框、与普通附件标签等高（`34px`）的处理中标签。
- **滚动跟随**：用户上翻阅读历史时发送新消息不强制跳底，仅在本身贴底时自然跟随。工作过程自动收纳的阅读态判定复用同一份贴底状态（`!bottom.isPinned()`），避免最终回复刚撑高列表时误判为上翻并锁死展开态。

## 源码与测试导航

| 要改什么 | 看这里 | 测试 |
| --- | --- | --- |
| 工作摘要区、白名单与连续正文保留 | [turnSummary.ts](../../apps/ui/src/shared/components/common/chat/messages/tools/turnSummary.ts) | [turn-summary.test.ts](../../apps/ui/tests/chat/turn-summary.test.ts) |
| 收起动画与阅读位置保护 | [useTurnCollapse.ts](../../apps/ui/src/shared/components/common/chat/messages/tools/useTurnCollapse.ts) | [turn-summary.test.ts](../../apps/ui/tests/chat/turn-summary.test.ts) |
| 会话时间线容器与渲染编排 | [ChatMessageList.vue](../../apps/ui/src/shared/components/common/chat/messages/ChatMessageList.vue) | — |
| 产物区与生图状态占位 | [turnArtifacts.ts](../../apps/ui/src/shared/components/common/chat/messages/tools/turnArtifacts.ts) | — |
| 输入框、附件态与授权菜单 | [ChatComposer.vue](../../apps/ui/src/shared/components/common/chat/composer/ChatComposer.vue) | [approval-mode.test.ts](../../packages/external-agents/tests/approval-mode.test.ts) |
| 授权 IR 定义与驱动声明 | [ir.ts](../../packages/external-agents/src/shared/ir.ts) / [ui.ts](../../packages/external-agents/src/shared/ui.ts) | [approval-mode.test.ts](../../packages/external-agents/tests/approval-mode.test.ts) |
