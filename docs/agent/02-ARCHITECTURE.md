# Agent 的宿主与共享层

[目录](00-INDEX.md) · [English](en/02-ARCHITECTURE.md)

共享 Harness 负责执行循环、终态提交与实时提醒判断。`@gugu/agent-store` 负责 SQLite 和 PostgreSQL 检查点事务。`@gugu/agent-host` 装配桌面运行时与双端 Worker 入口。Core 提供事务内业务操作。直接从所属包导入，原 `@gugu/core/agent` 已移除。

同一条消息从网页或桌面发出时，宿主负责核验身份和保存数据，Agent 负责组织模型与工具调用。沿这条边界可以定位两端行为差异。
Web Host 与桌面共享内置 Agent 和协作契约。桌面另装配原生客户端。按改动范围阅读以下专题。

[子 Agent](13-SUBAGENT.md) · [外部智能体](14-EXTERNAL-AGENTS.md) · [多智能体协作](15-AGENT-COLLABORATION.md)

## 按写入职责定位

| 要改什么 | 从哪里开始 | 需要保持的条件 |
| --- | --- | --- |
| 模型回合、工具调度和终态 | [execution](../../packages/agent/src/harness/execution/) → [lifecycle](../../packages/agent/src/harness/lifecycle/) → [persistence](../../packages/agent/src/harness/persistence/) | 纯决策不持有数据库、IPC 和客户端设置。发布前先等持久化回执 |
| Run、续接、交互、协作投递 | [agent-store](../../packages/agent-store/src/) 的 run、interaction、subagent、sessions、effects | 按受信身份校验 owner、会话、执行版本和租约。只有当前写事务能确认结果 |
| 消息、历史、附件、业务索引 | [Core 会话域](../../packages/core/src/sessions/) 和实际业务模块 | 同库写入用传入的事务和已复核的用户锚点。Core 不反向引用 Store 或 Host |
| 桌面进程、Web 派发和关闭 | [agent-host](../../packages/agent-host/src/) 的 desktop、sqlite、postgres、worker | 宿主提供账户、模型、文件和渠道能力。按会话互斥，跨会话有界并发 |
| 用户看到和听到的结果 | [通知策略](../../packages/agent/src/harness/notifications/policy.ts) → [客户端协调器](../../apps/ui/src/shared/utils/chatReplySound.ts) | 服务端决定资格，桌面主进程选窗，展示时核对当前账号、焦点和设置 |

桌面开发与生产都从 `@gugu/agent-host/desktop/stdio` 和 `desktop/worker` 加载协议。Web [运行重建](../../apps/web-host/src/modules/agent/run/reconstruct.ts)注入 PostgreSQL、Redis、身份和渠道能力。生产构建先编译 Agent、Store 与 Core，再编译 Host。业务侧通过 [agent-ports.ts](../../packages/core/src/sessions/agent-ports.ts) 注入协作和会话操作。

## 会话与执行的命名

一个 `Session` 保存消息（`Message`）、置顶记录和待发送队列，可以先后发起多个 `Run`。同一 Run 可以经过多轮模型交互（`Turn`）、工具调用和用户确认（`Interaction`）。断线后重新订阅事件流（`Stream`）不会创建新会话。模型上下文（`Context`）可以压缩，持久化历史（`History`）仍按会话读取。

| 定位目标 | 共享实现 |
| --- | --- |
| 当前会话、列表与切换 | [useChatSession](../../apps/ui/src/shared/components/common/chat/sessions/useChatSession.ts) 编排状态，[useChatSessions](../../apps/ui/src/shared/components/common/chat/sessions/useChatSessions.ts) 管理列表与切换 |
| 发送、停止、恢复与事件消费 | [run](../../apps/ui/src/shared/components/common/chat/run/useChatStream.ts) 消费 Run 事件，消息展示与用户操作归入 [messages](../../apps/ui/src/shared/components/common/chat/messages/) |
| 会话目录与跨会话投递 | [SessionDirectoryPort](../../packages/agent/src/tools/sessions/directory.ts) 适配持久目标的目录、读取和投递 |
| 历史消息与搜索 | [SessionSearchPort](../../packages/agent/src/tools/sessions/index.ts) 提供内部检索，公开历史读取使用 `agent_read`。[协作目录](../../packages/agent/src/tools/agents/directory.ts)校验目标和分页参数，[检索适配器](../../packages/agent/src/rag/adapters/sessions.ts) 生成索引文档 |

