# Gugu 2.0 Harness 重构与 Core 收敛方案

> **主体迁移完成，保留待验收项，尚未合并** · 2027-01-02 · 适用 Desktop、WebHost、共享 UI 与内置 Agent
>
> 本文统一规划 Agent 迁出、执行生命周期、双端持久化、完成通知与 SQLite 性能治理。全部工作共用一套任务编号和一次最终验收。执行时只在第 8 节勾选进度。

[范围](#1-范围与决策) · [现状](#2-现状与证据) · [架构](#3-目标架构) · [目录](#4-目标目录与迁移映射) · [协议](#5-生命周期与副作用) · [通知](#6-通知判断与路由) · [性能](#7-性能设计与验收目标) · [执行清单](#8-执行清单) · [验收](#9-验证与交付) · [回退](#10-风险与回退)

## 1. 范围与决策

用户发起一次对话后，应该能连续看到生成动画，看到真实的运行状态，在结果可靠保存后及时收到一次符合偏好的提醒。即使 IM 网络慢、记忆反思排队或页面重连，也不应重复生成、重复播音或丢失结果。开发者应当能从一个入口解释“为什么结束、为什么提醒、为什么这次没有提醒”。

| 决策 | 最终形态 |
| --- | --- |
| 执行内核 | 在现有 `@gugu/agent` 中形成 `harness/`，保留数据库零依赖。模型、工具、上下文、子 Agent 继续有独立领域目录 |
| 持久化 | 将现有 `@gugu/subagent-store` 扩建并改名为 `@gugu/agent-store`。两端共用事务契约，SQLite 与 PostgreSQL 分别实现 |
| 宿主装配 | 新建 `@gugu/agent-host`，持有共享装配、Worker 协议、事件和任务路由。Desktop、WebHost 保留平台适配 |
| Core 收敛 | 保留业务域、业务数据与工具适配、通用数据库生命周期。移除 Agent 执行、状态存储、协议和转发桶 |
| 完成与通知 | 一个已提交终态，多种投影。共享策略判断提醒资格，UI 决定展示，平台负责唯一接收方和实际播放 |
| 性能 | 对齐模型、持久化、客户端和后台任务时间点。优先在数据库所有者内调度维护，保留可靠性和恢复语义 |

**交付边界**：一项完整重构，按依赖分批验证，全部必做任务通过后统一验收。禁止长期维护新旧两套执行链。默认保持既有表结构、迁移编号、外部 API、事件序列与历史可读性。若可靠投递缺少必要的持久化数据，先按[数据库规范](../../packages/database/README.md)评审增量迁移，再切换对应路径。

**不改变**：用户模型与权限、工具审批、IM 主人与普通成员边界、外部 Agent 原生会话、上下文缓存策略、已有生成动画和用户通知偏好。独立分布式部署、业务域独立拆包、新提醒品类上线均不纳入本次验收。独立数据库 Worker 仅在第 7 节条件满足后另行决策。

## 2. 重构前现状与证据

### 2.1 基线

盘点基于 `5446fa6f3` 及当时工作区，包括尚未提交的终态优化。提交本身不含全部下述行为。本轮实测基线取 `977f6aeab` 和共同基线修复，详见第 8 节。早期迁出盘点基于 `1c396fd2b`，数值只用于查漏。已完成的[子 Agent 存储迁出](Gugu-2.0-Subagent-迁出方案.md)是现有基础。

| 现行入口 | 已有能力 | 待处理问题 |
| --- | --- | --- |
| [runtime.ts](../../packages/agent/src/runtime.ts)、[runner.ts](../../packages/agent/src/harness/create-harness.ts)、[core.ts](../../packages/agent/src/harness/index.ts) | 组装 Provider、上下文、工具执行与 Runner | 入口和转发散落，调用者难判断应依赖哪层 |
| [runner/loop.ts](../../packages/agent/src/harness/execution/coordinator.ts) | 约 1,616 行，主循环、状态变更、提交、发布、恢复以及成功提醒条件 | 提醒判断依赖历史结果和载荷，运行规则与副作用交叉 |
| [run/finalization.ts](../../packages/agent/src/harness/lifecycle/finalization.ts)、[context/assemble.ts](../../packages/agent/src/context/assemble.ts) | `finishForRun` 构造终态、准备历史、提交后等待 `afterFinal`，转入宿主完成处理与压缩维护 | 已提交与调用栈返回有时间差，后处理对上下文生命周期有依赖 |
| [SQLite Store](../../packages/agent-store/src/run/sqlite/store.ts)、[PostgreSQL Store](../../packages/agent-store/src/run/postgres/store.ts) | 租约、版本、检查点、事件、历史与会话释放。工作区已共享历史投影并增加分段计时 | 两端分别维护阶段顺序与方言实现，通用规则容易漂移 |
| [桌面 Runner](../../apps/desktop/src/main/modules/agent/run/runner.ts)、[Web 重建](../../apps/web-host/src/modules/agent/run/reconstruct.ts) | 桌面约 1,838 行，绑定宿主、IM、反思、提醒。Web 通过重建入口注入运行能力 | 业务策略、数据库依赖和平台适配混在装配过程 |
| [桌面 IPC](../../apps/desktop/src/main/modules/agent/ipc.ts)、[Web 流](../../packages/agent-host/src/postgres/stream.ts) | 桌面已支持 `eventsOnly`。明确转发未中断 done 且 completed 才跳过尾部历史查询 | 旧客户端、缺少用户消息回执、等待交互、中断及断线恢复仍需补齐 |
| [主进程](../../apps/desktop/src/main/index.ts)、[useChatSession](../../apps/ui/src/shared/components/common/chat/sessions/useChatSession.ts)、[chatReplySound](../../apps/ui/src/shared/utils/chatReplySound.ts) | 桌面按焦点选窗，`nativeReplyEvents` 避免流式声音重复，UI 按焦点和偏好展示，实例内缓存 256 个 Run ID | 通知与订阅、组件挂载、窗口刷新耦合。Web、多窗口与其他会话缺少统一解释入口 |
| [SQLite 打开](../../packages/core/src/data/sqlite.ts)、[驱动配置](../../packages/database/src/sqlite/driver.ts) | 可选 EXCLUSIVE，数据库由打开连接的 Runtime 管理 | 同步提交与维护可能阻塞所属 Worker，另开连接不一定可行 |

### 2.2 重构前一次回复如何结束

```text
最终可见增量 → 模型结束本轮 → 检查工具、重试、交互和后台等待
  → finishForRun → prepareFinalHistory → 构造最终 checkpoint / final / history
  → store.commit → 事务返回 → observeEvent → onReplyCommitted → publish
  → context.afterFinal → 宿主投递与反思等后处理 → 释放临时上下文

Desktop 成功提醒 → agent.chat.reply → 主进程选窗 → agentRunChanged
  → subscribeRunChanges → playIncomingMessageSfx → 组件内去重与焦点判断
Web 实时流 → 已提交事件投影 → 聊天订阅与展示策略
```

现有工作区已把提醒请求提前到事务成功后，正常路径不再等 IM 网络返回。仍要区分最后一条文本、最后一轮模型结束、事务成功、流消费者收到 done 和后台任务完成。前端可见增量停顿、工具中间回复、SSE 连接关闭都不足以判定执行成功。

### 2.3 数据与依赖债务

- `packages/core/src/subagent/` 已迁出，`packages/subagent-store/src/` 持有委派、投递、等待与保留逻辑。Core 的 `sessions/` 仍有直接依赖，`host/` 与 `runtime/` 仍转出 Agent 实现。WebHost 也持有运行 SQL，不能只移动 SQLite。
- 原盘点中六个存储实现涉及 19 个首参为 `tx` 的函数、7 处自持事务、9 处 `!sessionBackend` 防护。异进程不能传递事务对象。保留其原子性和缺少后端时的拒绝语义，允许等价重构改变数量。
- 重点交叉访问为 `agent_sessions`、`agent_messages`、`agent_run_checkpoints`、`agent_run_dispatch`、`interaction_prompts`、`chat_attachments`、`agent_run_controls`，以及 `user_bots`、`desktop_im_sessions`、`gugu_im_inbound_receipts`。表名前缀不足以决定所有权。
- 现有 Core Worker 调用多个业务域。移动装配时须用公共端口保留业务规则，避免通过深路径反向导入 Core 源码。`@gugu/core/agent`、`@gugu/core/host/*` 的消费方包括应用、测试、开发监听和打包入口。

### 2.4 已测性能和未证实项

[终态优化开发记录](../devlog/2027-01-01-长会话终态提交与结束通知.md)记录了真实长会话四次最后 llm 结束到 Run 结束的耗时，依次为 1,625、1,377、1,208、1,702 ms。下表是另一套隔离实验，使用同一份 2,007 条历史快照、固定短回复 SSE、真实桌面运行时和 LoopScope。两组运行顺序相反，基线相关模块来自 `e5972d208`。

| 历史实验 | 优化前 | 优化后 | 解读 |
| --- | ---: | ---: | --- |
| 同进程采集，6 轮中位数 | 102 ms | 107 ms | 未观察到整体改善 |
| 独立采集，8 轮中位数 | 534.5 ms | 59 ms | 有其他 I/O 干扰，不能外推稳定提速比例 |
| 独立采集首轮续接清理 | 1,000 ms | 2 ms | 已从枚举检查点改为按旧续接反查 |
| 优化后两次慢提交 | — | 2,122 / 1,918 ms | WAL 约 4 MB 时复现，提交阶段占主导 |
| Run 结束至桌面通知请求 | — | 0–1 ms | 不含物理播放与窗口调度 |

基线一次 COMMIT 达 36,356 ms。只在隔离副本关闭自动检查点的四轮提交为 11、35、12、79 ms。现有证据支持继续验证检查点影响，不能排除并发写盘。以上没有测出 WebHost 长会话分位数、真实 IM 延迟或声卡输出时刻。历史结果不充当本次验收。

## 3. 目标架构

借鉴 Codex 的三个分工。核心任务构造 [TurnComplete](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/core/src/tasks/mod.rs#L923-L944)，[App Server](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/app-server/src/bespoke_event_handling.rs#L191) 转换协议事件，[TUI](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/tui/src/chatwidget/notifications.rs) 管理通知许可与优先级。咕咕继续使用 Session、Run、双端事务和事件重放，保留 IM、长期记忆及多 Agent 协作。

### 3.1 主流程与信任边界

```mermaid
flowchart TD
  U["用户输入 / IM 入站 / 计划任务"] --> H
  subgraph Host["宿主进程 · Desktop 主进程或 WebHost"]
    H["认证、来源核验、请求准入"] --> B["agent-host · 绑定可信 owner 与能力"]
  end
  subgraph Worker["执行环境 · 本地 Worker 或服务端执行器"]
    B --> Q["同会话互斥 / 不同会话有界并发"]
    Q --> A["agent · Harness 生命周期"]
    A --> P["模型与工具执行"]
    P --> A
    A --> F["唯一 Finalizer 与提交计划"]
    F --> S["agent-store · 方言事务"]
    S --> C["Core 业务端口 · 同事务更新会话与消息"]
    S --> DB[("SQLite 或 PostgreSQL")]
    S -->|提交成功| R["已提交回执"]
  end
  R --> E["agent-host · 投影与唤醒"]
  E --> T["SSE / IPC · 状态与消息"]
  E --> N["共享提醒资格 → 平台选窗 → UI 展示"]
  E --> J["可靠投递 / 后台维护消费者"]
  J --> O["IM、Agent Inbox、反思和索引"]
  D["数据库所有者 · 独立维护调度"] --> DB
```

箭头表示调用或数据流。Store 调用 Core 业务能力通过 Host 注入的端口完成，无包级反向依赖。客户端的会话 ID、Run ID 和来源声明仅用于定位，宿主必须从可信身份恢复 owner、会话归属、渠道权限与工具授权。恢复、重试和异步任务执行时重新核验，禁止旧权限快照扩大授权。

### 3.2 编译依赖和所有权

| 所有者 | 职责 | 依赖限制 |
| --- | --- | --- |
| `@gugu/agent` | 纯契约、执行、提交计划、结果和提醒资格 | 不导入数据库、Store、Core、Host、DOM 或 Electron |
| `@gugu/database` | 表类型、迁移、数据库驱动原语 | 不依赖上层业务包 |
| `@gugu/agent-store` | 状态 SQL、方言事务、加密、租约、Outbox、恢复 | 可用 Agent 契约、Database、方言驱动和必要的基础库，禁止 Core、Host、apps |
| `@gugu/core` | 会话业务、IM、文件、项目、记忆等领域实现及工具适配 | 仅引用 Agent 契约、业务基础包与 Database，最终不依赖 Store、Host |
| `@gugu/agent-host` | 端口绑定、Worker 命令、消费者注册与调度 | 依赖上述共享包的公开入口，不引用 apps，不持有业务 SQL |
| Desktop / WebHost | 进程、认证、连接、平台投递和传输 | 不跨宿主导入，不各自重写状态机 |
| 共享 UI | 消费状态、展示策略、动画、可见性及偏好 | 只用浏览器安全契约和平台桥，不将 Node 运行时引入前端 |

### 3.3 表和事务归属

| 表或数据 | 唯一写入规则 | 其他调用方 |
| --- | --- | --- |
| `agent_run_*`、运行控制、检查点、事件、私有续接 | Store 按 owner、session、run 和版本校验 | Host 通过运行端口查询，UI 只读脱敏投影 |
| `agent_subagent_*`、`agent_inbox_*`、`agent_peer_waits` | Store 的 subagent 模块维护投递、等待和唤醒 | Core 通过注入的协作端口调用 |
| `interaction_prompts`、`interaction_actions`、`agent_interaction_*` | Store 维护激活、确认、过期和单次消费 | Core 会话历史获取只读投影，凭据不进入通知 |
| `agent_sessions`、`agent_messages`、消息批次 | Core 会话域拥有消息序号、锚点、历史与会话活动字段。Store 通过同事务会话写入端口提交 | 按会话归属和预期 active run 条件更新。禁止无条件清空后续 Run 状态 |
| `chat_attachments`、文件、工作区 | Core 附件和工作区域验证可访问性及绑定 | Store 引用受权标识，不复制文件系统授权 |
| IM 账号、会话、入站回执 | Core IM 域拥有渠道凭据、主人身份和回执 | Host 注入目标解析和投递命令 |
| 项目、日历、笔记、知识库、记忆、RAG、MCP、技能、偏好 | 继续归 Core 相应领域 | Harness 仅通过已有能力端口访问 |

同库场景由 Store 开启一次事务，Host 将同一连接的事务范围绑定给业务端口。禁止端口另开事务、在事务内调用网络或把数据库对象带进 Harness。按签名把每个入口分为同进程事务参与者、自持事务命令、跨进程粗粒度命令。未来远程执行只传带授权、版本与幂等键的命令和回执。无法保持原子性的写入先留在同一数据库所有者内。

### 3.4 实施后的存储与事务清单

下表按可写状态分组，同行的表共用一个事务边界或由同组端口协调。**双端**表示 SQLite 与 PostgreSQL 均实现相应职责。模块相对 [Store](../../packages/agent-store/src/) 列出，业务路径单独注明。SQLite 的本地 owner 取自已打开的资料库，PostgreSQL 的 owner 取自认证上下文或已认领任务。任何来自模型、请求体或重放的会话号都要重新匹配。私有数据只在同一身份下解密。

| 表或持久状态 | 方言与调用链 | 事务边界和核验 |
| --- | --- | --- |
| `agent_run_admissions`、`desktop_agent_run_models` | SQLite，桌面派发 → [createSqliteSessionDispatch](../../packages/agent-store/src/run/sqlite/session-dispatch.ts)、[createSqliteAgentAdmission](../../packages/agent-store/src/run/sqlite/admission.ts)、registerSqliteAgentRun | 准入绑定 owner、session、run 与已选模型。后台唤醒重验父轮，不能抢占当前会话 |
| `agent_run_startups`、`agent_chat_receipts` | PostgreSQL，[registerAgentRunStartupLocked](../../packages/agent-store/src/run/postgres/start.ts)、[postgresAgentChatReceipts](../../packages/agent-store/src/run/postgres/receipt.ts) | 调用者持有连接及会话锁。按 owner 与请求身份复用启动回执，不能用同一请求重复派发 |
| `agent_run_dispatch`、`agent_run_controls` | PostgreSQL 的 [createPostgresAgentDispatch](../../packages/agent-store/src/run/postgres/dispatch.ts)、[取消与唤醒](../../packages/agent-store/src/run/postgres/control.ts)，SQLite 的 [createSqliteAgentRunCoordination](../../packages/agent-store/src/run/sqlite/coordination.ts) | 认领和控制命令分事务。按所属会话、轮次及当前序号比较更新。事务内调用 Locked 版本，不嵌套连接 |
| `agent_run_leases` | 双端，执行 Worker → [SQLite 租约](../../packages/agent-store/src/run/sqlite/store.ts)、[PostgreSQL 租约](../../packages/agent-store/src/run/postgres/lease.ts) | 获取、续租与释放按持有者核验。提交时仍检查有效租约，旧 Worker 不能覆盖接管者 |
| `agent_run_checkpoints`、`agent_run_events`、`agent_run_rounds`、`agent_run_interaction_receipts` | 双端，[createSqliteAgentRunStore](../../packages/agent-store/src/run/sqlite/store.ts)、[createPostgresAgentRunStore](../../packages/agent-store/src/run/postgres/store.ts) | 以 owner、session、run、预期版本和事件序号为约束。检查点、事件、历史和必要意图共用提交。按序号回放，不重新提交 |
| `desktop_agent_checkpoint_context`、`desktop_agent_continuations`、`agent_run_checkpoint_context` | SQLite [createDesktopContinuationStore](../../packages/agent-store/src/run/sqlite/continuation.ts)，PostgreSQL [checkpoint](../../packages/agent-store/src/run/postgres/checkpoint.ts) | 同事务保存私有内容。身份、配置、引用或有效期变化时重新核验。清理限定同一 owner 和会话，保留当前轮与仍需恢复的历史 |
| `agent_sessions`、`agent_messages` 与批次、用量、活动及推理记录 | 双端，Host 注入 [SQLite 历史](../../packages/core/src/sessions/sqlite-history.ts) 或 [PostgreSQL 历史](../../packages/core/src/sessions/postgres-history.ts)，Store 封装 run 下两端的 usage | 业务历史使用调用方事务，核对所属用户、锚点、消息序号和当前 Run。活动或用量不能替代成功回执。批次及可见性由业务端口决定 |
| `interaction_prompts`、`interaction_actions`、`agent_interaction_bindings` | 双端，[激活、消费、投影和凭据](../../packages/agent-store/src/interaction/)，PostgreSQL 另有 [Locked 方法](../../packages/agent-store/src/interaction/postgres/) | 先验证 owner、请求、来源和动作。过期或已消费不再执行。投影不含凭据，密钥更新与动作状态同事务 |
| `agent_interaction_intents`、`agent_interaction_resumes`、`desktop_agent_credential_intents`、`mcp_secret_inputs` | Web [createPostgresTrustedIntentStore](../../packages/agent-store/src/interaction/postgres/intents.ts)、[claimInteractionResumeLocked](../../packages/agent-store/src/interaction/postgres/resume.ts)，桌面 [credential](../../packages/agent-store/src/interaction/credential.ts) | 使用受信身份、绑定和凭据配置版本。恢复任务与派发在同一连接内协调，秘密只对相应消费入口可见 |
| `agent_subagent_bindings`、`agent_subagent_executions`、`agent_subagent_deliveries`、`agent_subagent_waits` | 双端，[createSubagentDeliveryStore](../../packages/agent-store/src/subagent/delivery-store.ts)、[registration](../../packages/agent-store/src/subagent/registration.ts) | 按父 owner、父会话、子标识、轮次和投递身份核对。续聊可复用目标，每轮保留独立回执。等待与取消不得串轮 |
| `agent_subagent_background_waits`、`agent_peer_waits`、`agent_shell_background_waits` | 双端，[后台等待](../../packages/agent-store/src/subagent/background-wait.ts)、[对端等待](../../packages/agent-store/src/subagent/peer-wait.ts)，Shell 由终端业务端口衔接 | 在事务中登记、认领或标记已唤醒。重验父目标和等待条件，远端调用在事务外 |
| `agent_inbox_calls`、`agent_inbox_messages`、`agent_inbox_deliveries`、`agent_inbox_waits` | 双端，[createAgentInbox](../../packages/agent-store/src/subagent/inbox.ts)、[回报与回执](../../packages/agent-store/src/sessions/reports.ts)、[原生投递](../../packages/agent-store/src/sessions/native-inbox.ts) | 验证发送与接收身份、授权来源、调用标识和投递编号。收到回报不等同于父会话完成。事务内保留投递与查重记录 |
| `agent_session_notifications`、`desktop_agent_reflection_jobs`、`web_reflection_intervals` | SQLite [stageSessionEffect 与队列](../../packages/agent-store/src/effects/sqlite.ts)，Web [反思区间](../../apps/web-host/src/modules/agent/memory/reflection/intervals.ts) | 历史事务完成资格判断并登记任务。独立消费者认领后重验归属。发送进入未知状态时不自动重发。客户端播放不写本表 |
| IM 绑定、入站回执、附件、模型偏好、知识和索引 | 双端，Host 注入 [会话装配](../../packages/agent-host/src/sessions/) 和具体域端口，Core 负责 [Session](../../packages/core/src/sessions/) 及各自业务数据 | 仅在归属已验证时读取。会话清理通过 [resetRunState 与 pruneSettledPrompts](../../packages/agent-store/src/sessions/lifecycle.ts) 参与原事务。网络发送、索引消费和反思计算在提交后执行 |

**准入和恢复之外的直接读取**包括审批描述、会话活动、工具事件详情、附件来源与知识检索授权。这些读取保留在使用它的业务域，不能据此取得写入权。守护测试见 [Worker 边界](../../packages/agent-host/tests/worker.test.ts) 与 [Core 运行测试](../../packages/core/tests/agent/run/)。数据库迁移由原数据库包管理，本次没有新增或重排迁移。

## 4. 目标目录与迁移映射

以下为交付后的逻辑目录。花括号表示同级文件。仅展示本次相关部分，命名可按已有规范收敛。每个模块需有真实职责，不创建空目录或只有转发的兼容包。

```text
packages/
├── agent/src/
│   ├── harness/
│   │   ├── index.ts                         公共装配入口
│   │   ├── create-harness.ts
│   │   ├── contracts.ts
│   │   ├── execution/
│   │   │   ├── {coordinator,model-loop,provider-round}.ts
│   │   │   ├── {tool-execution,tool-plan,tool-projection}.ts
│   │   │   └── {reply-decision,interruption}.ts
│   │   ├── lifecycle/
│   │   │   ├── {state-machine,transition,completion,finalization}.ts
│   │   │   └── {cancellation,recovery,lease,shutdown}.ts
│   │   ├── events/
│   │   │   ├── {contracts,publisher,projection,stream}.ts
│   │   │   └── {replay,delta,display-timeline}.ts
│   │   ├── persistence/
│   │   │   ├── {contracts,commit,commit-plan,checkpoint,codec}.ts
│   │   │   └── {history-projection,history-compaction,continuation}.ts
│   │   ├── effects/{contracts,planner}.ts
│   │   ├── notifications/{contracts,policy,priority}.ts
│   │   ├── scheduling/{session-lock,dispatch-supervisor}.ts
│   │   └── observation/{metrics,lifecycle,provider-diagnostics,finalization}.ts
│   ├── {context,providers,tools,interactions,sessions,subagent,memory}/
│   ├── {protocol,worker,ports}/
│   └── index.ts
├── agent-store/src/
│   ├── run/
│   │   ├── {ports,receipt,retention}.ts
│   │   ├── sqlite/{store,admission,history,events,coordination,recovery,continuation,secret}.ts
│   │   └── postgres/{store,admission,history,events,lease,recovery,continuation,checkpoint}.ts
│   ├── interaction/{confirmation,consume,activate,credential,projection,secret-cancel}.ts
│   ├── context/{source,overview}.ts
│   └── subagent/                             原存储包，保留端口护栏
├── agent-host/src/
│   ├── runtime/{create-runtime,bindings,reconstruct,session-runtime}.ts
│   ├── worker/{entry,commands,external-read,dispatch-worker,checkpoint-worker}.ts
│   ├── tools/{owner,index,chat-tools}.ts
│   ├── events/{router,projection-adapter}.ts
│   ├── effects/{dispatch,delivery,reflection,maintenance,recovery}.ts
│   ├── observation/{loopscope,loopscope-worker}.ts
│   └── index.ts
├── core/src/
│   ├── data/sqlite/{runtime,maintenance,checkpoint-scheduler,metrics}.ts
│   ├── sessions/                             注入查询与同事务写入端口
│   ├── {im,files,attachments,workspaces,memory,rag,knowledge,skills,mcp}/
│   ├── runtime/                              非 Agent 本地宿主能力
│   └── host/                                 仅业务公开入口
└── database/src/                             现有表类型、驱动与迁移
apps/
├── desktop/src/main/modules/agent/
│   ├── {index,ipc}.ts
│   ├── runtime/{create-runtime,host-ports,provider-ports,context-ports,tool-ports}.ts
│   ├── events/{ipc-stream,window-router}.ts
│   ├── notifications/{adapter,window-target}.ts
│   └── delivery/{im-adapter,inbox-adapter}.ts
├── web-host/src/modules/agent/
│   ├── runtime/{create-runtime,host-ports,worker}.ts
│   ├── events/{sse-stream,subscription}.ts
│   ├── notifications/adapter.ts
│   ├── delivery/{im-adapter,inbox-adapter}.ts
│   └── routes/
└── ui/src/shared/
    ├── agent-runtime/
    │   ├── events/{consume-run-event,stream-state,replay}.ts
    │   └── notifications/{coordinator,presentation-policy,deduplication,sound,system-notice}.ts
    └── components/common/chat/{sessions,messages,window}/
```

### 4.1 按职责迁移现有文件

| 当前来源 | 归宿与拆解方式 |
| --- | --- |
| `agent/src/{runtime,runner,core}.ts`、`runner/loop.ts` | 保留必要的 Provider 辅助能力，装配进入 `create-harness`，主循环只协调回合。状态迁移、持久化、收尾和通知分别移出 |
| `runner/{tool-*,display-timeline,provider-recovery,provider-diagnostics,observation}.ts` | 工具进 execution，时间线进 events，恢复进 lifecycle，诊断与计时进 observation |
| `run/{lifecycle,streaming,finalization,cancellation,reconstruct,shutdown}.ts` | 回复策略与状态迁移分离。拆开 Provider 生命周期、并行工具执行、发布、重放。重建的纯逻辑进 lifecycle，宿主绑定进 Host |
| `run/{codec,event-*,history-*,tool-ports,dispatch-supervisor,dispatch-worker,checkpoint-worker}.ts` | 编码和投影进 persistence/events，工具契约进 ports，调度策略进 scheduling，实际线程入口进 Host。保留既有任务顺序与取消语义 |
| `packages/subagent-store/src/*` | 整体进入 `agent-store/src/subagent/`，包括 activity、background-wait、delegated-bindings、delivery-store、inbox、peer-wait、ports、retention、session-binding、tools、transfer、wake-anchor。若含装配则拆到 Host |
| `core/src/runtime/run-sqlite-*`、`run-chat-receipt.ts`、`desktop-continuation.ts` | SQL、加密与状态读写进 Store，`run-sqlite-runtime` 中的组装进 Host。通过端口注入引用、会话列表、队列、回报、跟踪、附件、工作区变更和 RAG |
| `interaction-sqlite-*`、`interaction-secret-cancel.ts`、`context-sqlite-{source,overview}.ts` | Agent 状态与查询适配进入 Store。业务表访问转用业务端口，认证和解密边界保留 |
| `core/src/runtime/{worker,commands,external-read,chat-tools,agent-tools-owner,agent-tools-index,agent-index,scenes-index}.ts` | 协议、工具装配进 Host。业务命令留 Core，清点所有调用方后摘除旧桶 |
| `desktop-agent-{events,port,usage}.ts`、`desktop-{greeting,manual-compaction,loopscope,loopscope-worker}.ts` | Host 承接装配、观测桥与命令入口，纯压缩逻辑归 Harness，通用平台能力留原宿主 |
| WebHost `run/{store,checkpoint,continuation,lease,events,recovery,retention,usage}.ts`、`chat/write.ts` | 状态 SQL 进 PostgreSQL 适配，消息写入进会话域，业务计费与授权留对应领域。`start/dispatch/cancel/lifecycle/reconstruct/runtime` 分离共享调用与服务专属部分 |
| Desktop `run/{runner,session-runs,subagent-runtime}.ts`、`ipc.ts`、主进程入口 | 拆解长文件，平台资源、选窗和可信 IPC 留桌面，共享运行组装进 Host |
| `useChatSession`、`useChatWindow`、`chatReplySound`、桌面聊天桥 | 展示归组件，订阅归事件层，提醒策略归协调器。迁完删除组件私有重复判断 |

## 5. 生命周期与副作用

### 5.1 状态与事实

一次 Session 可包含多次 Run。一次 Run 可有多个 Provider 回合和多个工具调用。继续使用当前持久化状态枚举，以下时点只用于协议解释与计时，不新增五套状态字段。

| 时点 | 定义 | 消费者 |
| --- | --- | --- |
| `output.finished` | 回合结束后回看最后一个可见文本增量。可能还有工具、用量帧、重试或交互 | 流式渲染与观测 |
| `run.finalization_started` | 共享状态机已决定不再推进当前 Run | Finalizer |
| `run.committed` | 数据库确认权威事务成功。以存储回执为准 | 已提交事件投影、通知资格、任务唤醒 |
| `run.published` | 宿主已发布可供消费者读取的终态。未保证客户端已经收到 | IPC、SSE、会话列表与追踪 |
| `effects.settled` | 按任务分别记录完成、可重试、待核对或永久失败 | 后台队列、运维与诊断 |

**建议契约**。复用已有 `RunIdentity`、`RunEvent`、`RunCheckpoint` 和事件序号。下列结构是受限投影，禁止再持久化一份独立的终态真相。来源由可信准入记录或重建绑定提供。

```ts
type RunCompletion = Readonly<{
  identity: RunIdentity
  status: 'completed' | 'failed' | 'cancelled' | 'unknown'
  reply: 'visible' | 'silent' | 'none'
  origin: 'chat' | 'im' | 'scheduler' | 'subagent' | 'agent_inbox'
  backgroundWait: boolean
  providerRounds: number
  durationMs: number
  errorCode?: string
}>

type CommitReceipt = Readonly<{
  completion: RunCompletion
  eventId: string
  version: number
  committedAt: number
}>

type DeliveryContext = {
  mode: 'live' | 'replay' | 'snapshot'
  platform: string
}
```

执行来源、接收通道和平台是不同维度。桌面发起的 IM 绑定会话仍按可信发起入口和收件路由处理。外部 Agent 使用独立适配器映射原生完成事实，不创建虚假的内置 Run。没有可信完成信号时仅同步状态。

### 5.2 单次提交协议

1. **判定**。`resolveCompletion` 只读取可信状态和必要的回复事实。模型仍在请求工具、等待交互、待重试时继续运行或挂起。成功、静默、取消、失败、结果未知分别保留现有文本和工具历史规则。后台等待即使当前 Run 已完成，也不代表整项委派已有最终答复。
2. **准备**。`prepareCommitPlan` 生成终态 patch、用量、历史增量、续接保留规则、事件和必要的可靠任务意图。沿用锚点序号、模型身份、访问范围和压缩引用。纯计算放在写事务前，计划限本次版本使用。禁止将完整上下文复制给后台消费者。
3. **提交**。Store 在一个事务中复核 owner、租约、预期版本、当前活动 Run 与消息锚点。按既有顺序持久化 checkpoint、事件、交互回执、续接、历史、必要任务和工作区变更，条件释放该 Run 的会话占用。保持失败回滚、用量只记一次和历史单调序号。两端共享计划与行为测试，允许 SQL、锁和游标实现不同。
4. **发布**。只接受成功返回的回执。实时通知和 SSE/IPC 投影分别消费同一结果，互不等待网络 ACK。提醒失败不阻断发布。断线后按事件游标补齐，快照和重放不补播成功音。进程在提交后退出也能通过持久化记录恢复业务结果。
5. **释放**。在 finally 中释放当前轮专有资源和临时上下文，保留后台任务所需的最小受权引用。释放失败不能重发工具或重复提交。旧 Run 迟到的完成事件可更新其历史，不能清掉新 Run 的运行态。

```mermaid
flowchart TD
  F["事务异常、断线或进程重启"] --> Q["从可信身份恢复 owner / session / run"]
  Q --> R["查询检查点、版本、事件游标与任务回执"]
  R -->|已提交| A["重放缺失状态，禁止重播提醒"]
  A --> B["只认领未结算的可靠任务"]
  R -->|确认未提交| C["核验租约和恢复边界"]
  C --> D["从安全检查点恢复或按原规则结束"]
  R -->|仍不确定| E["保持未知，等待核对"]
  B -->|远端已收，回执丢失| E
  B -->|可证实未投递| G["按幂等键有限重试"]
```

### 5.3 拆解 afterFinal

| 类别 | 例子 | 执行保证与背压 |
| --- | --- | --- |
| 必须原子提交 | 终态、消息、必要续接、用量、Outbox、可靠投递意图 | 数据缺失则拒绝提交。事务内不做模型请求、音频、网络、索引重建 |
| 即时提醒 | 成功音、可选系统通知、刷新信号 | 实时尽力送达，短期去重。失败只计数，重启不追播，状态可从事件恢复 |
| 可靠业务 | IM 出站、Inbox、子 Agent 回报、必须保存的压缩结果 | 复用现有持久化队列或 Outbox，事务后仅唤醒消费者。按目标有序，认领带租约，退避、有界重试、失败可核对 |
| 可延后维护 | 反思、RAG、标题、过期清理、可重建缓存 | 按账号、资源与版本合并可替代任务，限制并发、队列和占用。前台优先，积压超过预算时记录告警，不能吞掉不可合并工作 |

业务幂等键至少覆盖 owner、session、run、任务类型、目标与同类事件序号。远端支持幂等键时复用原键；无幂等能力且发送结果不明时保留待核对状态。明确区分已排队、已送达和已失败。禁止用无持久化的异步调用替换可靠投递。唤醒丢失时由启动扫描和正常调度重新认领，后台任务不得仅依赖已释放的内存引用。

## 6. 通知判断与路由

### 6.1 三个入口

| 入口 | 允许输入 | 输出和职责 |
| --- | --- | --- |
| `resolveCompletion` | 执行状态、回复、来源、后台等待 | 输出已决事实。不得访问 DOM、焦点或音响 |
| `decideRunNotification` | 完成事实、可信路由、实时或重放标记 | 输出 `kind`、`priority`、有限枚举 `reason`。普通成功优先级低于待确认。静默、无明确资格、重放直接拒绝 |
| `decideNotificationPresentation` | 通知候选、账号代次、可见会话、窗口焦点、用户偏好和渠道能力 | 返回声响、系统通知、徽标的独立决策。协调器去重，平台适配器执行 |

`none / reply / attention / failure / task_completed` 为候选分类。等待用户确认由现有交互事件触发。此次不默认开启新错误音、后台任务提示或外部 Agent 提示。提示内容只用本地化安全模板。

### 6.2 行为矩阵

| 情况 | 是否可发成功音 | 展示与状态要求 |
| --- | --- | --- |
| 正在查看当前回复且窗口和对应输入区聚焦 | 按现有焦点抑制规则静音 | 正常完成动画与状态更新，独立面板保留原有规则 |
| 当前窗口的其他会话 | 允许，服从偏好 | 只更新目标会话，不抢焦点 |
| 应用后台 | 允许，服从偏好 | 系统提醒另按授权与偏好判断 |
| 工具中间回复、等待确认 | 否 | 工具继续呈现，确认走独立交互提醒 |
| 静默、空回复、后台等待、用户取消 | 否 | 按真实状态结束或等待 |
| 失败、启动失败、未知结果 | 否 | 走既有错误反馈，不显示已送达 |
| 子 Agent 完成、定时或 Inbox 入站 | 不直接播父会话成功音 | 由各自回执更新。父会话另有可见最终回复时独立判断 |
| IM 被动入库、主人私聊、群聊 | 被动入库不播；主动按可信目标判断 | 不因入库或 IM 投递 ACK 再播一次，不更改群成员权限 |
| 重连、快照、恢复历史、多个订阅者 | 否 | 重放只恢复 UI。恢复执行后新提交的实时结果按新事件判断 |
| 外部 Agent 原生会话 | 已有资格才允许 | Codex、Antigravity、WorkBuddy、DeepSeek Harness、MiniMax Code 各自核对原生终态与重放语义 |

### 6.3 消费者和去重

- 主体键采用结构化元组 `(ownerScope, platform, sessionId, runId, kind)`。同轮多个交互另加交互 ID。禁止把消息文本、附件名或显示标题当键。平台缺少稳定 runId 时优先用可信事件标识，无法区分历史时只同步状态。
- Desktop 主进程从主窗和分离面板中选唯一接收方。窗口销毁前后重复到达时由同一协调器裁决。区分状态广播与单窗口通知，不让所有订阅者播放。Web 同账号多个标签采用已有协调能力或单一选主，跨标签只交换必要标识，禁止跨账号消费。
- 去重从组件提升到应用级。首版沿用每账号 256 条容量，按插入顺序淘汰。账号切换清空并拒绝旧代次回调。近期缓存只处理短时竞态，过期、重启和乱序由游标及重放标记防重。偏好与焦点在展示前读取。
- 组件仍负责画面和动画。流式光效、逐字进入、工具摘要收纳、滚动锚点、链接胶囊和附件预览不得作为终态条件。缺少回执只补读必要数据。

## 7. 性能设计与验收目标

### 7.1 SQLite 维护

SQLite 默认自动检查点阈值约为 1,000 页，跨越阈值的提交可能承担额外 I/O。参考 [WAL 工作原理](https://www.sqlite.org/wal.html) 与 [检查点模式](https://www.sqlite.org/pragma.html#pragma_wal_checkpoint)。启动时读取实际 journal mode、页大小、自动阈值与独占配置。WAL 文件可复用，文件字节数不能直接代表未刷页数。

| 实验参数 | 起始值 | 验证方法 |
| --- | ---: | --- |
| 空闲窗口 | 500 ms | 以最后一次前台工作和待执行请求为准，避免逐次写入创建定时器 |
| 提前维护阈值 | 512 页 | 在原自动阈值之前择机执行，先验证收益 |
| 高压力 / 强制调度 | 2,048 / 4,096 页 | 只在隔离的阈值对照组评估。保留原 1,000 页自动阈值时不得假设可常规达到，强制调度也不保证可截断 |
| 检查点模式 / 并发 | PASSIVE / 每个数据库 1 个 | 记录忙状态、日志页、已刷页、耗时、前台 RPC 排队和恢复时间 |

数据库所有者合并写入提示，在事务外检查当前负载。空闲后再次确认无前台请求再执行。无法低成本获得页数时使用写入估计触发并记录误差，避免每次提交调用会实际刷盘的 PRAGMA。长读者、busy、无进展或持续写入时退避，记录饥饿和容量告警，保留自动保护。关闭时停止排程、注销计时器，在既有关闭预算内释放连接。禁止常规运行中强制 TRUNCATE、降低同步级别或无限关闭自动检查点。

`PASSIVE` 在同步驱动下仍占用所属线程。必须同时测下一轮输入、其他会话与应用退出。若固定 I/O 对照仍能定位同步检查点阻塞，另评估单一 Database Owner Worker 持有连接和事务队列，测 RPC 成本、崩溃恢复及排队上限。不得绕过 EXCLUSIVE 再开竞争连接。PostgreSQL 单独观察连接池、行锁、事务返回和队列压力，不套用 SQLite 参数。

### 7.2 指标与计算方式

以下是**待验收目标**。分别报告每端、每种并发与历史长度，不以混合平均值代替。跨进程用同一 Trace 的关联事件标注时钟误差，进程内用单调时钟。缺失事件单独计数。

| 指标 | 起止与口径 | 目标 |
| --- | --- | --- |
| 终态等待 | 最后一轮 Provider 正常结束 → 权威事务成功返回 | P50 ≤ 80 ms，P95 ≤ 200 ms |
| 用户看到的尾部等待 | 最后可见正文增量 → UI 退出运行态，另列动画完成 | 报告 P50/P95/最大值及模型尾帧，不能靠隐藏状态提速 |
| 完成通知 | 提交成功 → 合资格的声音请求，另列收到、实际播放或被抑制 | P95 ≤ 30 ms，物理出声单独验证 |
| 续接清理 | SQLite 旧续接删除语句单独计时 | 正常场景 P95 ≤ 5 ms，不把整段续接时间当单条 SQL |
| 打字 | 生成期间输入事件 → 文字首次可见绘制 | P95 ≤ 50 ms，并记录 CPU 峰值、长任务及内存 |
| 正确性 | 正常完整事件后的多余历史查询、重复提醒、可靠任务丢失、IM 网络阻塞提交 | 各 0 次。异常补读单列 |
| 守护指标 | 首字、模型缓存命中、下一轮等待、后台积压、WAL、退出与重启 | 同条件无可复现退化，报告异常轮和成本 |

### 7.3 LoopScope 观测

保留 `Agent final commit` 的 `checkpoint_ms → projection_ms → transaction_setup_ms → outbox_ms → continuation_ms → history_ms → release_ms → commit_ms`。先复用已有事件时间戳，缺失才增加观测。按运行关联 `provider.last_text`、`provider.round_finished`、`run.finalization_started`、`run.commit_started`、`run.commit_finished`、`run.event_published`、`notification.requested`、`notification.presented`、`effects.enqueued`、`effects.completed` 和 `sqlite.checkpoint`。区分投递 ACK、通知请求、平台接受和实际出声。

观测仅包含阶段、耗时、计数、结果码与受限关联指纹。按[观测规范](../agent/11-LOOPSCOPE.md)脱敏，禁止记录消息、提示词、附件名、凭据、真实身份和路径。关闭观测时不复制上下文、不等待 Collector。基线与候选采集开关一致。

## 8. 执行清单

### 2027-01-02 实施结果

[开发记录与完整数据](../devlog/2027-01-02-Harness与Core收敛.md)列出双端测量方法、真实模型和固定回放、数据库实验、客户端验证及例外。第 2 节保留原始基线，第 3.4 节为实际表与端口归属。第 4 节是设计时的映射，实际入口以本表和[架构索引](../architecture/README.md)为准。已核对开发分支，独立工作树保留，不合并。

| 阶段 | 实施结果 | 核查入口或限制 |
| --- | --- | --- |
| H0 | 隔离两端对照，梳理表、权限、租约和终态来源 | 第 3.4、6.2 节和下方验收表 |
| H1 | 轮次推进、工具调用、可见结果、提交回执及投影分离 | [Harness](../../packages/agent/src/harness/) 下的 execution、lifecycle、persistence、events |
| H2 | 双端运行存储、互动凭据、上下文和子任务归 Store | [存储包](../../packages/agent-store/src/)，业务端口留在 [Core 会话域](../../packages/core/src/sessions/) |
| H3 | 宿主装配、Worker 及观测独立，调度契约共享 | [Host](../../packages/agent-host/src/)、[调度](../../packages/agent/src/harness/scheduling/)。Win 打包及完整 Web 镜像仍须独立验证 |
| H4 | 提交与消费解耦，沿用事务意图和原渠道队列，按租约认领并核对未知结果 | [副作用](../../packages/agent/src/harness/effects/) 与 [持久状态](../../packages/agent-store/src/effects/)，未向真实 IM 账号发送 |
| H5 | 统一终态通知策略、选窗和多标签去重，保留旧事件补读和流式展示 | [策略](../../packages/agent/src/harness/notifications/policy.ts)，五种外部来源走契约测试，Electron 核对播放请求 |
| H6 | 已评估额外刷页并按 H6.4 撤回，保留自动检查点 | 并发回放的超标项仅记录，不改变持久性或增加数据库 Worker |
| H7 | 移除 Core 旧 Agent 导出、双端重复实现与反向依赖 | [包边界与入口](../agent/00-INDEX.md)，同步构建、监听、打包和回归清单 |
| H8 | 已做双端回归、真实模型、固定回放及同库双向回退 | 第 9.2 节区分可重复结果、环境限制和未验证项，未满足全部归档条件 |

勾选表示本轮完成相应实现或实验。尚需平台实测、发布制品或跨日观测的整项保留未勾选。H6.2 已按 H6.4 的预设退出条件关闭，后续若有新的阻塞证据再评估。

### H0 · 锁定基线和数据边界

- [x] **H0.1** 记录版本、已有差异、包清单、构建入口和工作区所有权。核对实际源码、导出、Worker 产物、测试与文档链接，隔离无关修改。
- [x] **H0.2** 按第 3.3 节逐表列出读写函数、SQL 方言、owner 条件、事务范围、调用方和目标端口。逐个复核原存储包的事务首参、自持事务与跨表访问。将新增例外和裁定补在本节。
- [x] **H0.3** 枚举每个终态生产者和消费者，覆盖执行、取消、启动失败、恢复、人工确认、外部 Agent、IM、后台唤醒。为通知矩阵、事件顺序、事务回滚和重放编写行为测试。
- [x] **H0.4** 用第 9 节方法采集两端原始分布，标注冷轮、缓存、磁盘压力和缺失事件。记录当前跳过与失败项及原因。

**退出条件**：每条关键写路径有唯一责任方，基线可重跑，错误通知、跨账号投递和遗漏历史能让对应测试失败。

### H1 · 确立共享提交与事件契约

- [x] **H1.1** 在 Harness 定义结果、提交计划、持久化回执和投影契约。建立终态转换表，区分工具回合、等待交互、后台等待、终态和未知结果。
- [x] **H1.2** 从 `loop.ts` 提取状态推进、`resolveCompletion` 与 Finalizer。复用现有编码、历史投影和事件 ID，旧 Runtime 入口仅调用新实现。
- [x] **H1.3** 以现有两端 Store 为适配器验证同一提交计划。加入阶段观测、老事件缺字段解码及提交失败注入。新通知策略先比对决策，禁止并行发声。
- [x] **H1.4** 对照历史、用量、审批、游标、模型绑定和恢复结果。测试提交不明时禁止再次执行，提交后通知异常仍可读到最终消息。

**退出条件**：一条权威终态路径可同时驱动两端，旧客户端仍可恢复，数据库结构与前端可观察行为保持兼容。

### H2 · 一次迁出双端状态存储

- [x] **H2.1** 将 `subagent-store` 改名为 `agent-store`，保留所有子 Agent 存储、传输、授权和服务契约。同步 workspace、依赖、锁文件、exports、构建及开发监听，验证现有端口护栏。
- [x] **H2.2** 迁入 SQLite 准入、租约、协调、历史、Outbox、续接、恢复和保留策略。把工作区、附件、消息写入和索引调用改成注入端口，保持锚点与同事务约束。
- [x] **H2.3** 同步迁入 PostgreSQL 实现。分离 PoolClient 事务、唯一冲突映射、用量与授权，不让共享层持有 WebHost 配置。运行两方言同一契约测试。
- [x] **H2.4** 迁入交互确认、凭据消费、上下文源和概览。验证拒绝、过期、重复确认、撤权以及缺少后端时拒绝执行。逐一清理跨域直接 SQL。
- [x] **H2.5** 用注入端口改造 Core 的 `sessions/{reports,native-inbox,interaction-history,session-tools,activity}`；确认旧路径只做单向转出，禁止宿主间复制 Store。

**退出条件**：两端写入经新 Store 完成，事务冲突和故障注入下无部分提交。旧数据库可原样打开，历史会话、子 Agent 回执和模型续接可恢复。

### H3 · 统一宿主装配与 Worker

- [x] **H3.1** 建立 `agent-host`，接管 Worker 协议、命令分发、外部读取、工具所有者、场景装配和 LoopScope 桥。将业务目录调用逐一改到公开子路径。
- [x] **H3.2** 拆分桌面 Runner 和 Web 运行重建。切换桌面 `run/{runner,session-runs,subagent-runtime}` 与 Web `startup/agent.ts`、`run/{runtime,lifecycle,reconstruct}` 的实际构造入口。
- [x] **H3.3** 统一同会话互斥、跨会话有界调度及恢复策略，复用原有并发预算。区分线程入口与纯调度逻辑，确保长任务不阻塞取消、审批或输入反馈。
- [ ] **H3.4** 核对消息编解码、进程启动和关闭、意外退出、旧客户端协商、开发热更新、Web 镜像及桌面 sidecar。运行真实双端入口的冒烟测试。

**退出条件**：Desktop、WebHost 和 Worker 使用同一装配契约。无宿主反向依赖、无凭据进入事件、无过期进程仍认领新任务。

### H4 · 解耦后处理与可靠投递

- [x] **H4.1** 拆解 `context.afterFinal` 与宿主完成回调，逐项登记业务结果、触发资格、重试、取消、恢复和最小数据需求。区分必须保存的压缩状态与可重建维护。
- [x] **H4.2** 验证已有 Outbox、IM、Inbox 和反思队列能否承载必要意图。缺少同事务记录或幂等键时先解决存储契约，禁止以丢弃 Promise 代替可靠入队。
- [x] **H4.3** 按目标串行认领投递，按资源版本合并可替代维护。隔离消费者故障、限制并发、处理结果未知和重启扫描。记录积压年龄和退避。
- [x] **H4.4** 注入 IM 超时、反思失败、提交后进程退出、远端已收但 ACK 丢失。核实用户可继续对话，任务可核对，模型和工具不重跑。移除同步阻塞的旧回调。

**退出条件**：慢网络不进入终态关键路径，可靠意图可恢复，通知与业务投递互不改变对方结果。

### H5 · 统一通知与客户端状态

- [x] **H5.1** 落地第 6 节纯函数和拒绝原因。将 `onReplyCommitted`、`desktopReply` 中的业务判断切到唯一入口。旧信号仅作为版本兼容的传输适配。
- [x] **H5.2** Desktop 分离状态广播与选窗提醒。Web 对齐 SSE、快照、恢复标记和多标签去重。接入应用级协调器，注销账号与窗口监听器。
- [x] **H5.3** 核对五种外部 Agent 的原生结果、IM 入站、父子回报和后台唤醒。每个来源只注册一个有效提醒生产者，缺失可信标识时不猜测成功。
- [x] **H5.4** 保留 `eventsOnly`、回执缺失补读及旧客户端路径。验证页面重挂载、分离面板切换、生成动画、长列表、工具摘要、链接胶囊与滚动位置。
- [x] **H5.5** 通过矩阵后删除重复的声音入口、组件内业务判断和旧去重状态。记录提醒候选数、抑制原因及最终播放请求数。

**退出条件**：合资格的实时完成只请求一次，静默、取消、重放和其他账号不误响。关闭提醒不影响消息、状态或 IM。

### H6 · 治理存储峰值

- [x] **H6.1** 单独冻结本阶段前版本，标定实际 WAL 参数、页大小、自动检查点、RPC 排队、长读者与其他写入负载。用隔离副本交替对照，确认提交峰值的触发条件。
- [x] **H6.2** 已按 H6.4 撤回。隔离验证空闲维护方案后保留现有 SQLite 自动检查点。未在产品注册新调度器，第 7.1 节参数仅供实验。
- [x] **H6.3** 分别测试长读者、连续写入、跨阈值、低磁盘空间、取消、正常关闭与异常重启。验证完整性、下一轮延迟和 WAL 增长，避免把等待转移到下一次输入。
- [x] **H6.4** 对照 WebHost 池等待与事务延迟，确认共享提交计划没有引入额外往返。若 SQLite 方案无稳定收益，撤掉无效调度，记录是否需要独立数据库 Worker 及未达指标。

**退出条件**：有可复验的因果证据与保护策略。若尾延迟仍不达标，保留阻塞项，不以平均值或关闭自动检查点结项。

### H7 · 删除旧路径与收紧依赖

- [x] **H7.1** 按第 4 节逐项核对迁移映射。迁走剩余 `run/`、`runner/`、`runner.ts` 和 `core.ts` 中的执行逻辑。核实 `runtime.ts` 仍需的辅助调用。零消费者后删除旧入口。
- [x] **H7.2** 移除 Core 中 Agent 实现和 `host/{run,context,scenes,memory,tools}` 的 Agent 转出，保留真实业务导出。删除旧 `./agent` 子路径前核对 apps、测试、脚本、插件、构建和发布制品。
- [x] **H7.3** 审核 `sessions/{decisions,approval,interaction-history,activity,tool-event-details}` 与 memory、RAG、MCP、技能、知识库。按写入所有权处理，不因文件名含 agent 就搬走领域工具。清除 Core 对 Store、Host 的依赖。
- [x] **H7.4** 更新依赖边界测试、测试元数据、包图、导出声明、生产入口、监听与打包清单。排除旧 dist 和工作区软链接导致的假通过。

**退出条件**：干净安装与构建通过，旧包名、临时 re-export、重复 SQL、旧通知入口无运行时消费者。没有双写、双订阅或循环依赖。

### H8 · 一次统一验收

- [ ] **H8.1** 跑第 9 节自动化、双端真实入口、IM 与外部 Agent 验收，关联每项失败、跳过、复测结果和责任模块。
- [ ] **H8.2** 双端对照与 H6 实验已完成，跨日观测待验证。使用 H0 与最终产物复测全部性能指标，附 H6 独立对照。复核追踪脱敏、动画和长期运行资源占用。
- [x] **H8.3** 演练第 10 节回退和在途恢复。核对数据库、队列、历史、权限与重复通知。
- [ ] **H8.4** 文档与清单已更新，待联合验收后归档。更新架构、双语专题、开发规范、测试索引与 devlog。补上最终目录、实际偏差和证据链接，复核每个任务后按目录规范归档。

**退出条件**：必做任务全部有证据，无未解决的权限、数据、功能或性能阻塞。验收与生产发布分别记录。

## 9. 验证与交付

### 9.1 自动化入口

以下为当前仓库入口。随包搬迁更新路径和测试发现清单，保证同等行为覆盖。每阶段运行受影响的类型检查、行为套件和边界检查，H8 从干净构建统一重跑。先按依赖顺序构建实际存在的共享包。

| 层级 | 运行位置和入口 | 必须证明 |
| --- | --- | --- |
| 共享包 | 仓库根执行 `corepack pnpm check:shared-ts`、`corepack pnpm typecheck:scripts`、`corepack pnpm test:boundaries`、`corepack pnpm test:metadata`。对 Agent、Store、Core、Host 逐包 build 和类型检查 | 公开入口指向构建产物，声明由实现生成，Agent 无数据库依赖，Core 不反向引用 Store 或 Host |
| 执行与存储 | `packages/agent` 执行 `node --test tests/*.test.ts`。`packages/core` 执行 `node scripts/run-tests.ts unit`，另跑 `tests/agent/{run,chat,context}` 与 `tsconfig.tests.json` | 终态、版本冲突、恢复、工具未知结果、取消、租约、跨账号、压缩和前缀复用 |
| 迁出保护 | Core 的 `tests/agent/subagent/{delivery-store,searcher}.test.ts`、`run/{sqlite-run-store,sqlite-session-ownership}`、`sessions/session-tools`、`context/fragment-plan`，以及 `tests/im/{desktop-inbox,run-delivery}`、`tests/runtime/{background-shell,desktop-data-export}` | 委派与跨会话回执、缺失授权、附件范围、后台任务与数据导出保持原语义 |
| Desktop | `apps/desktop` 的 `tsconfig.json`、`tests/agent-runtime.test.ts`、`tests/agent-session-stream.test.ts`，补选窗与生命周期回归 | 真实 SQLite、IPC、重复订阅、会话恢复、尾部补读、关闭与重启 |
| WebHost | `apps/web-host` 的 `tsconfig.json`，隔离 PG、Redis 下执行 `node --import tsx --test --test-concurrency=1 tests/agent/{run,chat}/*.test.ts`，核对 `store.postgres.test.ts` 的集成分支 | 真实事务、事件游标、断线恢复、互斥与并发、确认消费、失败重试 |
| 共享 UI | `apps/ui` 执行 `vue-tsc --noEmit`，跑 `tests/desktop/{web-agent-chat-bridge,agent-session-resume}.test.ts`、`tests/chat/composables/{useChatStream,useChatSession}.test.ts` 及通知矩阵 | 可见消息与动画、输入、滚动、账号切换、多窗口、多标签和重放 |
| 交付制品 | 开发监听、Web 生产镜像、桌面 sidecar、Windows SEA 与打包应用启动 | 不依赖旧制品和源码别名。新旧协议兼容期的发送、恢复、取消均可用 |

旧迁出盘点记录 Core 10 文件 119 通过、1 跳过，快速层 2,915 通过、1 跳过，Agent 44 通过，Web Store 7 通过、3 跳过。另一次终态优化回归为 Core 568、Desktop 72、WebHost 121、UI 106 通过。两套基线有重叠，不能相加，也不代表本次完成。记录每个跳过原因，真实数据库验收不得以跳过代替。

### 9.2 平台与性能实验

1. **固定变量**。相同宿主版本、数据快照、前缀、模型配置、工具结果、输出长度和采集方式。用隔离副本，禁止覆盖本机运行配置。先固定 SSE 重放，再在已授权的真实模型长会话中验证。单独标记缓存命中、超过缓存窗口、真实网络与后台负载。
2. **样本分层**。按 Desktop / WebHost、短会话 / 约 500 条 / 2,000 条以上、1 / 3 / 5 会话并发分组。冷启动首轮与连续轮分开，基线和候选交替运行。固定回放每个用于判定 P95 的组建议至少 100 次有效观测。真实模型受预算限制时报告样本数、逐轮值和限制，样本不足不宣称分位数达标。
3. **关键流程**。覆盖纯文本、长文本、工具并行、问答审批、压缩、链接、附件、取消和失败。分别测试主窗、分离窗、智能体页面切换、Web 多标签、断网恢复、切换账号、快速连续发送与旧客户端。
4. **协作与 IM**。两端跑委派 → 后台等待 → 回报 → 同一子会话续聊，核对每轮独立回执。对 QQ、微信、飞书、Telegram 按实际渠道能力验证主人私聊、群聊、普通成员、被动入库。外部 Agent 分别验证连接、原生历史、执行、重连和通知。真实投递仅使用获授权的隔离目标，无法实测的平台标记待验收。
5. **故障注入**。在提交前、提交后发布前、消费者认领后、远端 ACK 前后分别中断。验证没有重复执行、漏记历史、越权补读或重放声音。覆盖陈旧租约、版本冲突、缓慢读者、队列积压、磁盘忙、数据库重开和关闭竞态。
6. **记录结果**。每组保留版本、样本数、成功率、取消和未知数、P50/P95/最大值、CPU 峰值、输入延迟、内存、队列与 WAL 页数。失败和极端慢轮单列解释，不静默剔除。以[性能验证指南](../testing/performance.md)为准，清理临时探针、快照与测试进程。

| 验收项 | 基线 | 候选 | 证据与结论 |
| --- | --- | --- | --- |
| 双端自动化与架构边界 | 对齐共同基线失败与分支修复 | Core 3,119、桌面 598、共享 UI 专项 783 项通过 | 平台补测、失败项和跳过见[回归记录](../devlog/2027-01-02-Harness与Core收敛.md#客户端和回归) |
| Desktop 连续轮 | 236 / 425 / 360 ms | 27 / 23 / 24 ms | 真实 MiniMax 1、3、5 并发，模型结束至提交中位数 |
| WebHost 连续轮 | 315 / 667 / 953 ms | 31 / 26 / 48 ms | 同口径。固定回放 5 并发连续轮 P50 为 85 ms，记录偏差 |
| 通知、动画、输入 | 播放请求 1 / 5 / 9 | 0 / 2 / 4 | 焦点会话静默，后台各请求一次。保留动画，输入到双帧 P95 不超过 13.3 ms |
| IM、子任务与外部 Agent | 保留授权与独立回执 | 自动化覆盖来源与重放 | 未验证真实渠道外发及全部外部账号原生重连 |
| 交付与回退 | 旧版隔离库各 500 条历史 | 新旧互读，桌面 506、WebHost 510 条 | 两端同库回退通过。Windows 交付、跨日长稳与全套镜像不作通过声明 |

### 9.3 责任文档

交付时同步[架构说明](../architecture/README.md)、[Agent 索引](../agent/00-INDEX.md)、运行循环、上下文、渠道、消息协议、可靠性、子 Agent、外部 Agent、协作与会话专题和英文对应页。更新[中文性能指南](../agent/17-HARNESS-PERFORMANCE.md)、[英文性能指南](../agent/en/17-HARNESS-PERFORMANCE.md)、[测试元数据](../testing/metadata/runtime-packages-core.json)及相关开发技能。将实测与偏差写入[开发日志](../devlog/README.md)，不另建执行清单。

## 10. 风险与回退

| 风险或信号 | 预防及回退动作 |
| --- | --- |
| 两套消费者同时工作 | 先注册仅比对决策的观察者，不产生副作用。按宿主切换唯一生产者，回退前注销新消费者，再启用旧版本 |
| 在途请求跨版本 | 暂停新认领，允许已有 Run 按原租约结束。无法排空时保存游标并由兼容版本恢复，禁止强制把运行中改为已完成。需要停机时安排维护窗口 |
| 表归属变化或事务缺失 | 在隔离副本验证历史、检查点和回执可共同回滚。保留旧字段可读性，未通过旧版读写测试不得切换。不得通过重置用户数据库回退 |
| 消息已提交但投递未知 | 保留原始幂等键和目标回执，先核对再恢复消费。恢复工具、IM 和任务时禁止重跑完整模型轮 |
| 账号切换、授权撤销、旧事件迟到 | 撤销旧订阅、作废旧代次、重新校验 owner 和目标。出现越权立即停止对应消费并追查脱敏审计 |
| WAL 维护引发卡顿或持续增长 | 停止主动调度，恢复基线自动检查点和原同步等级，保留 WAL 文件供数据库正常恢复。对照下一次输入与重启 |
| 包迁移导致 Worker 无法启动 | 以同版本应用、共享包和 Worker 整体回退。临时转出只在迁移期间使用，禁止运行时找不到新包就回落到另一实现 |

**回退演练顺序**：停止新认领 → 记录活动租约、游标和队列水位 → 排空或安全暂停 → 验证前一版本能读取新记录 → 整套切回 → 核验历史、通知去重和待投递回执 → 恢复准入。未确认兼容时保持暂停并人工核对，禁止以恢复旧快照覆盖最新用户写入。

**当前结论**　独立工作树已完成主体迁移和性能对照。H6 的附加刷页方案已撤回。未验证的发布平台、长稳及真实渠道验收保留在 H3、H8，不将本次结果作为发布批准。按[重构文档规范](README.md)暂留本目录。独立远程 Worker 和业务域拆包属于未来选项。
