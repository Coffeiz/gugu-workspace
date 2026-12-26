# Agent 解耦与桌面智能体接入 PRD

> 状态：🟡 进行中，Phase 0 基线、Phase 1 独立包与项目切片及 Phase 2 Worker 协议/stdio 入口已落地验证；双宿主全量进程切换、真实 PG 故障矩阵及外部驱动待实施\
> 创建：2026-12-26\
> 最近更新：2026-12-27\
> 所属层：共享运行时、宿主装配、桌面产品\
> 关联模块：`packages/core`、`packages/agent`、`packages/business-contracts`、`packages/external-agents`、`packages/module-sdk`、`packages/model-gateway`、`apps/desktop`、`apps/web-host`、`apps/ui`\
> 关联文档：[ARCH-8](PRD-ARCH-8-功能模块化与页面扩展架构.md) · [HOST-1](completed/%5B已完成%5DPRD-HOST-1-双宿主模块与运行生命周期统一.md) · [迁移与恢复手册](../refactor/Gugu-2.0-Core与Agent解耦及Worker迁移计划.md) · [现有外部智能体包](../../packages/external-agents/README.md)

[现有驱动](../../packages/external-agents/src/drivers/) 包含 ACP、Claude 和 Codex。验收还需覆盖 Codex 与 Antigravity 在桌面的会话、工具确认和恢复。包的入口与页面装配由 ARCH-8 维护，本文只验收具体智能体行为。

## 1. 背景与目标

用户打开一个本机项目，选择 Codex 修复问题，再把选定的结果交给 Antigravity 复核。用户能看见两个智能体分别在哪个目录工作、正在执行什么、何时需要授权。退出咕咕再回来，能够找到原任务和已确认的结果。普通工作空间用户仍可直接使用内置咕咕。

首版交付两项可独立验收的能力。

1. Desktop 与 Web Host 共用可独立运行的内置 Agent。业务授权、写入与收据由 Core 负责。先完成同进程解耦，再独立验收 Worker。
2. 桌面端新增独立「智能体」区域，接入本机 Codex App Server 和 Antigravity CLI。两者都有真实的创建、发送、流式回复、交互、停止和恢复路径。以用户发起的单会话操作为起点。

首版不包含网页外部智能体入口、远程执行器、开放任意 ACP 命令、Claude 驱动、第三方插件安装、自动下载 CLI 或迁移原生历史。内置模型选择与外部智能体分开管理。保留现有数据库、单容器部署与桌面安装方式。模型网关不引入多 Key 分流或 Web Host 用量额度。外部会话纳入现有跨会话通信工具及 MCP 工具注入按 §3.8 复用既有契约，作为独立增量切片验收，不阻塞单会话驱动首发。

## 2. 现状分析

### 2.1 当前实现

以 HOST-1 目标布局为实施前提。合并后先记录基线提交，核对实际路径、进程归属及打包入口。以下为逻辑起点，不表示 HOST-1 已合并。

| 现状 | 缺口及影响 |
| --- | --- |
| Core 仍承载运行循环、工具与业务服务，两端模块负责装配 | 直接引用仓库和业务表会绕过统一授权，妨碍进程独立 |
| Model Gateway 引用 Core 的 Provider 传输与错误 | 拆出 Agent 后可能通过网关再次加载 Core |
| [AgentDriver](../../packages/external-agents/src/contracts.ts) 已定义会话引用、分页和运行句柄 | 缺少运行驱动、能力快照、审批答复、提问和断线核对 |
| [事件定义](../../packages/external-agents/src/ir.ts) 已有增量、工具、权限与结果未知 | 缺少事件顺序、取消终态、可关联交互和安全展示结构 |
| [ACP 协议](../../packages/external-agents/src/drivers/acp/protocol.ts) 已有方法定义 | 尚无完整客户端、进程监督、桌面交互与投递记录 |

### 2.2 用户能感知的问题

内置模型预设只能选择模型。外部智能体另有原生身份、项目目录、会话和执行权限。把它们放进默认模型下拉框，会让用户误以为咕咕的工具权限、记忆和历史能直接沿用。外部会话应明确标识来源，每次跨智能体传递内容前允许检查目标和内容。

## 3. 方案设计

### 3.1 从用户请求到执行结果