IM 的 [ImConversationScope](../../packages/gateway/src/ir/inbound.ts) 表示平台私聊或群聊，宿主通过绑定定位内部 Session。[迁移 0080](../prds/completed/%5B已完成%5DPRD-AGENT-10-会话命名与存储迁移.md) 统一会话表与消息序号。消息按 `agent_messages.message_seq` 排序，在 Core 中映射为 `messageSeq`。检索来源 `conversation` 和导出格式保持稳定。

## 一条请求经过哪些边界

```mermaid
flowchart TD
  W[浏览器] --> H[Web Host]
  D[桌面渲染进程] --> E[桌面主进程与本地宿主]
  G[IM 适配器] --> H
  G --> E
  H --> R[Agent Chat Service 与 Runtime]
  E --> R
  R --> S[场景与上下文准备]
  S --> L[Canonical Runner]
  L --> P[模型适配器]
  L --> T[受授权的工具端口]
  L --> C[检查点与事件存储端口]
  C --> A[Web PostgreSQL]
  C --> B[Desktop SQLite]
```

图中的两个存储实现由宿主二选一。Web 的队列唤醒、桌面的本地扫描和客户端的事件订阅分别解决何时执行、何时恢复和何时显示的问题。追踪一次运行时，先用账号、会话和 Run 定位检查点，再按事件序号对照客户端。

## 依赖方向

| 层 | 实现与职责 |
| --- | --- |
| [Web Host](../../apps/web-host/src/) | Fastify 路由、会话认证、PostgreSQL 事务、Redis 协调和服务启停。`modules/agent/` 连接聊天用例，`modules/im/` 连接网关。 |
| [Desktop](../../apps/desktop/src/main/) | Electron 主进程与本地 Core 宿主负责可信账号、SQLite、本机文件和平台权限。渲染层通过受限接口调用。 |
| [Harness](../../packages/agent/src/harness/) | `runtime.ts` 连接上下文和 Provider，`chat-service.ts` 编排聊天，`create-harness.ts` 装配执行器，`execution/coordinator.ts` 协调各轮。终态只走同一个提交协议。 |
| [Agent Store](../../packages/agent-store/src/) | 按方言管理准入、租约、检查点、Outbox、续接、交互与子任务。会话域在同一事务写入业务历史。 |
| [Agent Host](../../packages/agent-host/src/) | 绑定平台凭据、执行端口、跟踪与调度，承载桌面 Worker 的 IPC 和标准输入输出。 |
| [Core](../../packages/core/src/) | 管理业务实体、会话历史和资源授权，通过注入端口读取运行状态。 |
| [Gateway](../../packages/gateway/) | 适配平台消息与投递，结合宿主核验过的身份和 [IM 场景](../../packages/agent/src/scenes) 参与运行。 |

## 对话中的文件产物

[共享运行层](../../packages/agent/src/harness/execution/coordinator.ts)将工具返回且已校验的文件、文件夹引用写入助手展示事件的 `files`。每项带有类型、名称、引用和来源工具调用编号。它们只用于展示，不进入待投递附件队列。实时事件与恢复后的时间线使用相同结构。

[共享产物提取](../../apps/ui/src/shared/components/common/chat/messages/tools/turnArtifacts.ts)优先采用来源调用对应的引用，IM 批量回执只收集明确发送成功的项。按引用、附件编号或完整路径去重，同名文件可并存。正文网页链接只做导航，智能视图使用结构化对象引用，不扫描 HTML 重建旧卡，不迁移历史消息。

咕咕与桌面 Codex、Antigravity、DeepSeek Harness、WorkBuddy 复用[文件卡](../../apps/ui/src/shared/components/common/chat/messages/tools/FileCardSurface.vue)。仅有原生标签时不从名称推断本机路径或投递成功。打开与下载沿用宿主文件访问和权限检查。

## 例子：同一项目在两端都可见，文件却打不开

