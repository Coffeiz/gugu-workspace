# Gugu 2.0 Agent 迁出与 Core 收敛方案

## 范围和依据

状态：待评审。本文是执行清单，不是已验收结论。

- **基线提交**：`1c396fd2b`（分支 `perf-2-resource-lifecycle`）。
- **适用版本**：当前工作区源码；共享包 `@gugu/agent`、`@gugu/subagent-store`、`@gugu/database`、`@gugu/core` 与两端宿主。
- **依据**：2027-01-01 对源码的静态盘点（文件清点、行数、`@gugu/agent`/`@gugu/subagent-store` 导入、`agent_*`/`interaction_*` 表引用与跨目录相对导入），本轮未运行构建与测试。各阶段开工前须按该阶段文件清单重新核对一次行数与引用。
- **前作**：[Gugu-2.0-Subagent-迁出方案.md](Gugu-2.0-Subagent-迁出方案.md) 已把 subagent 的 6 个 SQL 实现、端口护栏与服务装配迁到 `@gugu/subagent-store`（提交 `4216207ff`、`2e28a8668`、`c9f05fa3b`、`d4cfd32b1`、`1c396fd2b`），`packages/core/src/subagent/` 已删除。本文是其续作：把 core 里**剩下的 agent 相关内容**全部迁出。
- **交付边界**：
  - core 最终只保留业务域（项目、日历、笔记、画布、会话、IM、文件、终端、任务、记忆、知识库、偏好、同步等）及其域内实现与工具适配；
  - agent 运行时状态、交互确认、上下文源、宿主装配与 worker 协议迁到独立包；
  - 目标形态要能支撑未来「分布式独立 worker 不每次调用 core」。
- **排除项**：
  - 不改数据库 schema 与编号迁移（表结构仍由 `@gugu/database` 管理），不改对外可观察行为。
  - 不给 `@gugu/agent` 增加 `kysely`、`@gugu/database` 或 `@gugu/core` 依赖；它是全仓库唯一「数据库零依赖」的运行时包。
  - 不搬业务域本身（`projects`、`calendar`、`mind`、`sessions` 等仍归 core）；各业务域的 `X/agent-tools.ts` 工具适配随业务留 core，不搬进 agent 包。
  - 不做业务域拆包（如未来的 `@gugu/session-store`）与表结构按域切分，只在阶段 6 列候选。

## 现状和目标

### 现状盘点

基线 `1c396fd2b` 上 `packages/core/src` 共 **466 个文件、51227 行**，主要目录：

| 目录 | 行数 | 目录 | 行数 |
| --- | --- | --- | --- |
| `runtime/` | 8332 | `terminals/` | 1308 |
| `mind/` | 4618 | `rag/` | 1257 |
| `sessions/` | 4571 | `email/` | 1123 |
| `projects/` | 3815 | `workspace-sync/` | 975 |
| `im/` | 3710 | `workspaces/` | 952 |
| `calendar/` | 3659 | `contracts/` | 869 |
| `data-portability/` | 2126 | `skills/` | 772 |
| `memory/` | 1832 | `clients/` | 767 |
| `mcp/` | 1832 | `data/` | 738 |
| `tasks/` | 1811 | `files/` | 1398 |

已独立的共享包：`@gugu/agent` 35430 行、`@gugu/database` 10507 行、`@gugu/subagent-store` 1395 行（6 个 SQL 文件 + 端口护栏 + 服务/工具装配 + 附件传输落库 + 4 个随迁辅助函数）。

按「引用 `@gugu/agent`/`@gugu/subagent-store` 或读写 `agent_*`/`interaction_*` 表」统计，core 中与 agent 有关的文件分三类：