```mermaid
flowchart TD
  User["用户发送消息"] --> Entry{"从哪里发送"}
  Entry -->|咕咕聊天| Host["宿主验证身份与工作区"]
  Host --> Run["内置 Agent 运行循环"]
  Run --> Model["Model Gateway"]
  Run --> Tool["共享工具"]
  Tool --> Core["经业务契约调用 Core"]
  Core --> Receipt["授权、事务和收据"]
  Receipt --> Run
  Run --> Reply["咕咕会话"]
  Entry -->|桌面智能体| Desktop["核对本机目录和会话归属"]
  Desktop --> Delivery["登记投递，锁定原生会话"]
  Delivery --> Driver{"已选驱动"}
  Driver --> Codex["Codex App Server"]
  Driver --> Agy["Antigravity ACP"]
  Codex --> Events["统一消息、工具和交互事件"]
  Agy --> Events
  Events --> Page["智能体会话与结果"]
```

外部智能体自行运行工具和模型。默认不传入咕咕的历史、私人记忆、模型密钥、IM 消息或服务器凭据。外部结果作为用户可审阅的内容，不能直接成为内置工具指令。内置 Agent 的 IM、定时任务和子 Agent 继续沿用原有调用链；跨会话通信与外部工具注入统一按 §3.8 复用现有契约，按连接或会话显式开启。

### 3.2 内置 Agent 与业务边界

| 所有者 | 接收与产出 | 禁止事项 |
| --- | --- | --- |
| business-contracts | 操作版本、参数与结果 schema、授权范围、可公开错误 | 引入数据库、框架、宿主或执行实现 |
| Core | 根据可信身份核对资源、消费确认、提交业务与收据 | 加载 Agent、解释模型输出、代管外部凭据 |
| agent | Run、上下文、工具选择、提问、记忆、反思、检索、子任务和恢复 | 直接查询业务表、引用 Core 私有源码 |
| model-gateway | Provider 协议、网络传输、错误和标准化用量 | 反向依赖 Core、接管外部 CLI 登录 |
| 宿主 | 身份绑定、存储适配、启动、排空和事件订阅 | 复制领域规则或各自维护工具清单 |

内置 Agent 解耦只新增两个后端包。Agent 根入口暴露运行时工厂，`/tools` 提供注册与能力发现，`/protocol` 仅提供协议数据和编解码，`/worker` 提供显式启动入口。导入任一入口均不得自行开始监听。构建检查覆盖传递依赖、声明和资源，不能从协议入口加载运行时、数据库、Electron 或供应商 SDK。

首个切片选择读取项目与新增项目待办。输入携带版本、操作 ID、方法、资源版本及参数。宿主传递可信执行上下文，Core 重新校验 owner、工作区、操作范围和当前执行代次。相同 owner 和操作 ID 绑定相同方法、参数摘要及目标，重复返回原收据，内容变化拒绝。事务内完成确认消费、写入与收据。删除等破坏性操作声明 destructive 并经过确认。外部副作用丢失回执时先核对，禁止无条件重试。

Worker 先握手协商版本，再检查迁移与端口就绪。宿主只向当前代次投递。恢复按持久化事件序号补拉，工具提交后先查收据，交互等待不重新发起模型请求。停止时先拒绝新任务，再排空、保存检查点、释放租约。Desktop 沿用 SQLite，Web Host 沿用 PostgreSQL 与现有队列。协议细节、故障注入位置和回滚条件遵循迁移手册第 3、4、9 节。

### 3.3 桌面「智能体」区域

工作台侧栏提供「智能体」入口，与内置聊天球并存。主页面采用会话列表和会话详情两栏，窄窗进入详情后可返回原筛选与滚动位置。页面与按钮使用共享主题、加载、确认及多语言组件。

