# 咕咕 2.0 系统架构

咕咕把项目、文件、笔记、日程与 Agent 放在同一个工作区。桌面端可独立运行，浏览器通过 Web Host 工作。两个宿主复用业务代码，各自管理身份、存储和系统权限。

[文档导航](../OVERVIEW.md) · [桌面端](desktop/README.md) · [后端服务](../backend/OVERVIEW.md) · [账号](ACCOUNTS.md) · [权限](PERMISSIONS.md) · [Agent](../agent/02-ARCHITECTURE.md)

## 一次操作在哪里执行

```mermaid
flowchart TB
  U[用户操作项目或发送消息] --> UI[共享 Vue 工作台]
  M[用户发送 IM 消息] --> GW[Gateway 解析消息与身份]
  UI -->|IPC| D[Electron 主进程]
  UI -->|HTTP| W[Fastify Web Host]
  GW --> H[接入该渠道的宿主]
  D --> AH[Agent Host]
  W --> AH
  H --> AH
  AH --> A[共享 Harness]
  AH --> S[Agent Store]
  AH --> C[Core 业务端口]
  D -->|直接操作| C
  W -->|直接操作| C
  A -->|调用已授权工具| C
  A -->|提交计划| S
  S -->|同事务历史端口| C
  C --> P[当前宿主的持久化]
  S --> P
```

图中箭头表示运行时调用。编译时 Core 不依赖 Agent Host 或 Agent Store。Host 在同一数据库事务中装配会话历史、运行检查点和必要的投递意图。共享 Harness 只接收端口和回执。入口与恢复路径见[运行边界](../agent/02-ARCHITECTURE.md)和[可靠性](../agent/10-RELIABILITY.md)。

用户在界面修改项目时直接调用业务用例。让 Agent 整理项目时，运行时先选择上下文和模型，按[工具权限](PERMISSIONS.md)调用同一组业务能力。临时任务可委派给[子 Agent](../agent/13-SUBAGENT.md)，持久任务可交给[外部智能体](../agent/14-EXTERNAL-AGENTS.md)。派单与回报见[多智能体协作](../agent/15-AGENT-COLLABORATION.md)。MCP 和技能的接入方式见[工具与技能](../agent/05-TOOLS-AND-SKILLS.md)。

## 桌面工具如何共享业务结果

```mermaid
flowchart TD
  External[外部智能体] --> Gate[MCP 会话授权和工具白名单]
  Gate -->|只读索引| Read[Core 读取与字段裁剪]
  Gate -->|详情、消息投递、设置变更| Consent[发起会话本轮权限门]
  Consent -->|业务编号| Read
  Consent -->|当前工作区相对路径| Image[桌面文件授权和图片校验]
  Image -->|原生图片块| Client
  Gate -->|工作区和会话查询| Desktop[桌面授权目录和原生会话适配]
  Consent -->|消息投递和设置变更| Desktop
  Read --> Domain[共享业务读取器]
  Internal[内置 Agent] --> Domain
  Internal -->|桌面会话设置| Decision[咕咕会话权限门]
  Decision -->|预览与按版本提交| Desktop
  Domain -->|按入口限定可见字段| Result[结构化工具结果]
  Desktop -->|查询结果与操作回执| Result
  Result --> Format[Agent 共享文本格式化]
  Format --> Model[内置模型上下文]
  Format --> Client[MCP 文本和错误标志]
  CLI[命令行] --> Host[桌面 HTTP 业务路由]
  Host --> JSON[版本化 JSON 和退出码]
```

[工具目录](../../packages/agent/src/tools/meta/external.ts)限定对外工具和参数。[桌面宿主](../../apps/desktop/src/main/modules/external-agents/local-tools.ts)从当前账号取得可信身份，原生调用在返回前再次核对授权。[Core 读取入口](../../packages/agent-host/src/desktop/external-read.ts)复用项目、普通笔记、日历、画布、定时任务和普通会话读取器。笔记在查询阶段就排除正文匹配，返回字段在离开 Worker 前裁剪。