| 类别 | 内容 | 体量 | 去向 |
| --- | --- | --- | --- |
| **A. agent 自身运行时状态** | run 状态存储、交互确认存储、上下文源、桌面 agent 宿主装配、纯导出桶（见阶段 1–3） | 约 3.3k 行 | 迁出 core，进 `@gugu/agent-store` / `@gugu/agent-host` |
| **B. 业务域暴露给 agent 的工具/端口适配** | 各域 `X/agent-tools.ts`（mind 画布 695 + 笔记 352、calendar 573、projects 518、tasks 459、files 429、email 298、clients 273、search 248、workspaces 162、terminals 467、mcp 156、im reaction 49 等）与 `runtime/agent-tools-owner.ts` 309 | 约 5k 行 | **留业务域**；依赖方向是业务域 → `@gugu/agent` 工具契约，搬进 agent 包会造成反向依赖 |
| **C. 宿主装配与协议** | `runtime/worker.ts` 1514、`runtime/commands.ts` 621、`runtime/external-read.ts` 116、`runtime/chat-tools.ts` 8、`host/*` 转发桶 | 约 2.5k 行 | 进 `@gugu/agent-host`（新建）；`host/*` 中纯 agent 的导出桶最终删除 |

另外 `sessions/`（4571 行）与 `im/desktop-inbox.ts`（937 行）是「所有端都有的会话业务」，按边界归 core；其中一批 agent 交互子集（`decisions` 575、`approval` 178、`interaction-history` 218、`activity` 120、`tool-event-details` 75、`native-inbox` 199、`reports` 146 等）读写 `agent_sessions` 与 `interaction_prompts`，归属在阶段 2/5 先定表所有权再定去留。

### 已有的接缝与债务

已经成立：

1. `@gugu/agent` 数据库零依赖（`src/subagent`、`src/ports.ts` 中 `kysely`/`Database` 命中为 0），`@gugu/subagent-store` 是唯一持有 agent 表 SQL 的共享包，端口在 agent、实现在 store。
2. `@gugu/database` 只依赖 `kysely`，表类型与迁移已按域分文件（`src/shared/subagent-*.ts`、`agent-inbox.ts`）。
3. `@gugu/core/src/subagent/` 已删除；core 与宿主通过既有导出点（`@gugu/core/agent`、`@gugu/core/host/sessions` 等）转出 agent-store 的实现，外部导入路径未变。

必须先付的债务（阶段 0 要落账）：

- **`@gugu/subagent-store` 跨表访问**：SQL 触到约 20 张表，只有 `agent_subagent_*`、`agent_inbox_*`、`agent_peer_waits` 等约 6 张是自有的；跨域 8 张：`agent_sessions`(23 处)、`agent_messages`(8)、`agent_run_checkpoints`(7)、`agent_run_dispatch`(3)、`interaction_prompts`(3)、`chat_attachments`(3)、`agent_run_controls`(2)、`user_bots`/`desktop_im_sessions`/`gugu_im_inbound_receipts`(各 1–2)。
- **可传 `tx` 的端口面**：6 个 SQL 文件里 19 个函数把 `tx` 当首参（「可传外层事务」），7 处自持 `db.transaction()`。传 `tx` 的入口无法跨进程远程化，是分布式 worker 的主要改造面。
- **表所有权冲突**：`agent_sessions` 由会话域与 agent 状态都不加限定地写；`interaction_prompts` 由 `sessions/interaction-history.ts` 与 `runtime/interaction-sqlite-*` 同时读写。

### 目标

- core 中不再有 agent 运行时实现、agent 表 SQL（业务域内的工具适配除外），也不再从 core 导出 agent 实现。
- `@gugu/agent` 保持数据库零依赖；agent 状态 SQL 归 `@gugu/agent-store`；宿主装配与 worker 协议归 `@gugu/agent-host`；业务域归 `@gugu/core`。
- 宿主与未来的独立 worker 只依赖 `@gugu/agent`（契约/编排）、`@gugu/agent-store`（自有状态）、`@gugu/agent-host`（装配），需要业务事实时调用业务域命令，不再依赖单体 core 的内部 SQL。

### 最终架构