| 用户动作 | 页面反馈 | 限制与恢复 |
| --- | --- | --- |
| 首次打开 | 展示 Codex 和 Antigravity 两张连接卡，显示安装、版本、登录状态及下一步 | 未安装提供官方安装说明，未登录引导原生登录，失败可重新检测。只在进入时按需探测 |
| 新建任务 | 选择已就绪智能体，选择本机项目目录，展示目录、执行权限与内容发送提示 | 无目录或权限未确认时禁用发送。切换目录需新建会话 |
| 关联已有会话 | 选择驱动后按授权目录分页浏览，显式关联 | 不支持发现时仅列本机已关联会话。不展示其他账号的标题、摘要或路径 |
| 任务进行中 | 标题栏展示来源、工作区和状态，正文流式更新，工具卡展示操作与结果，输入区可停止 | 同一会话只允许一个在途任务。切换页面继续执行，返回时补齐事件 |
| 请求权限或提问 | 展示来源、操作、对象与风险，提供一次允许、拒绝或回答表单 | 允许范围取原生选项和本机策略交集。提问单独回答。超时或失效明确提示 |
| 交给另一智能体 | 选中已完成内容，选择目标会话，预览引用与目标目录，确认后发送 | 只发送用户确认的摘录，取消不投递。来源链接仅在本机保存 |
| 断线与重开 | 显示最后确认状态、重新连接和核对结果入口 | 恢复失败保留原会话，另开任务须用户主动选择 |
| 解除关联 | 统一确认弹窗说明仅移除咕咕侧记录，可取消 | 有在途任务须先停止或核对。不得删除第三方历史 |

首版支持纯文本输入和安全渲染的文本输出。原生 Markdown 使用现有安全渲染路径。工具卡按稳定工具 ID 更新。未知内容显示类型摘要，禁止将原始协议对象直接渲染或写入日志。连接状态分为未安装、版本不兼容、待登录、可用、连接异常。进程退出与账号退出均撤销待答权限。

### 3.4 external-agents 驱动契约与协议映射

保留现有 AgentDriver，补充连接探测、交互回答、状态核对与关闭接口。能力快照以驱动实例、CLI 版本和当前会话为范围，区分发现、历史、恢复、停止、授权、提问、模型选择。重连重新协商。驱动内部处理原生请求 ID、消息分片、超时与错误，宿主维护持久化和访问控制。

| 操作 | Codex | Antigravity |
| --- | --- | --- |
| 启动 | 本机 `codex app-server`，stdio JSON-RPC，initialize 后发送 initialized，再检查账户 | 本机 `agy acp`，stdio JSON-RPC，initialize 协商 ACP 版本、认证与能力，只声明已实现能力 |
| 创建 | thread/start，保存 thread ID | session/new，传入授权目录，保存 session ID |
| 已有会话 | thread/list、thread/read、thread/resume，核对目录和归属 | 按协商能力发现，支持 loadSession 时调用 session/load，回放与实时事件分开 |
| 发送 | turn/start，关联 turn ID，处理 item 与 turn 通知 | session/prompt，接收 session/update，按请求关联本次投递 |
| 审批 | 处理命令、文件审批及用户输入请求，按对应原生类型应答 | session/request_permission 映射可选项，已识别提问走表单，不能表达的交互明确拒绝 |
| 停止 | turn/interrupt，等待 turn 终态 | session/cancel，等待原 prompt 的停止原因 |
| 结束 | turn/completed 按实际状态区分完成、中断和失败 | 解读 prompt 响应的 stopReason，取消、拒绝、达到限制与完成分别展示 |

消息增量只追加到对应消息，完成事件对齐完整正文。工具更新合并为一张卡。增加交互关闭、提问、运行取消及中断原因。事件外层携带本地会话 ID、投递 ID、序号和执行代次。请求应答绑定原生请求 ID、有效期和当前连接，不得将旧页面的点击转发给重连后的请求。传输实现限制单帧和队列大小，标准错误只保留脱敏分类。

两端首发驱动均须在选定受支持版本上验证新建、文本往返、停止和重启续聊。不具备可靠恢复能力的版本标为不兼容。发现与历史分页可选。登录沿用原生客户端，首版仅使用用户安装并确认的可执行程序，以固定参数启动，禁止拼接 Shell。登录失效引导原生重新登录。不得自行替换用户安装或默认启用自动批准。

### 3.5 投递、隔离与恢复

```mermaid
stateDiagram-v2
  [*] --> Recorded: 登记发送
  Recorded --> Running: 原生受理
  Recorded --> Failed: 确定未发送
  Recorded --> Unknown: 受理回执丢失
  Running --> Waiting: 审批或提问
  Waiting --> Running: 原生确认答复
  Running --> Stopping: 请求停止
  Waiting --> Stopping: 请求停止
  Stopping --> Cancelled: 确认取消
  Running --> Completed: 确认完成
  Running --> Failed: 明确失败
  Running --> Unknown: 失联
  Waiting --> Unknown: 失联
  Stopping --> Unknown: 未取得终态
  Unknown --> Completed: 查证完成
  Unknown --> Failed: 查证失败
  Unknown --> Cancelled: 查证取消
  Unknown --> Running: 重新接管
```