[会话目录](../../packages/external-agents/src/server/directory.ts)合并有权查看的会话，并将写入交给目标服务。[结果格式化](../../packages/agent/src/providers/tool-result-format.ts)只接收允许展示的数据，不承担授权判断。[MCP 出口](../../packages/external-agents/src/server/mcp.ts)保留工具发现的结构化 Schema，业务结果按原名输出。CLI 继续通过本机服务访问业务能力，不解析模型文本。详见[字段表](../../packages/external-agents/README.md#对外工具的参数和结果)与[实施清单](../prds/PRD-CLI-1-多端命令行与外部Agent接入.md)。

详情授权绑定发起会话的当前投递。授权后的内部派单和回报直接提交。MCP 详情、跨会话历史读取和配置变更共用发起会话本轮的权限门，覆盖内置和外部目标。索引和配置查询在授权范围内直接读取。自动批准直接放行，请求确认逐次出卡。读取前后均检查授权，运行中切换模式仅影响下一轮。工作区图片额外复核根目录身份，复用 `openLocalFile` 和 `readViewMediaImage`。媒体字节只进入 MCP 图片块，文本摘要复用共享格式化器。详见[详情授权与字段](../../packages/external-agents/README.md#按会话权限读取详情)。

## 外部智能体设置与运行目录

桌面通过个人设置插槽按需加载[智能体设置](../../apps/ui/src/desktop/external-agents/components/AgentSettings.vue)。设置和主页面使用同一套客户端命令及额度展示，Web 只复用侧栏尺寸。设置页不加载会话列表，也不触发目录核对。

[管理服务](../../packages/external-agents/src/server/index.ts)按咕咕账号和驱动管理连接。[发现缓存](../../packages/external-agents/src/server/discovery/cache.ts)原子保存本机启用状态、额度展示偏好、程序定位和最近一次原生实例摘要。凭据由客户端管理，MCP 授权和会话审批仍由注册表管理。停用或退出时回收连接与预热进程，撤销授权并通知窗口更新。列表与直接读取共同校验实例，换号不删除旧会话，原身份恢复后可再次访问。

各驱动的登录、目录隔离、模型与恢复方式见[驱动能力矩阵](../agent/14-EXTERNAL-AGENTS.md#驱动能力矩阵)。升级前核对[运行与迁移边界](../../packages/external-agents/README.md#antigravity-与-dsh-的独立会话)。

## 部署与存储

```mermaid
flowchart TB
  U[用户打开工作区] --> D[桌面应用]
  U --> B[浏览器]
  D --> L[本机 SQLite 与文件目录]
  D -->|可选登录与同步| W[自部署 Web Host]
  D -->|可选登录| S[官方云服务]
  B --> W
  W --> P[服务端 PostgreSQL 与持久化目录]
```

桌面登录服务器后仍在[本机工作区](desktop/DATA.md)执行本地操作。同步服务按账号和授权交换变更，渲染进程不直连服务器数据库。自部署的一体化镜像与持久化配置见 [Web Host](../../apps/web-host/README.md)。

## 数据如何流动

```mermaid
flowchart TB
  U[用户在桌面编辑项目] --> A[核验账号与项目归属]
  A --> L[保存本机变更]
  L --> UI[本机界面显示结果]
  L --> Q{该资源已启用同步吗}
  Q -->|否| Local[保留在本机]
  Q -->|是| S[同步队列]
  S -->|连接可用| R[服务器校验身份和变更]
  R -->|接受| C[记录同步进度]
  R -->|冲突| F[按资源规则处理冲突]
```

这里以项目记录为例。文件内容、会话和记忆有独立的同步范围，不能只凭设备在线推断已完成同步。模型调用和外部工具还可能单独传输任务所需内容，见[数据处理边界](../security/data-handling.md)。

## 修改前先查哪里

| 变更 | 先检查 | 回归边界 |
| --- | --- | --- |
| 项目、文件或笔记 | Core 用例和宿主的存储端口 | Web 与桌面的归属、[持久撤销](UNDO.md)、跨账号隔离 |
| 模型、工具或 IM | [工具注册](../agent/05-TOOLS-AND-SKILLS.md)与 [Gateway](../../packages/gateway/README.md) | 普通会话、IM 主人、普通成员分别能发现和实际执行什么 |
| 登录与同步 | [账户 API](ACCOUNTS.md)、[同步协议](../../packages/sync/README.md) | 离线写入、重连重放、切换账号与权限撤销 |
| 安装与更新 | [发布流程](../ops/release.md)、[更新器](../../packages/updater/README.md) | 桌面附件与多架构容器索引分别校验 |

## 目录与职责

| 目录 | 职责 |
| --- | --- |
| [`apps/ui/`](../../apps/ui/README.md) | Vue 工作台、Web 管理后台与 Desktop renderer。共享展示逻辑，通过各端适配器调用服务 |
| `apps/web-host/` | Fastify HTTP/SSE、可信身份、账号用例、PostgreSQL 与后台任务装配 |
| `apps/desktop/` | Electron 窗口、preload、IPC、Core Host 启停、原生文件和安全凭据适配 |
| `packages/core/` | 项目、文件、笔记、日程、会话等业务用例，以及 Agent Runtime |
| `packages/auth/` | 登录、会话状态校验和撤销流程，远程登录客户端与协议契约 |
| `packages/users/` | 资料字段校验与归一化，资料和头像服务契约 |
| `packages/database/` | Kysely 装配、共享表类型、引擎原语和迁移 |
| [`packages/agent-store/`](../../packages/agent-store/README.md) | 子 Agent 协作的持久化实现：交付、收件箱、等待、唤醒锚点与清理的 SQL、方言与加密 |
| `packages/gateway/` | IM 协议适配、消息归一化及两端可复用的收发逻辑 |
| `packages/desktop-contracts/` | Desktop 窗口与能力桥接契约 |
| [`packages/fs/`](../../packages/fs/README.md)、`packages/sandbox/` | 文件系统操作与沙箱执行基础能力 |
| [`packages/charts/`](../../packages/charts/README.md)、[`packages/log/`](../../packages/log/README.md) | 图表渲染与结构化日志 |
| [`packages/loopscope/`](../../packages/loopscope/README.md)、`loopscope/` | Trace 接入与独立 Collector、存储和查看工具 |
| `packages/sync/`、`packages/scheduler/`、`packages/email/`、`packages/search/` | 同步契约与规则、任务调度、邮件处理和检索 |
| `packages/cli/`、[`packages/external-agents/`](../../packages/external-agents/README.md) | 桌面命令行客户端与外部智能体适配包 |
| [`packages/updater/`](../../packages/updater/README.md) | 版本发现、渠道与平台选择、发布清单和制品校验 |
| `Dockerfile`、`compose.yaml`、`apps/web-host/deploy/`、`scripts/` | Web Host 构建、部署与维护 |
| `agentskills/`、`docs/` | 工程约定、设计和运行说明 |

## 共享包源码与构建

共享包在 `src/` 中使用严格 TypeScript。日志、LoopScope 桥接和图表（包括渲染 Worker）由 TypeScript 同时生成 ESM 和类型声明，包入口从 `dist/` 加载。前端开发时 Vite 直接监听图表源码。Core 构建在宿主编译前准备这三个依赖，单独运行图表或桥接测试时使用对应包的 `pnpm test`，由测试命令先构建。

仓库测试、开发、发布脚本与 Unicode 16 生成器统一使用 TypeScript。Node 26 直接运行可擦除语法的脚本，Core 测试使用 Vitest。运行 `corepack pnpm check:shared-ts` 检查源码、共享包入口与例外清单。共享包构建后执行 `corepack pnpm typecheck:scripts`、Desktop 和 UI 类型检查。质量报告见 [维护指南](../../scripts/quality/README.md)。

## 调用方式与依赖方向

```mermaid
flowchart LR
  W["Web UI"] -->|HTTP / SSE| WH["Web Host"]
  D["Desktop UI"] -->|Electron IPC| E["Electron 主进程"]
  E <-->|Core Host 协议| DH["Desktop Core Host"]
  WH --> C["Core 业务 API"]
  DH --> C
  WH --> A["Auth / Users"]
  WH --> G["IM Gateway"]
  E --> G
  C --> S["持久化端口"]
  G --> S
  S --> PG[("Web · PostgreSQL")]
  S --> SQ[("Desktop · SQLite")]
```

同进程调用包的公开入口，跨进程使用明确的 HTTP、SSE 或 IPC 契约。Host 负责协议转换、身份来源、进程生命周期和端口装配。相同业务动作从 HTTP、IPC 或 Agent 工具发起时，应汇到同一个用例，使用相同的权限和状态转换规则。

新增跨包调用使用 `package.json#exports` 中的公开入口。两端只从公开入口导入 Core。宿主专用能力采用逐项声明的领域子路径，禁止直接导入内部源码和构建目录。UI 可导入面向客户端的 DTO、客户端和展示工具。数据库连接、凭据和本机路径解析通过相应 Host 持有的端口提供。

## 账号与业务归属

Auth 负责凭据验证、登录和会话撤销。Users 负责显示名、头像引用、时区等资料。Web Host 协调注册、停用和注销，Desktop 主进程管理远程账号会话与本机凭据。改密、找回密码及登录标识变更归认证流程。Core 使用可信 `ownerId` 限定资源归属，Web 从认证会话确定 owner，Desktop 由本地宿主确定。

当前已接入 `@gugu/auth` 的登录、会话校验和撤销，Desktop 已接入远程客户端。Users 已接入资料字段处理。独立改密 API 已接入设置页，资料读取、更新和头像上传已接入 Users 路由，其余账号用例仍在迁移中。详见 [账号架构与 API](ACCOUNTS.md)。

## Agent、IM 与数据库

- **Agent Runtime** 管理上下文默认组装、工具执行、Run 生命周期、checkpoint 和恢复。IM、问候、定时、反思等场景只组装各自需要的差异。见 [Agent 目录约定](../../packages/agent/README.md) 和 [场景约定](../../packages/agent/src/scenes/)。
- **IM Gateway** 管理平台连接与消息交付。Core 决定消息是否进入 Agent、绑定哪个会话和允许哪些工具。目标是 Web 与 Desktop 共用消息 API 和去重、领取、回执语义，现有宿主仍各有部分持久化和投递接线。
- **Database** 当前提供表类型、引擎迁移、SQLite 驱动和部分事务原语。两端使用 Database 工厂装配 Kysely。IM 收件仓储分别位于 Web Host IM Gateway 与 Core IM 模块。

### 数据库与迁移

```mermaid
flowchart TB
  W["Web Host"] -->|"注入 PostgreSQL 实例与可信身份"| L["Core · Gateway · Auth · Users"]
  D["Desktop Host"] -->|"注入 SQLite 实例与可信身份"| L
  L --> R["领域仓储<br/>权限、幂等、Run 与投递状态、事务边界"]
  R -->|"Kysely 类型化读写与事务"| B["@gugu/database<br/>实例装配、表类型、引擎原语"]
  B --> PG[("PostgreSQL")]
  B --> SQ[("SQLite")]
  M["共同逻辑迁移清单<br/>共享迁移主体与引擎专用步骤"] --> PG
  M --> SQ
```

Database 管理物理表和数据库约束。领域定义 IR、字段语义和业务事务。例如 Core 在一次事务内保存消息和登记 Run，Gateway 定义 IM 收件与确认，Auth 和 Users 保留各自的领域仓储。普通查询直接使用 Kysely。跨引擎差异通过薄适配处理，例如 PostgreSQL 行锁与 SQLite 写事务。

两端独立升级各自数据库。每项跨端变更共用一个编号、一份契约和验收条件，在清单中按引擎指定步骤。已有编号和校验记录保留。见 [Database 包](../../packages/database/README.md)。

### 跨会话收件箱

桌面 SQLite 和 Web Host PostgreSQL 都调用 [Core 投递策略](../../packages/agent-store/src/sessions/reports.ts)。宿主负责锁定目标、检查可投递性和启动普通任务。Core 验证同一所有者、原始派单与调用身份，按调用键重放，并对同来源、同目标的相同内容做十分钟去重。回报的内容去重额外限定发送运行。普通派单可排队、取消和跟踪，回报不再登记独立派单。

| 存储 | 负责的状态 |
| --- | --- |
| `agent_inbox_calls` | 来源会话、运行、轮次和工具调用组成幂等键。多次重试可以指向同一投递 |
| `agent_inbox_deliveries` | 每次实际投递一行。保存目标、历史消息、派单状态，或回报的收件箱 ID、到期时间和消费运行 |
| `agent_messages` | 展示消息和来源。回报的历史行带 `report:` 前缀，避免再次作为用户输入拼入模型历史 |
| `agent_inbox_messages` | [共享收件箱](../../packages/agent-store/src/subagent/inbox.ts)按原运行身份加密的消息、顺序和消费版本 |

普通任务沿用宿主运行准入。反向回报在同一事务写入历史、收件箱和投递关系，提交后通知调度器。原运行可在轮次边界批量消费。原运行完成后，由[后台调度](../../packages/agent-store/src/subagent/background-wait.ts)按首条回报到期时间唤醒空闲会话，持锁复查后写入带原运行标识的内部锚点。解密使用原身份，检查点与消费运行绑定在同一事务提交。重启扫描未消费记录，无关运行读不到这批回报。确认和取消依赖真实派单，回报 ID 不授予对原运行的控制权。

[迁移 0105](../../packages/database/src/migrations/0105_agent_inbox_deliveries.ts)将旧表的非重放行迁入投递表，将全部调用迁入调用表。复合外键核对重放指向，保留原消息和运行 ID。迁移在事务内删除旧表并更新历史结构指纹。升级不重投历史消息，不把既有排队任务追溯改判为回报。升级前应停止旧进程并备份，旧版不支持直接打开新库。

#### 原生会话的投递与恢复

桌面端由 [Agent Store](../../packages/agent-store/src/sessions/native-inbox.ts) 在事务内固定批次，[原生调度器](../../packages/external-agents/src/server/inbox.ts)复核绑定、工作区和原运行，按批次号去重。重启遇到已登记批次时核对消费状态，不重复派发。Web Host 不装配原生驱动。合并规则、等待和 IM 边界见[收件箱与恢复](../agent/15-AGENT-COLLABORATION.md#收件箱与恢复)。

[迁移 0106](../../packages/database/src/migrations/0106_native_inbox.ts) 仅调整桌面 SQLite 的投递与调用表，保留原投递、重放引用和消费关系，扩展原生归属与批次字段。历史原生请求仍按原键查询，不补发也不猜测旧任务的关联。PostgreSQL 无需原生账本。

服务依赖 `agent_session_tracking` 更新派发回执、`external_deliveries` 核对原生轮次与结果、`external_queue` 编辑和暂停用户输入及附件。它们与跨会话投递的生命周期不同，不能按投递完成统一删除。

### Subagent 状态端口归属

子 Agent 的契约、编排与端口声明归 `@gugu/agent`，SQL、方言与加密归 `@gugu/agent-store`，表结构与迁移在 `@gugu/database`。端口上的 `tx` 与连接是不透明泛型，不携带密钥，也不暴露数据库类型；「可加入外层事务」与「自持事务」分成不同接口，方言参数必须显式传递，运行时适配器探测留在实现侧。`@gugu/agent-store` 的[端口护栏](../../packages/agent-store/src/subagent/ports.ts)装配等待、锚点和清理端口。宿主在检查点事务内调用交付与收件箱端口，冲突时整体回滚。SQLite 由 [Core 准入适配器](../../packages/agent-store/src/run/sqlite/register.ts) 登记运行。PostgreSQL 使用宿主登记回调，检查点写入借用外层连接的 SQL 执行器。

| 端口声明（`@gugu/agent`） | 实现（`@gugu/agent-store`） | 事务形态 |
| --- | --- | --- |
| `subagent/state/delivery.ts` | `packages/agent-store/src/subagent/delivery-store.ts` | `commitTerminal`、`pruneConsumed`、`markConsumedBatch`、`setChildWait` 可加入外层事务；`admit`、`continueChildSession` 自持事务。`complete` 在 SQLite 开事务，在 PostgreSQL 直接更新。`repairTerminalDeliveries` 逐条修复 |
| `subagent/state/inbox.ts` | `packages/agent-store/src/subagent/inbox.ts` | `enqueueSession`、`enqueueReport`、`enqueueShell`、`enqueueBackgroundWait`、`consumeMessages`、`setInboxWait` 可加入外层事务；`send` 自持事务 |
| `subagent/state/background-wait.ts` | `packages/agent-store/src/subagent/background-wait.ts` | `registerBackgroundWait`、`claimBackgroundWait` 可加入外层事务；`dispatchBackgroundWait`、`flushBackgroundWaits` 自持事务 |
| `subagent/state/peer-wait.ts` | `packages/agent-store/src/subagent/peer-wait.ts` | `registerPeerWait` 可加入外层事务；`flushPeerWaits` 自持事务 |
| `subagent/state/wake-anchor.ts` | `packages/agent-store/src/subagent/wake-anchor.ts` | `writeBackgroundWakeAnchor` 可加入外层事务 |
| `subagent/state/retention.ts` | `packages/agent-store/src/subagent/retention.ts` | `cleanupSubagentSessions` 自持事务；PostgreSQL 保留策略另自建连接 |
| `subagent/ports.ts`（编排端口） | 由 `createSubagentService` 消费 | 编排层不持有事务，只调用端口 |

## IM 确认门

Desktop 与 Web Host 共用 [Gateway 交互生命周期](../../packages/gateway/src/runtime/interactions/lifecycle.ts)。文字入站经过作用域与消息类型校验后，由 [选项匹配器](../../packages/gateway/src/runtime/interactions/text-choice.ts) 按原卡顺序选择唯一动作。原生按钮已指定卡片与令牌，跳过数字匹配。两条路径均由 `submitImChoice` 在提交前检查授权，提交后核对会话和提示标识。凭据收集保持独立的私密通道。

| 层级 | 职责 |
| --- | --- |
| Gateway | 判断群内提及、候选歧义和动作可用性，处理重放、确认结果和回执，生成原生提示 |
| Desktop / SQLite | 通过连接、发起人及事件指纹查历史收据和候选卡，兑换单个令牌，核对运行并调用本机恢复服务 |
| Web Host / PostgreSQL | 在行锁内匹配并签发单个令牌，核对准入时间、原工具和运行归属，事务提交恢复记录 |
| 平台 | 将数字回执送回原聊天，或通过原生按钮协议应答。群内不回显参数 |

确认动作提交与平台反馈分开结算。重放收据优先于当前卡，反馈失败不重做已提交的动作。详细规范见 [Gateway](../../packages/gateway/README.md#im-确认投递)。

## 模型调用与可观测性

Desktop 与 Web Host 共用 Core Provider Runtime。现有运行时负责上下文渲染、协议适配、工具事件和流解析，宿主注入模型绑定与传输。

托管模型由宿主按账号与服务配置选择。自定义模型使用授权的凭据和传输端口。`packages/gateway` 负责 IM 消息收发。远程推理服务与计费系统独立部署，本仓库的 Web Host 启动流程不管理它们。

LoopScope 独立采集和查看 Run trace。开发 trace 与普通运行日志采用不同的数据保留边界，生产日志不记录 Prompt、聊天正文或凭据。见 [LoopScope 观测约定](../../agentskills/loopscope/SKILL.md)。

## 开发与验收

- Workspace 成员和依赖以 [pnpm-workspace.yaml](../../pnpm-workspace.yaml) 与锁文件为准。各 Host 按其开发入口构建和监听共享包。
- 新增模块先明确数据所有者、公开入口、调用方向和事务边界。协议改动同步检查 Web、Desktop 和测试消费者。
- 对共享行为优先使用同一组契约测试，并在宿主入口覆盖权限、错误映射和数据迁移。两种数据库的并发语义需分别验收。
- 按 [仓库开发约定](../../AGENTS.md) 选择领域技能、测试和发布流程。

## 双宿主模块边界

从 Web 的 `apps/web-host/src` 或桌面的 `apps/desktop/src/main` 进入。先按职责选择目录，再找领域。对应实现见[运行调用图](../agent/02-ARCHITECTURE.md)与[桌面进程边界](desktop/README.md)。

| 目录 | Web Host | Desktop |
| --- | --- | --- |
| `modules/` | HTTP、租约及 PostgreSQL 适配 | 本机业务与 SQLite 适配 |
| `startup/` | 认证、应用、Agent 与后台任务装配 | 账号生命周期与独立 Agent 模块 |
| `adapters/` | 服务端网络、缓存和存储 | IPC 和本机网络 |
| `workers/` | 后台任务调度、重启与逆序关闭 | 账号级维护定时器和停止信号 |
| `platform/` | 无对应模块 | 窗口、菜单与更新器 |

共有领域使用同名目录，如 `workspaces`、`terminals`、`scheduled-tasks`。公共规则优先进入 Core，平台能力通过端口注入。新增领域须在[边界检查](../../scripts/tests/host-boundaries.ts)登记。双端日志对照测试只允许加载指定的两个 Web 诊断适配器。

## 待实施的模块化设计

[ARCH-8 · 功能包与页面扩展](../prds/PRD-ARCH-8-功能模块化与页面扩展架构.md) 定义一次选入、分端构建的装配方式。[AGENT-11 · 桌面智能体](../prds/completed/%5B已完成%5DPRD-AGENT-11-Agent解耦与桌面智能体接入.md) 是首个试点，由桌面宿主装配 [@gugu/external-agents](../../packages/external-agents/README.md)。内置 Worker 通过宿主端口查询和投递外部会话。

桌面端按咕咕账号和客户端保存 [MCP 授权](../../packages/external-agents/README.md#为客户端启用咕咕-mcp)。开启后，[桌面宿主](../../apps/desktop/src/main/modules/external-agents/index.ts)为每轮投递单独建立 stdio MCP 连接。[工具目录](../../packages/external-agents/src/server/directory.ts)在发现和调用时核对授权标识、当前投递和会话版本。停用后旧连接失效，重新授权会生成新标识。仅桥接入口使用 `gugu_` 前缀。Web Host 共享内置会话契约，不加载桌面驱动。