```mermaid
flowchart TB
    subgraph Hosts["宿主进程"]
        D["apps/desktop<br/>SQLite 单进程"]
        W["apps/web-host<br/>PostgreSQL 多实例"]
        WK["未来独立 worker<br/>仅 agent + agent-store + 契约"]
    end
    subgraph HostPkg["@gugu/agent-host（阶段 3 新建，装配与协议，无 SQL）"]
        H1["worker.ts · commands.ts<br/>external-read · chat-tools"]
        H2["agent-tools-owner · agent-tools-index<br/>agent-index · scenes-index"]
        H3["desktop/ agent 宿主装配<br/>desktop-agent-* · continuation · greeting · loopscope"]
    end
    subgraph Store["@gugu/agent-store（阶段 1–2 扩建，持有 agent 状态 SQL）"]
        S1["subagent/*<br/>现 @gugu/subagent-store"]
        S2["run/*<br/>run-sqlite-* · run-chat-receipt"]
        S3["interaction/*<br/>interaction-sqlite-* · secret-cancel"]
        S4["context/*<br/>context-sqlite-*"]
    end
    subgraph Core["@gugu/core（业务域 + 域内工具适配）"]
        C1["projects · calendar · mind（笔记/画布）· files"]
        C2["sessions · im · tasks · terminals · memory · knowledge · preferences"]
        C3["X/agent-tools.ts<br/>业务域 → @gugu/agent 契约"]
    end
    subgraph Base["共享基础"]
        A["@gugu/agent<br/>契约 · 端口声明 · 编排 · 工具定义（数据库零依赖）"]
        DB["@gugu/database<br/>schema · 表类型 · 迁移（只依赖 kysely）"]
    end
    D --> HostPkg
    W --> HostPkg
    WK -.->|"远程命令（阶段 6）"| HostPkg
    HostPkg --> Core
    HostPkg --> Store
    Store --> A
    Store --> DB
    Core -->|"仅类型与契约"| A
    Core --> DB
    Core -.->|"阶段 4 前过渡性 re-export，之后为 0"| Store
    C3 -->|"工具契约"| A
```

依赖方向规则（阶段 4 结束后必须成立）：

| 包 | 允许依赖 | 不得依赖 | 持有 SQL |
| --- | --- | --- | --- |
| `@gugu/agent` | `business-contracts`、`model-gateway` 等纯逻辑包 | `kysely`、`@gugu/database`、`@gugu/agent-store`、`@gugu/core` | 否 |
| `@gugu/database` | `kysely` | 其他 `@gugu/*` | 仅迁移 |
| `@gugu/agent-store` | `@gugu/agent`、`@gugu/database`、`@gugu/model-gateway`、`kysely` | `@gugu/core`、`@gugu/agent-host` | 是（agent 状态表） |
| `@gugu/core` | `@gugu/agent`（仅契约）、`@gugu/database`、共享基础包 | `@gugu/agent-store`（阶段 4 后）、`@gugu/agent-host`、apps | 是（业务表） |
| `@gugu/agent-host` | `@gugu/agent`、`@gugu/agent-store`、`@gugu/core`、`@gugu/database` | apps | 否（或仅装配期查询，须阶段 0 标注） |
| `apps/desktop`、`apps/web-host` | 上述共享包 | 跨宿主依赖 | — |

数据所有权：`agent_*`、`interaction_*`、`agent_inbox_*`、`agent_subagent_*` 表归 `@gugu/agent-store`；`projects`、`calendar`、`notes`、`canvas`、`chat_attachments`、`agent_messages` 等业务表归 `@gugu/core`（`agent_sessions`、`agent_messages` 需阶段 0 裁定为共享或归属单侧，见阶段 0）。跨域事务只在同域内；跨域改为端口/命令（阶段 6）。

### 目标目录

| 目标目录 | 目标包 | 职责 | 来源（现状） |
| --- | --- | --- | --- |
| `packages/agent/src/` | `@gugu/agent` | 契约、模型、端口声明、编排、工具定义、纯函数 | 不变 |
| `packages/database/src/` | `@gugu/database` | schema、表类型、迁移、引擎原语 | 不变 |
| `packages/agent-store/src/` | `@gugu/agent-store` | `subagent/`（现 subagent-store 全部文件）、`run/`、`interaction/`、`context/`：agent 状态 SQL、方言、加密、端口实现与护栏 | 现 `packages/subagent-store/src/*` 迁入 `subagent/`；`core/src/runtime/{run-sqlite-*,run-chat-receipt,interaction-sqlite-*,interaction-secret-cancel,context-sqlite-*}` 迁入 |
| `packages/agent-host/src/` | `@gugu/agent-host` | worker 协议与命令分发、工具 owner/索引、agent 导出桶、桌面 agent 宿主装配 | `core/src/runtime/{worker,commands,external-read,chat-tools,agent-tools-owner,agent-tools-index,agent-index,scenes-index}.ts`、`desktop-{agent-*,continuation,greeting,manual-compaction,loopscope*}.ts`；`core/src/host/{run,context,scenes,memory,tools}.ts` 中 agent 部分 |
| `packages/core/src/` | `@gugu/core` | 业务域实现与域内工具适配：`projects/`、`calendar/`、`mind/`、`sessions/`、`im/`、`files/`、`tasks/`、`terminals/`、`memory/`、`rag/`、`mcp/`、`knowledge/`、`skills/`、`workspaces/`、`preferences/`、`data/`、`search/`、`email/`、`clients/`、`host/`（业务域桶） | 保留；删除 `runtime/` 中 agent 条目，`runtime/` 只剩宿主适配（`desktop-shell`、`desktop-*` 非 agent 项、`local.ts`、`cloud-image-frames.ts`） |
| `apps/desktop/src/`、`apps/web-host/src/` | — | 宿主启动、业务路由、数据库连接 | 改为直接依赖 `@gugu/agent`、`@gugu/agent-store`、`@gugu/agent-host`、`@gugu/core` |