| 本机记录 | 主键与约束 | 保存策略 |
| --- | --- | --- |
| 驱动实例 | owner、runnerId、driverInstanceId，绑定受信安装与原生账户标识 | 仅保存配置引用和能力摘要。原生身份变化时暂停旧关联 |
| 会话映射 | 本地 ID，唯一绑定 owner、工作区和 ExternalSessionRef 三元组 | 保存标题、目录授权引用、更新时间、恢复游标。原生会话首次绑定后禁止跨 owner 自动认领 |
| 投递 | owner、会话 ID、客户端请求 ID 唯一，保存参数摘要、原生轮次、状态、代次、最后序号 | 先登记再发出，重复请求返回现有状态，参数不同拒绝。终态仅提交一次 |
| 交互 | 投递 ID、连接代次、请求 ID 唯一 | 一次消费，过期拒绝，重启后从原生重新核对，不持久化用户敏感回答 |

原生历史为正文来源，首版不复制整份聊天记录，不纳入同步、记忆或 RAG。历史不可读时仅展示已确认的任务状态。外部会话表属于桌面本机数据，遵守统一迁移编号和数据库适配约定。升级采用增量建表，旧版本忽略新增数据。退出登录清除内存及订阅，切换账号重新绑定身份。

以真实原生会话为粒度串行执行，跨窗口共享锁。进程提交后失联时仅凭可靠原生轮次或协议回执核对，不能按相似文本推定成功。未知期间阻止重复发送，保留打开原生客户端核对的入口。取消与完成竞态以原生最终状态为准。发生异常不得悄悄创建新会话或重放 prompt。

工作目录需解析真实路径，校验工作区归属并检查链接越界。仅设置 cwd 无法隔离原生进程。启动前展示原生工具访问范围，无法满足所选限制时拒绝启动。桌面桥只暴露枚举操作与本地 ID，主进程校验窗口来源、账号和目录授权。不同咕咕账号共用同一 OS 账户时，无法证明原生历史归属则关闭全局发现，仅允许当前账号已绑定的会话。账户切换停止旧执行器并拒绝迟到事件。

### 3.6 目标文件目录树

```text
packages/
  business-contracts/                     【新增】跨进程业务契约（schema、版本、授权范围、公开错误）
    src/
  agent/                                  【新增】独立内置 Agent 运行时
    src/
      index.ts                            【新增】运行时工厂入口
      tools/                              【新增】/tools 注册与能力发现入口
      protocol/                           【新增】/protocol 纯协议数据与编解码入口（禁止引入宿主/DB）
      worker/                             【新增】/worker 显式启动入口
  module-sdk/                             【新增】复用 ARCH-8 清单、生命周期与宿主能力契约
    src/
  external-agents/                        【修改】已由 packages/agent-adapter 更名（@gugu/external-agents）
    package.json                          【修改】包名与入口 exports（./manifest、./contracts、./server）
    src/
      manifest.ts                         【新增】声明 gugu.external-agents、桌面支持范围、导航/页面/命令
      shared/                             【新增】迁入 contracts.ts、ir.ts、桥接操作与校验（公开 ./contracts）
      server/                             【新增】会话服务、映射与投递逻辑、drivers/{codex,acp,antigravity}（公开 ./server）
    tests/                                【修改】驱动协议、状态机与契约单测
  core/
    src/
      agent/tools/sessions/directory.ts   【修改】P5 扩展 platform 字段、'all' 默认过滤与稳态枚举
      agent/tools/meta/tools.ts           【不改】直接通过薄 MCP Server 复用 search_tools / call_tool
  model-gateway/                          【修改】迁出模型传输，清理对 Core 的反向依赖
apps/
  desktop/
    src/main/
      modules/
        agent/                            【修改】装配内置 Agent 运行时
        external-agents/                  【新增】仅注入授权、存储与进程端口
      startup/                            【修改】启停、排空与外部驱动生命周期管理
      workers/                            【新增】内置 Agent Worker 进程监督
      adapters/                           【修改】受控 IPC 与桥接适配
  web-host/
    src/
      modules/agent/                      【修改】仅装配内置 Agent（不选入 external-agents）
      startup/                            【修改】启停与排空
      workers/                            【修改】内置 Agent Worker 适配
      adapters/                           【修改】Web 宿主端口适配
  ui/
    src/desktop/external-agents/          【已落地 Mock 预览】双栏页面、连接状态、会话列表/详情、审批/提问、新建与转交弹窗（直接复用共享组件、GuguChat 样式与设计令牌）
    src/web/                              【不改】禁止导入 external-agents 的页面、驱动与翻译
```

