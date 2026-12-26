# @gugu/external-agents

> 已由原 `@gugu/agent-adapter` 更名为 `@gugu/external-agents`（`packages/external-agents/`）。整包交付与宿主装配遵循 [ARCH-8](../../docs/prds/PRD-ARCH-8-功能模块化与页面扩展架构.md)，具体智能体行为与验收遵循 [AGENT-11](../../docs/prds/PRD-AGENT-11-Agent解耦与桌面智能体接入.md)。

`@gugu/external-agents` 负责面向桌面端「智能体」区域的**契约、统一事件 IR、投递状态机与驱动协议层**，首版接入本机 **Codex App Server** 与 **Antigravity CLI（ACP）**。桌面端页面 UI 统一维护在 `apps/ui/src/desktop/external-agents/`，直接复用共享组件、设计令牌与 GuguChat 渲染能力，不被 `apps/ui/src/web/` 或 `apps/web-host/` 引入。

内置咕咕的模型请求仍由 [Model Gateway](../model-gateway/README.md) 处理。

## 目标设计

```mermaid
flowchart TD
  User["用户从桌面「智能体」页面发送消息"] --> UI["apps/ui/src/desktop/external-agents（双栏布局 / GuguChat 风格对话）"]
  UI --> Bridge["桌面受控桥接（仅暴露枚举操作与本地 ID）"]
  Bridge --> Host["桌面宿主（校验身份、工作区与目录授权）"]
  Host --> Server["src/server（会话服务、投递状态机、串行锁）"]
  Server --> Store[("本机映射、投递与交互记录")]
  Server --> Driver{"选择驱动"}
  Driver --> Codex["Codex App Server (stdio JSON-RPC)"]
  Driver --> Agy["Antigravity 专用适配 (agy acp)"]
  Agy --> ACP["ACP 客户端"]
  Codex --> Events["统一运行事件 IR"]
  ACP --> Events
  Events --> Server
  Events --> UI
```

核心设计约束：

- **先登记再投递**：每次发送先记录本地投递 ID（`Recorded`），同一 `owner + sessionId + clientRequestId` 幂等去重，参数摘要不同拒绝。
- **会话级串行**：以真实原生会话为粒度串行执行，跨窗口共享锁，同一会话同时只允许一个在途任务。
- **失联不盲目重发**：进程退出或回执丢失进入 `Unknown` 终态前状态，阻止重复发送并保留核对入口；只有经原生协议查证后才能转为 `Completed` / `Failed` / `Cancelled` 或重新接管。
- **交互一次消费**：审批与提问绑定原生请求 ID、连接代次与有效期，一次消费、过期拒绝；进程退出或账号切换立即撤销待答权限。
- **能力门控的多模态与模型选择**：首版支持按驱动协商能力动态开放附件（图片/文件）、音频内容块（客户端负责录音）与 **Agent 自身模型选择**（与咕咕内置模型预设严格隔离）。
- **安全与隔离**：默认不向外部智能体传入咕咕历史、私人记忆、模型密钥、IM 消息或服务器凭据。跨智能体转交必须由用户选中摘录并显式确认。
- **按需探测**：冷启动不拉起外部 CLI；仅在进入「智能体」区域或用户点击检测时按需探测版本与登录态。

首版不包含网页外部智能体入口、远程执行器、开放任意 ACP 命令、Claude 驱动（仅预留目录）、第三方插件安装、自动下载 CLI 或迁移原生历史。

## 包职责与边界

| 层级 | 负责内容 | 禁止事项 |
| --- | --- | --- |
| 本包 `src/manifest.ts`（`./manifest`） | 静态声明模块 ID `gugu.external-agents`、桌面支持范围、导航入口 `/agents` 与命令 | 导入 Node 驱动、数据库或宿主实现 |
| 本包 `src/shared/`（`./contracts`） | 公共契约、统一事件 IR、能力快照、桥接操作枚举、投递状态枚举与校验逻辑 | 引入 Electron、Node 进程句柄、数据库或 UI 组件 |
| 本包 `src/server/`（`./server`） | `AgentDriver` 实现（Codex、Antigravity、ACP 客户端）、会话映射/投递状态机/交互消费服务、进程监督与脱敏分类 | 直接查询业务表、绕过宿主授权、把敏感原文写入日志 |
| 桌面 UI `apps/ui/src/desktop/external-agents/` | 双栏页面、专属驱动图标、GuguChat 样式会话列表/消息气泡/发送栏、确认卡片、新建与转交弹窗（复用 `@/components/...` 与设计令牌） | 导入 `src/server/`、Node 驱动或原生进程句柄 |
| 桌面宿主 `apps/desktop` | 身份绑定、真实路径与工作区校验、受控存储/迁移/进程端口注入、启停排空与受控 IPC 桥接 | 复制驱动协议逻辑或各自维护工具清单 |
| Web 宿主 `apps/web-host`、`apps/ui/src/web/` | 不选入、不加载本包及桌面 UI 目录 | 打包任何本包页面、异步块、翻译、服务或驱动 |

### 导出入口

| 目标入口 | 作用 | 允许加载方 |
| --- | --- | --- |
| `@gugu/external-agents/manifest` | 静态模块清单 | 桌面装配器、构建检查 |
| `@gugu/external-agents/contracts` | 共享契约、事件 IR 与校验 | 主进程、渲染进程、测试 |
| `@gugu/external-agents/server` | 会话服务与驱动实现 | 仅桌面主进程、Node 测试 |

> 桌面 UI 不再在 `packages/external-agents/` 内单独维护 `./ui` 入口，统一放在 `apps/ui/src/desktop/external-agents/`，避免把公共控件层拆成额外依赖包。