### 迁移包（本方案涉及）

| 迁移包 | 动作 | 说明 |
| --- | --- | --- |
| `@gugu/agent-store`（目录 `packages/agent-store`） | **新建**（由 `@gugu/subagent-store` 扩建改名） | 唯一持有 agent 状态 SQL 的包。`subagent/` 承接现有 6 个 SQL 与端口护栏，`run/`/`interaction/`/`context/` 承接阶段 1–2。依赖 `@gugu/agent`、`@gugu/database`、`@gugu/model-gateway`、`kysely`。决策项：也可保留 `@gugu/subagent-store` 不变、另建 `@gugu/agent-store` 并从 subagent-store 转出；推荐前者（一张表归属一个包，避免两个 store 包跨表） |
| `@gugu/agent-host`（目录 `packages/agent-host`） | **新建** | 宿主装配与 worker 协议。依赖 `@gugu/agent`、`@gugu/agent-store`、`@gugu/core`。为未来独立 worker 的进程入口预留同一包 |
| `@gugu/agent` | 不变 | 只接收从 core 抽出的纯函数/端口契约（如有），不新增数据库依赖 |
| `@gugu/core` | 收缩 | 删除 agent 运行时实现与导出桶；业务域与域工具适配保留 |
| `@gugu/database` | 不变 | 不改 schema/迁移；如需登记表所有权，只在文档与类型注释 |

## 迁移步骤

每步独立可回滚；未完成前保留 core 侧原实现与 re-export，调用方导入路径不变。

### 阶段 0：所有权与端口清单（不改代码）

- [ ] **AGT-0-1 表归属账本**。在本文末尾附录登记：
  - 全部 `agent_*`、`interaction_*`、`agent_inbox_*`、`agent_subagent_*` 表的归属包，尤其 `agent_sessions`、`agent_messages`、`interaction_prompts`、`chat_attachments` 四张跨域表；
  - 现有 `@gugu/subagent-store` 的 8 张跨域表访问点（`agent_sessions` 23、`agent_messages` 8、`agent_run_checkpoints` 7、`agent_run_dispatch` 3、`interaction_prompts` 3、`chat_attachments` 3、`agent_run_controls` 2、其余 3 张）逐条标注「保留同域」「改端口」「改命令」；
  - 阶段 1–3 各文件读写的表。
- [ ] **AGT-0-2 端口形态账本**。把 19 个 `tx` 首参（subagent）与阶段 1–2 新增的 `tx` 用法逐条标为「同进程可传 tx」「自持事务可远程」「需改为粗粒度命令」；这是阶段 6 分布式 worker 的输入。
- [ ] **AGT-0-3 归属待定项裁定**。`desktop-greeting`、`desktop-manual-compaction`、`desktop-loopscope*`、`external-read` 是否算 agent 内容；`sessions/` 中 agent 交互子集（`decisions`、`approval`、`interaction-history`、`activity`、`tool-event-details`、`native-inbox`、`reports`）去留；`memory`/`rag`/`mcp`/`skills`/`knowledge` 按「存储留业务、工具适配随域」原则逐文件标注。
- [ ] **AGT-0-4 基线记录**。记录基线提交与测试基线（core 基线 10 文件 119 passed | 1 skipped、快速层 273 文件 2915 passed | 1 skipped、agent 44 passed、web-host store 7 passed | 3 skipped、`check:shared-ts` 23 包、`test:boundaries` 1556 文件）与三条不变量（`tx` 首参 19、`transaction()` 7、`!sessionBackend` 9）。