边界说明：

- `packages/external-agents/src/server/` 仅由桌面主进程加载，渲染进程（`apps/ui/src/desktop/`）不得导入 Node 驱动或进程句柄。
- 桌面「智能体」UI 统一放在 `apps/ui/src/desktop/external-agents/`，直接复用公共控件、GuguChat Markdown 与设计令牌，不再在功能包内单独拆分 `./ui` 入口。
- `apps/web-host` 与 `apps/ui/src/web/` 明确不修改、不选入 `@gugu/external-agents`，避免把桌面专属页面、驱动与翻译打入 Web 产物。
- `packages/core/src/agent/tools/meta/tools.ts` 保持既有 `search_tools` / `call_tool` 契约不改，P5 阶段仅由薄 MCP Server 复用。

### 3.7 从现有包迁入完整功能包

依照 ARCH-8，桌面宿主一次选入 `@gugu/external-agents`，生成 UI、桥接和服务注册。页面、服务和契约共用版本。首版菜单进入 `/agents`，页面按需加载。前端只调用受控客户端，主进程持有进程句柄，功能包决定会话、投递和恢复规则。第 3.5 节的宿主登记由宿主调用模块服务并注入受限存储完成。

1. `packages/agent-adapter` 目录与包名已迁为 `packages/external-agents`（`@gugu/external-agents`）；实施 `ARCH8-002` 时将 `contracts.ts`、`ir.ts` 归入 `shared/`，ACP 线协议归入 `server/drivers/acp/`。
2. 同次变更核对 pnpm 工作区、锁文件、构建顺序、测试发现与元数据、开发监听及安装目录，确认无旧导出残留。
3. 同时检查桌面与 Web 生产产物。桌面渲染包不得引入 Node 驱动，Web 不得含专属页面、异步块、翻译、服务或驱动。手输路由不能激活功能。任一入口不兼容时整包停止激活，内置咕咕继续可用。

### 3.8 统一会话通信与 MCP 工具复用

跨会话通信与外部 Agent 工具注入不另造 `agent_*` 或 `gugu-tool-search` 新工具，直接复用咕咕已有契约：

| 现有能力 | 复用与扩展方式 | 边界与路由 |
| --- | --- | --- |
| `session_list` / `session_read` / `session_send`（`packages/core/src/agent/tools/sessions/directory.ts`） | 在 `SessionDirectoryPort` 与结果模型补充 `platform` 字段；`session_list` 支持 `platform: 'all'`（默认）及按会话名检索 | `platform` 的工具 schema 可选值与筛选枚举仅随当前账号**已接入/已启用的平台配置**（低频稳态）生成（如仅接入 Codex 时只暴露 `'all' \| 'gugu' \| 'codex'`，未接入 Claude Code 时不出现 `'claude'`），不随临时在线/断线或探测抖动改变，避免频繁失效前缀缓存与 `tool-schema` 摘要；离线或不可用状态仅在返回字段或执行错误中体现。每个已绑定外部会话映射本地唯一 ID（沿用或兼容现有 `session_id`），一套工具同时覆盖内置咕咕会话与外部 Agent 会话 |
| `session_read` | 内置会话走现有数据库查询；外部会话路由到 `AgentDriver.readMessages()` | 外部驱动不支持历史读取时返回明确能力提示；返回内容仍视为历史资料，不作为新的系统指令 |
| `session_send` | 内置会话走原事务内投递；外部会话路由到 `external-agents` 驱动投递 | 沿用现有 `owner` 校验、防自发自收、按 `toolCallId` 收据去重与 `replayed`；外部目标复用 §3.5 投递状态机与按 `ExternalSessionRef` 串行锁 |
| `search_tools` / `call_tool`（`packages/core/src/agent/tools/meta/tools.ts`） | 通过薄 MCP Server 向已连接的外部 Agent 暴露现有工具发现与调用元工具，使咕咕、Codex、Antigravity 与 Claude Code 共用同一套工具名与参数契约 | 复用 `CLI-1` 对应的 Core 业务契约与确认门；破坏性操作在无交互确认时返回需要确认，不得静默执行 |