先比对项目归属和当前账号，再按宿主解析工作区。桌面读取本机获准目录，Web Host 读取实例可访问的目录。项目记录同步后，服务器仍可能没有对应文件。先验证文件在目标宿主上存在，再查授权和工具端口，避免将本机绝对路径传给服务端作为授权依据。

## 改动放在哪里

- 两端都要遵守的参数校验、工具可见性和运行状态转换在 Agent 实现。平台专属 I/O 留在宿主，公共 UI 通过共享契约消费结果。
- 跨端数据库变更遵循[迁移规范](../../packages/database/README.md)。先确定共享编号和验证条件，再分别实现 PostgreSQL 和 SQLite 步骤。
- 新场景从[场景说明](../../packages/agent/src/scenes/)开始。场景可以缩小本轮可用范围，不能从模型文本、渠道昵称或客户端提交的 owner ID 提升权限。
- 可选观测通过 `AgentObservationPort` 发出。Collector 不可用时仍需完成运行和投递。

参见[仓库架构](../architecture/README.md)、[存储](../backend/storage.md)。

## 跨会话投递的事务边界

[共享工具](../../packages/agent/src/tools/agents/directory.ts)校验输入，[会话读取器](../../packages/agent-store/src/sessions/session-tools.ts)限定归属。Web 在[同一事务](../../apps/web-host/src/modules/agent/tools/session-delivery.ts)写入消息、登记运行、入队并保存回执，提交后通知。桌面先[落库](../../apps/desktop/src/main/modules/agent/sessions/session-delivery.ts)，再由[本地调度](../../packages/agent-host/src/sqlite/session-runs.ts)检查目标空闲状态并启动运行。恢复时先检查回执和目标运行。

## 源码入口

核对聊天用例与宿主注入的端口。

[`chat-service.ts`](../../packages/agent/src/chat-service.ts) → [`runtime.ts`](../../packages/agent/src/runtime.ts) → [`harness/execution/tool-ports.ts`](../../packages/agent/src/harness/execution/tool-ports.ts)

## 从入口追踪运行与维护

| 入口 | 可信身份和提交点 | 结束与恢复 |
| --- | --- | --- |
| Web 普通聊天 | 已认证账号与租约，事务提交检查点和消息 | 调度器确认结算后触发维护，未结算交给租约恢复 |
| 桌面聊天 | 本机当前账号与 SQLite 准入记录 | 会话执行器结束后复核数据库，账号关闭等待在途任务 |
| 交互恢复 | 绑定运行的交互回执，事务校验并消费一次 | 继续已有检查点，未知写入保留待核对状态 |
| IM | 可信平台与机器人绑定，收件箱及发送回执 | 渠道维护负责引用链与重复投递保护 |
| 定时任务 | 任务所属账号与执行租约，提交执行记录 | 两端共用任务查询，投递由各自渠道确认 |
| 子 Agent | 父运行委托与子会话身份，提交子运行结果 | 父会话唤醒由持久状态驱动 |
| 跨会话投递 | 同一账号的目标会话，事务写入消息及待处理状态 | 按目标会话唤醒，不重复写入 |

[调度执行器](../../packages/agent/src/harness/scheduling/dispatch-worker.ts)通过端口接收执行与恢复能力。[历史维护](../../packages/core/src/sessions/retention.ts)在事务内复核账号、来源、空闲、待处理消息和摘要窗口。维护异常不改变已提交的回答。补扫沿用相同规则。记忆提取与历史裁剪独立，检索共用[六类关系数据源](../../packages/core/src/rag/host-sources.ts)，记忆和知识的存储由宿主注入。

### 智能视图与对象引用

共享提示默认选取重点对象，避免重复图表，次要资料按需展开。流式与完整消息采用相同布局。IM 不注入此规范。

标题与说明由 `smartValidation.ts` 声明，`smartPresentation.ts` 统一转义并按场景生成标题、表格题注、图注和折叠摘要。表格首参数只作标题，列名用 `columns`。编译器先校验列定义，再逐行检查值和列数。列表、表格和图表单行无效时跳过该行，保留其余数据和源行号。全部无效时只对当前组件报错。警告可悬停查看，也可点击或用键盘展开。流式阶段不插入诊断，收尾后再显示。未知行为字段、条件、对象和路径仍严格校验。