### 阶段 1：run 状态存储迁到 `@gugu/agent-store`

- [ ] **AGT-1-1 建包与搬迁**。若采纳改名为 `@gugu/agent-store`：`git mv packages/subagent-store packages/agent-store`，把现有 `src/*` 放入 `src/subagent/`，同步 core 依赖、`pnpm-workspace.yaml`、锁文件、`packages/core/scripts/build.ts` 与两端 `scripts/dev.ts` 包清单（现为 `subagent-store`）、文档与元数据硬链。同时新建 `src/run/`。
  - 目标目录：`packages/agent-store/src/run/`
  - 迁入文件：`run-sqlite-store.ts`(428)、`run-sqlite-recovery.ts`(310)、`run-sqlite-admission.ts`(304)、`run-sqlite-history.ts`(132)、`run-sqlite-coordination.ts`(131)、`run-sqlite-runtime.ts`(110)、`run-sqlite-retention.ts`(98)、`run-sqlite-events.ts`(71)、`run-sqlite-secret.ts`(20)、`run-chat-receipt.ts`(44)，合计约 1.65k 行。
  - 前置条件：阶段 0 完成；`AGENT-STORE` 的表归属账本已确认 `agent_run_*`、`agent_sessions`、`agent_messages` 的写入方。
  - 跨域点（逐个处理，方法与 subagent 轮次相同：纯 SQL/契约助手随迁，业务域函数走端口/回调注入）：
    - `run-sqlite-admission` → `sessions/desktop-references`、`sessions/list`、`attachments/desktop-store`、`contracts/desktop`、`@gugu/subagent-store`；
    - `run-sqlite-store` → `sessions/{pending-queue,reports,tracking,workspace-change}`、`attachments`；
    - `run-sqlite-history` → `rag`（`rebuild-worker`/历史索引）；
    - `run-sqlite-events` → `sessions/activity`。
  - 兼容范围：core 原路径保留 re-export（`host/run.ts` 等导出面不变），宿主导入暂不变更。
  - 旧实现移除条件：core 内 `run-sqlite-*` 只剩 re-export（阶段 4 统一摘除）。
- [ ] **AGT-1-2 跨域读写收口**。为 AGT-1-1 列出的每个跨域点写清「留在哪个包、如何注入」；凡是 `agent_sessions`/`agent_messages` 写入，标注是「agent-store 拥有」还是「会话域拥有、agent-store 通过端口写」。
- [ ] **AGT-1-3 护栏与不变量**。在新包内保留 `ports.ts` 的 8 条状态端口断言与 `service.ts` 的 2 条编排端口断言；`run/` 新增的实现同样补端口护栏。核对 `tx` 首参、`transaction()`、`!sessionBackend` 三项计数不减少。
- [ ] **AGT-1-4 验证与提交**：新包 build/typecheck；core、web-host、desktop typecheck；core 基线 10 文件与快速层；agent 自带测试；`check:shared-ts`、`test:boundaries`；单独提交、不推送。

### 阶段 2：交互确认与上下文源迁到 `@gugu/agent-store`

- [ ] **AGT-2-1 交互确认存储**。目标目录 `packages/agent-store/src/interaction/`。
  - 迁入文件：`interaction-sqlite-confirmation.ts`(272)、`interaction-sqlite-consume.ts`(218)、`interaction-sqlite-activate.ts`(77)、`interaction-sqlite-credential.ts`(44)、`interaction-sqlite-projection.ts`(27)、`interaction-secret-cancel.ts`(31)，约 670 行。
  - 前置条件：AGT-1-1 完成；阶段 0 已裁定 `interaction_prompts`、`interaction_actions`、`agent_interaction_bindings` 的归属（当前 `sessions/interaction-history.ts` 与 `runtime/interaction-sqlite-*` 双向读写）。
  - 跨域点：`clients`、`mind`、`tasks`（confirmation）、`mcp`（consume/credential）、`sessions/interaction-history`（projection）。