安全与授权默认收紧：

- 外部 Agent 接入咕咕 MCP 工具集默认关闭，按连接/会话显式开启可用工具范围（如项目/笔记读写、会话通信），避免未授权的外部会话直接 `session_read` 读取其他无关会话或向 IM 私聊发送消息。
- 跨智能体发送只传递调用方显式提供的消息文本，不隐式转发对方完整历史或凭据；所有投递继续在桌面「智能体」会话视图中可见、可停止。
- 若目标会话因失联进入 `Unknown`，沿用 §3.5 规则阻止重复发送并保留核对入口。

## 4. 唯一实施 TODO

全文唯一可执行任务清单；按依赖顺序分组，与 [ARCH-8](PRD-ARCH-8-功能模块化与页面扩展架构.md) 协同推进。

### Phase 0：基线冻结

- [x] `AG11-001` 记录基线提交（`60d296d25` / `e7bd06967`）、依赖图（`model-gateway` 对 Core 反向依赖为 0）、`core_operation_receipts` 复用点及隔离环境状态；验收：已确认 `packages/model-gateway` 无 `@gugu/core` 依赖，devserver PG/Redis 在线；本机暂未安装 `codex`/`agy` CLI（留待 Phase 3 前补齐）。

### Phase 1：内置 Agent 同进程解耦

- [x] `AG11-002` 新增 `packages/business-contracts` 与 `packages/agent` 四入口骨架（`.`、`./tools`、`./protocol`、`./worker`），确认 `packages/model-gateway` 无 Core 反向依赖；验收：两包独立构建与类型检查通过，`./protocol` 单测确认零宿主/DB/Core/Electron 依赖，`check:shared-ts` 21 包全部通过。
- [x] `AG11-003` 完成项目读取与新增待办首个垂直切片及 Core `createCoreProjectSlicePort`（复用 `SqlDataRuntime.operationWithTransaction` 与 `core_operation_receipts`）；验收：内存单测（5/5）与真实 SQLite 集成测试（`tests/projects/business-slice.test.ts`）通过，覆盖 owner 隔离、幂等重放、参数冲突与旧代次拒绝；真实 `MiniMax-M3.1-Flash` 多轮工具调用与受控命令探针通过。

### Phase 2：内置 Agent Worker

- [ ] `AG11-004` 🟡 已落地 `packages/agent/src/worker/`（统一状态机、版本握手、租约代次校验、操作幂等、事件序号续订、排空与 `runAgentWorkerStdio` JSONL 传输）及对应单测（6/6 通过）；Desktop/Web Host 生产进程切换与真实 PG/Redis 故障注入矩阵待下一步接入。

### Phase 3：外部智能体驱动（前置依赖：`ARCH8-002`）

- [ ] `AG11-005` 扩展 `AgentDriver` 与统一事件 IR，完成外部会话映射、投递状态机与交互一次性消费持久化；验收：断线后 `Unknown` 阻止重复发送，重启与账号切换撤销待答权限，隔离数据库迁移与回滚检查通过。
- [ ] `AG11-006` 实现 Codex App Server 驱动与 Antigravity ACP 驱动（先合成协议帧回归，再接真实 CLI）；验收：macOS 与 Windows 上两个驱动分别通过登录探测、新建、增量、审批拒绝、提问、停止、重启续聊和断线核对，冷启动不拉起外部 CLI。

### Phase 4：桌面「智能体」区域（与 `ARCH8-003` 并行）

- [ ] `AG11-007` 🟡 已在 `apps/ui/src/desktop/external-agents/` 完成双栏 Mock 预览版（专属驱动图标、GuguChat 无头像会话列表与 hover 解除关联、GuguChat 气泡/Markdown/通栏底栏、能力门控的附件/语音/Agent 自身模型选择、权限/提问卡片、人工「交给另一智能体」和统一 `ConfirmDialog`）；待接入 Phase 3 真实 IPC 驱动并完成真实安装包与 Web 产物隔离验收。

### Phase 5：统一会话通信与 MCP 工具复用（增量）