## 目录结构

```text
packages/external-agents/
├── package.json                        # [待更新] 迁移为 ./manifest、./contracts、./server 三入口
├── tsconfig.json                       # [已有] 严格 TypeScript 配置
├── README.md                           # [已有] 本说明文档
├── src/
│   ├── manifest.ts                     # [待新增] 静态模块清单（gugu.external-agents）
│   ├── shared/                         # [待迁入] 公共契约、统一事件 IR 与校验
│   │   ├── index.ts                    # [待新增] ./contracts 入口
│   │   ├── contracts.ts                # [待迁移自 src/contracts.ts] 驱动、会话与能力快照契约
│   │   ├── ir.ts                       # [待迁移自 src/ir.ts] 统一消息、工具、交互与状态事件 IR
│   │   ├── delivery.ts                 # [待新增] 投递状态机枚举、转移规则与错误分类
│   │   └── bridge.ts                   # [待新增] 桌面桥接操作枚举与参数/结果校验
│   └── server/                         # [待迁入] 仅桌面主进程加载
│       ├── index.ts                    # [待新增] ./server 入口
│       ├── service.ts                  # [待新增] 会话映射、串行锁、投递登记与交互一次消费服务
│       └── drivers/                    # [待迁入]
│           ├── acp/                    # [已有 → 待迁入] ACP 客户端与线协议（已含 session/set_config_option）
│           │   ├── index.ts
│           │   └── protocol.ts
│           ├── codex/                  # [已有 README → 待实现驱动] Codex App Server 驱动
│           ├── antigravity/            # [待新增] Antigravity CLI（agy acp）驱动适配
│           └── claude/                 # [已有 README，首版仅预留]
└── tests/
    ├── acp/
    │   └── protocol.test.ts            # [已有] ACP 协议单测
    ├── delivery/                       # [待新增] 投递状态机、并发串行与交互一次消费单测
    └── drivers/                        # [待新增] Codex / Antigravity 合成协议帧回归

apps/ui/src/desktop/external-agents/    # [已落地 Mock 预览] 桌面端「智能体」UI
├── types.ts                            # 对齐目标 ./contracts 的前端类型契约
├── mockService.ts                      # 内存 Mock 服务（流式、附件/语音、模型切换、审批/提问、Unknown 核对）
├── index.vue                           # 双栏布局主页面
├── utils/
│   └── labels.ts                       # 驱动名、状态文案、时间与目录显示辅助
├── composables/
│   └── useExternalAgents.ts            # 状态编排、附件/语音、模型切换与 ConfirmDialog 集成
└── components/
    ├── AgentDriverIcon.vue             # Codex / Antigravity / Claude 单色 SVG 品牌标识
    ├── ConnectionCards.vue             # 左栏底部紧凑本机连接状态行
    ├── SessionListPane.vue             # 复用 GuguChat exp-session-item 样式与 hover 解除关联
    ├── SessionDetailPane.vue           # 复用 GuguChat 气泡、安全 Markdown 与通栏底栏发送区
    ├── InteractionPromptCard.vue       # 权限审批与提问卡片（使用现有卡片令牌色与自适应宽度）
    ├── NewSessionModal.vue             # 新建任务弹窗（目录与隔离确认）
    └── HandoffModal.vue                # 「交给另一智能体」摘录预览确认弹窗
```

## 协议映射摘要

| 操作 | Codex App Server | Antigravity（`agy acp`） |
| --- | --- | --- |
| 启动与探测 | stdio JSON-RPC，`initialize` → `initialized`，再检查账户 | stdio JSON-RPC，`initialize` 协商 ACP 版本、认证与能力 |
| 创建会话 | `thread/start` | `session/new`（传入授权目录，返回 `configOptions`） |
| 已有会话 | `thread/list`、`thread/read`、`thread/resume` | 按协商能力发现；支持 `loadSession` 时调用 `session/load` |
| 模型选择 | `model/list`、`modelProvider/default/set` | `session/set_config_option`（兼容旧版 `session/set_model`） |
| 发送与媒体 | `turn/start`（支持文本、`image`/`localImage`、`audio`/`localAudio`） | `session/prompt`（按 `promptCapabilities` 传文本、图片、音频块） |
| 审批与提问 | 处理命令/文件审批与用户输入请求 | `session/request_permission` 映射可选项，无法表达的明确拒绝 |
| 停止与终态 | `turn/interrupt`，等待 `turn/completed` | `session/cancel`，解读响应 `stopReason` |

## 统一会话通信与 MCP 复用（后续增量 Phase 5）

作为独立增量切片（不阻塞单会话驱动首发），外部会话将复用既有契约而不另造新工具名：

- 通过 `session_list` / `session_read` / `session_send` 的 `platform` 字段与稳态枚举统一发现与收发，外部投递共用 `toolCallId` 收据去重与会话串行锁。
- 通过薄 MCP Server 复用现有 `search_tools` / `call_tool`；默认关闭，按连接/会话显式开启可用工具范围。

## 参考

- [Codex App Server](https://developers.openai.com/codex/app-server/)
- [Claude Agent SDK 会话浏览器](https://platform.claude.com/cookbook/claude-agent-sdk-05-building-a-session-browser)
- [Agent Client Protocol](https://agentclientprotocol.com/protocol/overview)
- [T3 Code 编排设计](https://github.com/pingdotgg/t3code/blob/main/docs/orchestration-v2/README.md)
- [HAPI 架构](https://github.com/tiann/hapi/blob/main/docs/guide/how-it-works.md)