- [ ] **AGT-2-2 上下文源**。目标目录 `packages/agent-store/src/context/`。迁入 `context-sqlite-source.ts`(224)、`context-sqlite-overview.ts`(130)，约 354 行。跨域点：`sessions/{list,desktop-references}`、`projects`、`preferences`。
- [ ] **AGT-2-3 导出面与宿主不变**。core 原路径保留 re-export；`packages/core/package.json` 依赖指向新包；构建与 dev 包清单同步。
- [ ] **AGT-2-4 验证与提交**（同 AGT-1-4 清单）。

### 阶段 3：新建 `@gugu/agent-host` 承接装配与协议

- [ ] **AGT-3-1 建包**。新建 `packages/agent-host`（`@gugu/agent-host`），依赖 `@gugu/agent`、`@gugu/agent-store`、`@gugu/core`、`@gugu/database`；`exports` 用 `./*`（同 agent 约定）；`tsconfig`、`README`、`pnpm-workspace.yaml`、锁文件、构建/dev 清单登记。
- [ ] **AGT-3-2 迁入协议与装配**。目标目录 `packages/agent-host/src/`：
  - 协议与入口：`worker.ts`(1514)、`commands.ts`(621)、`external-read.ts`(116)、`chat-tools.ts`(8)；
  - 工具与导出桶：`agent-tools-owner.ts`(309)、`agent-tools-index.ts`(110)、`agent-index.ts`(124)、`scenes-index.ts`(6)；
  - 桌面 agent 宿主装配：`desktop-agent-events.ts`(128)、`desktop-agent-port.ts`(44)、`desktop-agent-usage.ts`(76)、`desktop-continuation.ts`(104)、`desktop-greeting.ts`(72)、`desktop-manual-compaction.ts`(140)、`desktop-loopscope.ts`(139)、`desktop-loopscope-worker.ts`(55)（`greeting`/`manual-compaction`/`loopscope` 归属以 AGT-0-3 裁定为准）。
  - 前置条件：阶段 1、2 完成；`@gugu/agent-store` 可提供给宿主装配的端口实例。
  - 跨域点：`worker.ts` 依赖 20 个业务目录（mind、sessions、clients、tasks、skills、search、memory、im、notifications、contracts、attachments、rag、shared、data、undo、calendar、mcp、preferences、data-portability、workspace-sync、projects、onboarding）；这些是**合法方向**（agent-host → core），迁移时只改导入到 `@gugu/core/...` 公开子路径，不得引入绕过 core 公开接口的深路径。
  - 兼容范围：core 的 `runtime/` 与 `host/*` 导出桶保留到阶段 4。
- [ ] **AGT-3-3 宿主切换**。`apps/desktop`、`apps/web-host` 的 agent 装配与协议入口改为依赖 `@gugu/agent-host`（连同已在 `@gugu/agent`/`@gugu/agent-store` 的导入），逐文件核对导入清单。
- [ ] **AGT-3-4 验证与提交**（同 AGT-1-4 清单，另加 web-host `store.postgres.test.ts` 与 desktop 的 `session-decisions`/`native-inbox` 等代理路径用例）。

### 阶段 4：删除 core 的 agent 实现与导出桶

- [ ] **AGT-4-1 摘除 core re-export**。删除 `core/src/runtime/{run-sqlite-*,interaction-sqlite-*,interaction-secret-cancel,context-sqlite-*,agent-*,scenes-index,worker,commands,external-read,chat-tools}.ts` 的本地实现与导出桶，`host/{run,context,scenes,memory,tools}.ts` 中的 agent 导出改由 `@gugu/agent`/`@gugu/agent-store`/`@gugu/agent-host` 直接提供。
  - 前置条件：阶段 1–3 完成且宿主全部切换；`packages/core/package.json` 中 `./agent` 等子路径的调用方清单已核对（桌面 `run/{subagent-runtime,session-runs,runner}.ts`、web-host `startup/agent.ts`、`run/{store,lifecycle,reconstruct}.ts` 与两端测试）。
  - 旧实现移除条件：`packages/core/src/runtime/` 只剩宿主适配（`desktop-shell.ts`、`desktop-*` 非 agent 项、`local.ts`、`cloud-image-frames.ts`）；core 导出面中不再有 agent 运行时实现（`sessions/activity.ts` 等业务文件的 re-export 按 AGT-0-3 保留或移走）。