- [ ] `AG11-008` 扩展 `SessionDirectoryPort` 与 `session_list` / `session_read` / `session_send`，增加 `platform` 字段、`platform: 'all'` 默认过滤及按会话名检索，并按目标路由到内置 DB/事务投递或外部驱动；验收：`platform` 枚举仅随低频稳态的已接入/已启用平台配置生成（不随临时在线状态抖动），未接入平台不出现在 schema enum 中，外部投递共用 `toolCallId` 收据去重与串行锁。
- [ ] `AG11-009` 提供薄 MCP Server 复用现有 `search_tools` / `call_tool` 与会话通信三件套；验收：外部 Agent 接入默认关闭、按连接/会话显式开启可用工具范围，未授权会话无法跨会话 `session_read` 或发 IM，破坏性操作在无确认时返回需要确认。

### Phase 6：收尾与文档同步

- [ ] `AG11-010` 更新架构、打包和用户说明，清理旧导出、重复实现及临时开关；验收：整包回滚演练通过，无并行接单入口，性能指标未超出 `AG11-001` 冻结预算。

## 5. 风险与缓解

| 风险 | 影响 | 缓解与回退 |
| --- | --- | --- |
| 旧 Worker 恢复后重复写入 | 高 | 代次与收据双校验。停止接单、排空后切回可读同版检查点的构建 |
| CLI 升级改变协议或登录态 | 高 | 按驱动单独停用新建与发送，保留映射，重新探测后恢复 |
| 原生工具越界或审批误答 | 高 | 权限收窄、未知请求拒绝、账号切换撤销，禁止无提示提升权限 |
| 断线误报成功或重复执行 | 高 | 结果未知独立展示，先查询再允许继续 |
| Web 加载桌面依赖 | 中 | 检查入口依赖图与生产产物，禁止共享 barrel 导出桌面实现 |

## 6. 成功指标

| 指标 | 当前值 | 目标与验证 |
| --- | --- | --- |
| 独立性 | 网关仍引用 Core | Agent 与网关对 Core 实现的直接、传递依赖均为 0，协议可无宿主加载 |
| 内置一致性 | P0 冻结 | 双宿主、主聊天、IM 主人私聊和群聊、普通成员、定时任务与子 Agent 分别验证工具、授权、卡片与恢复 |
| 写入与交互 | 待测 | 提交前后断线、重复点击、过期确认和旧代次接管，重复写入及越权成功均为 0 |
| 外部驱动 | 0 个可用 | 2 个驱动分别在 macOS 和 Windows 验证登录、新建、增量、审批拒绝、提问、停止、重启续聊和断线核对 |
| 前端隔离 | 待引入 | 桌面冷启动不拉起外部 CLI，Web 构建中桌面智能体模块为 0 |
| 性能 | 待采样 | P0 固定负载与数据集，冻结首字、工具往返、恢复 P95 和空闲内存上限，超限暂停切换 |

自动回归使用隔离目录与合成协议帧，覆盖乱序、重复、半帧、无效输入、权限撤销和进程崩溃。真实 CLI 验收记录版本、平台、能力和结果，单列人工验证，避免将模拟通过视为真实接入成功。

## 7. 相关资源与选型依据

- [Codex App Server](https://developers.openai.com/codex/app-server/) 提供原生 thread、turn 与审批。首版直接使用其协议，避免多一层会话转换。
- HAPI 的 [agy 启动配置](https://github.com/tiann/hapi/blob/fe17987665c01da92d3246cdc3ccbb12f1f62485/cli/src/agy/utils/agyAcpBackend.ts) 使用 agy acp。[会话启动器](https://github.com/tiann/hapi/blob/fe17987665c01da92d3246cdc3ccbb12f1f62485/cli/src/agy/agyAcpRemoteLauncher.ts) 单独处理登录重试、恢复、权限与提问。借鉴提问识别和交互样例，首版只维护 ACP 路径。
- T3 Code 的 [AntigravityDriver](https://github.com/pingdotgg/t3code/blob/fd9c26b324a0dbfd0e617ca88d4a759192459c41/apps/server/src/provider/Drivers/AntigravityDriver.ts) 在通用 ACP 运行时外处理安装来源、会话能力与模型配置。[ACP 支持层](https://github.com/pingdotgg/t3code/blob/fd9c26b324a0dbfd0e617ca88d4a759192459c41/apps/server/src/provider/acp/AntigravityAcpSupport.ts) 提供专用启动适配。咕咕复用协议层，保留独立驱动，不依赖私有历史文件格式。
- [ACP 规范](https://agentclientprotocol.com/protocol/overview) 与本仓库协议定义共同用于版本核对。源码调研不能替代目标版本实机验证。