共享布局引擎位于 `apps/ui/src/shared/components/common/chat/messages/smart/layout/`。编译和校验仍按原始 DSL 处理深度、数量、顺序、对象授权与控件绑定。流式阶段先按原结构显示，完整后由 `semantics.ts` 识别独立卡片、资源组、关联控件与连续正文，展开双列内仅用于包装独立卡片的无样式栈。标题跟随首组，条件块、面板、显式外观和交互边界保留。分区中的连续详情卡无需手写网格。显式网格仅接受 `@grid(2)` 分栏，缺省或无效列数保持纵排。

`plan.ts` 只接收布局单元的宽度偏好、高度与跨度。每个网格独立判断可用宽度，低于 720 CSS 像素时还原单列。先满足最小宽度和 `span: 2`，再比较行对齐、短列补位、混合跨列、末组跨列和单列。评分计入总高度、空白、高度差、宽度不足和切换代价。跨列前等待较长一列产生的中间空白另计成本。相邻同类详情和紧凑列表进入双列流时形成软分组，优先同行或同列相邻，错开时计入分组代价。规划与实测定位共用同一放置规则。绑定控件、条件容器和显式跨列仍保持完整。内层网格可在父级整行展开后恢复分栏。显式跨列从两列下方开始，后续重新从左排起。

`GuguChatCitations.vue` 通过 `layout/observe.ts` 观察尺寸。每帧合并变化，只更新相关网格和祖先，重复尺寸复用已有结果。用子项实测值同时估算内层单列与双列高度，列宽确定后按真实高度定位。异步加载、筛选、切换和折叠只改变 CSS 位置，保持 DOM 阅读顺序、焦点和输入值。视图更换时断开观察并取消排队帧。

Web 和桌面端的咕咕与外部智能体回复共用 Markdown 解析、布局校验、对象读取和导航。咕咕在支持智能视图的场景加载 `smart_view.md`，外部 MCP 初始化说明引导按需读取同一指南。顶层、section 和 stack 的连续普通 item 编译为标准 list，保留原行号、字段校验、操作限制与条数上限。错误条目单独提示，显式列表和专用组件保持原语义。仅识别 `gugu-ui` 围栏内的括号式 DSL，编译为内存中的强类型组件树。客户端直接校验，无需调用智能体工具。JSON 数据不再解析，其他围栏按普通代码处理。流式仅提交已换行且参数完整的调用，收尾时再处理末行。跨行调用保留起始行号。缺少右括号时，仅允许单字符串展示组件恢复为纯文本。局部错误按围栏内行号提示原因与写法，非法颜色仅提示警告并保留组件，分区标题错误保留正文，条件无效时不展开。绑定按视图内唯一 id 解析。应用内导航使用结构化按钮。聊天 Markdown 不放行 `gugu://`，不恢复旧链接、快照或固定模板。IM 私聊、群聊均不装配智能视图提示。客户端按当前账号读取，消息内合并重复请求。模型提供的详情和样式不进入对象卡。文件与产物共用文件卡，文件卡本身不代表已经发送。

未知容器只触发只读恢复。智能视图编译器先用 `smartRecovery.ts` 筛选静态文本、分区、列表、表格、图表和简单数值，再用正常字段与数量校验按原序纵排。它不解释未知参数或旧布局，不注册列表 ID，不穿透条件、选项、控件和对象引用。恢复文本中的链接仅显示为文字。无法恢复的节点保留局部提示，不影响相邻正常组件。普通样式修正可静默完成，布局恢复在内容右上角提示，部分内容缺失时显示可展开的摘要。诊断只包含行号、受控字段和修正说明。

连续短静态指标按容器宽度自然换行，不改变正文列数。显式网格、绑定、条件和独立样式保留原布局。`/design` 的「布局恢复」和「局部警告」用例用于核对窄窗和键盘操作。桌面开发构建将共享指南复制到运行目录。绑定 IM 的会话从客户端直接发起时仍使用默认场景，来自 IM 的轮次不注入该指南。