- [ ] **AGT-4-2 core 依赖收口**。`packages/core/package.json` 去掉对 `@gugu/agent-store` 的静态依赖（`sessions/{reports,native-inbox,interaction-history,session-tools,activity}` 等对 agent-store 的调用改由宿主注入端口实现）；`@gugu/core` 只依赖 `@gugu/agent`（契约/类型）、`@gugu/database` 与业务基础包。
  - 依赖方向核对：`core` 不得依赖 `@gugu/agent-host`；`agent-store` 不得依赖 `core`；`agent` 不得依赖数据库或 core。
- [ ] **AGT-4-3 文档与元数据同步**：`docs/architecture/README.md`（包表、数据表说明、端口归属表）、`docs/agent/{01-OVERVIEW,13-SUBAGENT,15-AGENT-COLLABORATION}.md` 及 `en/` 对应页、`docs/testing/metadata/runtime-packages-core.json` 的 `productionEntry`。
- [ ] **AGT-4-4 验证与提交**（同 AGT-1-4 清单）。

### 阶段 5：会话交互子集与能力域边界（评估后决定）

- [ ] **AGT-5-1 `sessions/` 中 agent 交互子集**。依据 AGT-0-1/AGT-0-3 的裁定，把 `decisions`、`approval`、`interaction-history`、`activity`、`tool-event-details`、`native-inbox`、`reports` 中纯 agent 交互/投递部分迁到 `@gugu/agent-store`，会话域只保留业务读端（会话列表、历史、标题、置顶、删除、模型设置等）。若裁定留 core，则仅把它们改写为走 `@gugu/agent-store` 端口，不迁文件。
- [ ] **AGT-5-2 能力域边界**。对 `memory/`、`rag/`、`mcp/`、`skills/`、`knowledge/` 按「存储与检索留业务域，agent 侧只留工具定义/端口」逐文件标注：业务数据表与索引留在 core；`agent-tools.ts`、`agent-*-tools.ts` 按依赖方向判断是否随业务留 core（当前均只依赖 `@gugu/agent` 契约与本域）。
- [ ] **AGT-5-3 工具适配归属复核**。确认 `X/agent-tools.ts`（约 5k 行）全部满足「仅依赖 `@gugu/agent` 契约 + 本域实现」，不以「带 agent 名字」误搬。

### 阶段 6：远期——业务域拆包与分布式 worker 就绪

- [ ] **AGT-6-1 表结构按域所有权收口**。把 `agent_sessions`、`agent_messages`、`interaction_prompts`、`chat_attachments` 等跨域表的读写按 AGT-0-1/AGT-0-2 账本改为单侧所有权或显式命令。
- [ ] **AGT-6-2 传 `tx` 端口收窄**。19 个 `tx` 首参端口与 run/interaction store 的 `tx` 用法：能自持事务的改为自持；必须跨域原子性的改为粗粒度命令或 outbox，确保独立 worker 与 core 分进程后仍可调用。
- [ ] **AGT-6-3 独立 worker 入口**。以 `@gugu/agent-host` 为进程入口，worker 只依赖 `@gugu/agent`、`@gugu/agent-store`、`@gugu/agent-host` 与契约包，通过 `@gugu/core` 暴露的业务命令获取权威事实，不持有 core 内部 SQL。
- [ ] **AGT-6-4 业务域继续拆包（候选，不在本方案实施）**：`sessions`（`@gugu/session-store` 候选，32 文件 4571 行 319 处 `sql` 模板，约 22 个文件只依赖契约与 schema，约 10 个文件跨 `preferences`/`rag`/`runtime`/`workspaces`/`im`/`tasks`/`attachments`/`contracts/desktop`）、`projects`、`calendar`、`mind`、`im`、`tasks` 等各按自己的依赖边界另行立项。

## 风险和回退

- **跨表事务无法远程化**：19 个 `tx` 首参端口与跨域 8 张表的直接写入，在 worker 独立后不成立；阶段 0 的账本是硬前置，没有它阶段 1–4 迁完仍需回改。回退方式：每阶段保留 core 侧 re-export，回退只需还原导入路径与包名（与 subagent 轮次同）。
- **表所有权冲突**：`agent_sessions`、`interaction_prompts` 同时被会话域与 store 读写；先定所有权再迁文件，禁止在阶段 1/2 迁文件时擅自改 SQL 语义或加表。
- **`@gugu/core` 导出面的外部调用方**：`./agent`、`./host/sessions`、`./host/run`、`./agent-sessions` 等被桌面、Web Host 与测试直接导入；阶段 4 摘除前须逐个列出调用方并切到新包，避免隐藏断链。阶段 4 之外不改导出面。
- **包改名回退**：`@gugu/subagent-store` → `@gugu/agent-store` 涉及工作区、锁文件、构建/dev 包清单、hosts 导入与文档硬链；如阶段 1 决定不改名，则单独建 `@gugu/agent-store` 并从 subagent-store 转出，需评估两包跨表（`agent_sessions` 等）的双写风险。
- **不变量保持不变**：不新增/修改 migration、不改表结构；`@gugu/agent` 侧 `kysely`/`Database` 命中保持 0；`!sessionBackend` 早退与 `complete` 的后端分支保持原样。
- **并行会话冲突**：仓库存在并行会话未提交改动（`packages/agent/src/scenes/*`、`packages/core/src/tasks/scene-tools.ts`、两端 `scheduled-tasks` 等），每阶段提交只暂存本阶段文件，不用 `git add -A`。

## 验证和结论

### 每阶段必跑

- 新包 build/typecheck（`corepack pnpm --filter @gugu/agent-store build` / `@gugu/agent-host build`）；`corepack pnpm --filter @gugu/core typecheck`、`corepack pnpm --filter @gugu/core build`。
- `packages/core` 的 `tsconfig.tests.json`、`apps/web-host` 的 `tsconfig.json`、`apps/desktop` 的 `tsconfig.json` 类型检查（直接跑 `tsc -p`，绕过 `pretypecheck` 重建共享包）。
- core 基线 10 用例（判据：10 文件通过、119 passed | 1 skipped）：`tests/agent/subagent/{delivery-store,searcher}.test.ts`、`tests/agent/run/{sqlite-run-store,sqlite-session-ownership}.test.ts`、`tests/agent/sessions/session-tools.test.ts`、`tests/agent/context/fragment-plan.test.ts`、`tests/im/{desktop-inbox,run-delivery}.test.ts`、`tests/runtime/{background-shell,desktop-data-export}.test.ts`。
- core 快速层 `node scripts/run-tests.ts unit`（基线 273 文件、2915 passed | 1 skipped）。
- `packages/agent` 自带测试 `node --test tests/*.test.ts`（基线 44 passed）。
- web-host 单文件 `tests/agent/run/store.postgres.test.ts`（基线 7 passed | 3 skipped，PG 用例需隔离环境变量才执行）。
- 静态检查：`cloudpack pnpm check:shared-ts`（基线 23 包）、`corepack pnpm test:boundaries`（基线 1556 文件）、`corepack pnpm test:metadata`（当前受并行会话未跟踪用例影响，记录差异归属）。
- 不变量：6 个 SQL 文件 `tx` 首参 19、`transaction()` 7、`!sessionBackend` 9；`@gugu/agent/src/subagent` 与 `src/ports.ts` 中 `kysely`/`Database` 命中 0；阶段 4 后 `packages/core/package.json` 不含 `@gugu/agent-store`。

### 未覆盖范围

- `test:postgres`、web-host 全量、`test:integration` 需要隔离 PostgreSQL/Redis 环境变量，本机未跑。
- 真实平台验收（桌面 SQLite 与 Web Host PostgreSQL：委派 → 后台等待 → 回报 → 续聊；IM 私聊与群聊主人身份）未做。
- 桌面 sidecar 打包（`prepare:sidecar`）与 Windows SEA 未实跑，只做构建包清单核对（`packages/core/scripts/build.ts` 与两端 `scripts/dev.ts` 已登记新包）。
- 分布式部署（独立 worker 与 core 分进程、跨域命令/outbox）属于阶段 6，本方案不提供其验收。

### 结论

本方案只定义边界、目标目录与阶段清单；在阶段 0 的表/端口账本与各阶段验收完成前，不判定任何阶段完成，也不把 agent 相关内容视为已全部迁出 core。
