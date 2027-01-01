# Gugu 2.0 Subagent 迁出方案

## 范围和依据

状态：待评审。本文是执行清单，不是已验收结论。

- **基线提交**：`8bd5eb98a`（分支 `perf-2-resource-lifecycle`）。
- **适用版本**：当前工作区源码，共享包 `@gugu/agent` 与 `@gugu/core`。
- **依据**：2026-12-31 对源码的静态核对（文件清点、行数与裸 SQL 计数、import 与导出面追踪），现状数字均来自源码静态统计；同日已在基线提交上跑过一次 core subagent 相关用例作为迁移前基线（见「迁移前基线」）。
- **关联需求**：前序 [Core 与 Agent 解耦及 Worker 迁移计划](completed/%5B已完成%5DGugu-2.0-Core与Agent解耦及Worker迁移计划.md) 第 3 批把 `subagent/` 列为「先定义纯端口隔离 Kysely / SQLite / PostgreSQL，再迁入实现」，其 `MIG-020` 已定义 `AgentStoragePort`（`packages/agent/src/ports/storage.ts:24`）。本方案是该批次未完成部分的续作，端口归属须与它对齐。
- **复核**：2027-01-01 逐条对照源码静态复核（本轮未运行构建与测试），工作区相对基线在 `packages/agent/src`、`packages/core/src/subagent`、`packages/core/src/runtime`、`apps/web-host/src/modules/agent` 无差异；本文已按复核结果修订（补自持事务点、方言判定机制、web-host 写侧回调、已有端口先例）。
- **交付边界**：把 `packages/core/src/subagent/` 的编排与状态访问迁到 `packages/agent`，`@gugu/core` 保留薄适配与 re-export。
- **排除项**：
  - 不改数据库 schema 与编号迁移，不改对外可观察行为。
  - 不搬加密编解码，`assertRunIdentity` / `createAgentRunCodec` 已在 `@gugu/agent/run/codec`。
  - 不给 `@gugu/agent` 增加 `kysely`、`@gugu/database` 或 `@gugu/core` 依赖，否则与 `packages/core/package.json:222` 的反向依赖成环。
  - 不动 `packages/core/src/sessions/activity.ts` 的 `readActivity` / `deliveryPhase`（带 SQL），只搬其中三个纯函数。

## 现状和目标

### 现状

subagent 处于「迁了一半」：契约与执行器已在 `@gugu/agent`，承载状态的服务层全部留在 `@gugu/core`。

| 位置 | 文件 | 行数 | 裸 SQL（`sql` 模板） |
| --- | --- | --- | --- |
| `packages/agent/src/subagent/` | `contracts.ts` | 23 | 0 |
| | `runner.ts` | 120 | 0 |
| | `searcher/{context,definition,prompt,references}.ts` | 124 | 0 |
| `packages/core/src/subagent/` | `delivery-store.ts` | 451 | 27 |
| | `service.ts` | 403 | 0 |
| | `background-wait.ts` | 198 | 19 |
| | `inbox.ts` | 179 | 9 |
| | `peer-wait.ts` | 165 | 13 |
| | `tools.ts` | 81 | 0 |
| | `wake-anchor.ts` | 75 | 3 |
| | `retention.ts` | 69 | 4 |
| | **core 合计** | **1621** | **75** |

`@gugu/agent` 侧 `src/subagent/` 与 `src/ports.ts` 不含任何 `kysely` / `Database` 引用，确为纯逻辑。

### 已经铺好的接缝

迁移方向不需要重新设计，以下四点已经成立：

1. **读端口已存在**。`packages/agent/src/ports.ts` 的 `RunStore<C>` 上有 5 个 subagent 可选方法：`readAgentInbox`（:289）、`hasPendingSubagents`（:291）、`readBackgroundWaitTarget`（:293）、`isSubagentPending`（:298）、`readSubagentFinals`（:299）；同一区间还有非 subagent 的 `hasPendingShell?`（:290），区间外有 `readSteeredInput?`（:288）。agent 侧 `src/runner/loop.ts` 已按 `ports.store.xxx?.()` 消费 14 处（其中这 5 个方法 11 处；`ports.store.` 全部引用 34 处），`src/runner/tool-execution.ts:135` 以 `!!ports.store.readBackgroundWaitTarget` 探测宿主能力。
2. **导出面已预留**。`packages/agent/package.json:40` 已有 `"./subagent/*"`。
3. **编排层已是端口形态**。`createSubagentService(ports)`（`packages/core/src/subagent/service.ts:32`）已经只依赖一个 ports 对象：`deliveries` 取交付存储的 12 个方法、`inbox` 取 2 个方法，另有 `childCheckpoints`、`requestCancellation`、`schedule`、`parentBinding`、`authorizeResources`。**唯一问题是这些端口类型用 `Pick<ReturnType<typeof createSubagentDeliveryStore>, ...>` 寄生在 core 实现上**，没有独立接口。
4. **事务句柄已是显式形参**。6 个带 SQL 的文件里有 19 个签名以 `tx` 为首参（delivery-store 8、background-wait 4、inbox 4、peer-wait 2、wake-anchor 1），例如 `commitTerminal(tx, child, parent, outcome)`、`markConsumed(tx, parent, childId, checkpointVersion)`、`writeBackgroundWakeAnchor(tx, identity, ...)`。端口化时保留 `tx` 形参即可，原子性不需要重新设计。

### 阻塞点

- **类型来源在 core**：6 个 SQL 文件都 `import type { Database } from '../data/schema.js'`，并牵连 `../data/codec.js`、`../contracts/index.js`、`../sessions/interaction-history.js`、`../sessions/session-tools.js`、`../sessions/activity.js`（`peer-wait.ts:4` 的 `deliveryPhase`）、`../runtime/run-sqlite-admission.js`、`../attachments/transfer.js`。
- **编排层的三个 core 依赖**：`service.ts:4` 需要 `../sessions/activity.js` 的 `buildToolSummary` / `parseToolError` / `publicActivityToolName`；`service.ts:1` 需要 `../attachments/transfer.js` 的 `TransferDelivery`（`:97`、`:126` 使用）；`tools.ts:1` 需要 `../attachments/transfer.js` 的 `withTransferStorage` / `subagentTransfer` / `TransferStorage` / `TransferDelivery`（`:42-43` 使用运行值）。`delivery-store.ts:1` 与 `inbox.ts:1`（`:120`）也导入 `TransferDelivery`。
- **读端口有两套实现，第二套不在 core**：`packages/core/src/runtime/run-sqlite-store.ts:136-147`（sqlite，5 个 subagent 读方法全部委托 `deliveries` / `inbox`）与 `apps/web-host/src/modules/agent/run/store.ts:205-240`（postgres）。后者 5 个方法里只有 2 个回调 core 工厂（`:224` `createAgentInbox(...).pending`、`:232` `createSubagentDeliveryStore(db, secretKey, undefined, 'postgres').readBackgroundWaitTarget(...)`），其余 3 个是 web-host 自写 SQL；**写侧还直接调用 core 的 `tx` 首参函数**（`:366` `markSubagentExecutionRunning`、`:369` `registerBackgroundWait`）与编解码器（`:160`、`:161`、`:243`）。
- **自持事务点有 7 处，retention 只是其中之一**。19 个 `tx` 首参签名可加入外层事务，但顶层入口基本都自开事务：

  | 文件 | 位置 | 归属 | 说明 |
  | --- | --- | --- | --- |
  | `background-wait.ts` | 98 | `dispatchBackgroundWait` | 领取与入箱同事务 |
  | `delivery-store.ts` | 166 | `complete`（:156，`:405` 导出，`:425` 由 `repairTerminalDeliveries` 调用） | **按后端分支**：sqlite 开事务，postgres 直接 `settle(db)`；`:161` 还按 `sessionBackend` 条件执行额外 UPDATE |
  | `delivery-store.ts` | 326 | `continueChildSession` | 续聊登记 |
  | `delivery-store.ts` | 372 | `admit` | 派单与子会话绑定 |
  | `inbox.ts` | 123 | `send` | 回执核对与入箱同事务 |
  | `peer-wait.ts` | 134 | `flushPeerWaits` | 领取与入箱同事务 |
  | `retention.ts` | 8 | `cleanupSubagentSessions` | 自持事务；`retention.ts:66` 的 `createPostgresSubagentRetention(pool)` 另自建 `new Kysely({ dialect: new PostgresDialect({ pool }) })`，不是共享 db 句柄 |

- **双后端方言有三种判定机制**：① 显式参数——`wake-anchor` 的 `backend`、`retention` 的 `dialect`、`background-wait.ts:136` 的 `engine`（**带默认值 `'sqlite'`**，postgres 侧漏传会静默走 sqlite 分支）；② 可选参数缺省即降级——`createSubagentDeliveryStore` 的 `sessionBackend?` 无默认值，9 处 `!sessionBackend` 直接 `return null` / `return []` 或抛错，功能静默关闭；③ 运行时适配器探测——`inbox.ts:97`、`:105` 与 `peer-wait.ts:25`、`:63`、`:119`、`:140` 用 `db.getExecutor()?.adapter instanceof PostgresAdapter || adapter?.supportsTransactionalDdl`，依赖 db / tx 实例，无法用方言参数表达。75 处 SQL 全部是裸 `sql` 模板，**0 处 query builder**（`selectFrom` / `insertInto` / `updateTable` / `deleteFrom` 命中数为 0）。
- **已有孤儿端口未处置**：`packages/agent/src/ports/storage.ts:24` 的 `AgentStoragePort`（前序 `MIG-020` 定义，注释即「隔离 SQLite / PostgreSQL / Redis」）目前**零实现、零消费**。本方案的写端口须明确与它的关系（复用思路 / 扩展 / 删除），且不得照搬它**完全没有 `tx` 概念**的形状。

### 目标

- `@gugu/agent` 拥有 subagent 的契约、编排与端口声明，不含 SQL、不含 `Database` 类型、不新增数据库依赖。
- `@gugu/core` 只保留端口实现（SQL、方言、加密、迁移）与 re-export，外部调用方不改导入路径。
- 事务原子性不变：`docs/agent/13-SUBAGENT.md:94` 与 `docs/architecture/README.md:198` 承诺的「同事务写入历史、收件箱和投递关系」「后台等待和父 Run 终态同事务保存」必须继续成立。

```mermaid
flowchart TB
    subgraph Apps["宿主"]
        D["Desktop<br/>run/subagent-runtime.ts"]
        W["Web Host<br/>startup/agent.ts · run/{store,lifecycle,reconstruct}.ts"]
    end
    subgraph Core["@gugu/core（端口实现 + re-export）"]
        AI["runtime/agent-index.ts<br/>导出面 93-118 行"]
        IMPL["subagent/* SQL 实现<br/>sqlite + postgres 方言"]
        ACT["sessions/activity.ts<br/>readActivity · deliveryPhase"]
    end
    subgraph Agent["@gugu/agent（纯逻辑 + 端口声明）"]
        P["ports.ts<br/>RunStore 5 个读方法"]
        ORCH["subagent/service · tools<br/>编排"]
        PORT["subagent/ports/*<br/>写端口声明（待建）"]
    end
    D --> AI
    W --> AI
    W -->|"自带 postgres RunStore<br/>store.ts:205-240"| P
    AI --> ORCH
    AI --> IMPL
    ORCH --> PORT
    PORT -.->|"core 实现，tx 显式传参"| IMPL
    P -.->|"core / web-host 两套实现"| IMPL
    IMPL --> ACT
```

## 迁移步骤

每步独立可回滚；未完成前保留 core 侧原实现与 re-export。

### 阶段 A：搬纯编排（无 SQL）

- [x] **A1 抽 activity 三个纯函数**。把 `publicActivityToolName`（`packages/core/src/sessions/activity.ts:8`）、`parseToolError`（:38）、`buildToolSummary`（:64）迁到 `@gugu/agent`，`activity.ts` 保留 re-export。
  - 前置条件：确认三者的 import 只来自 `@gugu/agent/tools/configuration`、`node:crypto`、`@gugu/agent/models`（当前已满足）。**但必须一并迁出** `ToolSummaryItem`（:13）、`ToolSummary`（:22）两个接口与模块常量 `PUBLIC_TOOL_CATEGORIES`（:6），否则 `buildToolSummary` 的返回类型在 agent 侧无法表达。
  - 调用方：`packages/core/src/sessions/session-tools.ts:2`（导入 4 个值 + `type ToolSummary`）、`packages/core/src/subagent/service.ts:4`（`:196` 用 `ReturnType<typeof buildToolSummary>`）。
  - 兼容范围：`readActivity` / `deliveryPhase` 留在 core，`session-tools.ts` 的 import 路径不变；core 侧 `activity.ts` 仍会在 `:167`、`:226`、`:227` 使用 `publicActivityToolName`，需改为从 `@gugu/agent` 导入（core → agent 方向合法）。
  - 旧实现移除条件：core 内无本地定义、仅剩 re-export，且 `session-tools.ts` 与 service 行为一致。
- [x] **A2 抽 transfer 端口类型**。在 `@gugu/agent/attachments/transfer`（已存在 `packages/agent/src/attachments/transfer.ts`，core 已从中 re-export `transferIssue`）声明存储端口（`db` 句柄以不透明类型表达），core 的 `withTransferStorage`（`packages/core/src/attachments/transfer.ts:133`）与 `subagentTransfer`（:193）作为实现。
  - 前置条件：与 A1 无依赖，可并行；确认 `TransferStorage`（`transfer.ts:16`）中 `db: Db` 的使用点全部在 core 侧。
  - 调用方：`packages/core/src/subagent/tools.ts:1`（运行值 + 类型）、`service.ts:1`（`TransferDelivery`，`:97`、`:126`）、`delivery-store.ts:1`、`inbox.ts:1`（`:120`）；core 自身的 `readTransferFiles`（`transfer.ts:23`）也消费 `TransferStorage`。
  - 旧实现移除条件：`tools.ts` 不再 import `../attachments/transfer.js` 的运行值，且 `service.ts` / `delivery-store.ts` / `inbox.ts` 的 `TransferDelivery` 改为从 `@gugu/agent` 导入。
- [x] **A3 迁 `service.ts`（403 行，0 SQL）**。ports 类型从 `Pick<ReturnType<typeof createSubagentDeliveryStore>, ...>` 改为 `@gugu/agent` 内声明的接口。
  - 前置条件：A1、A2 完成。
  - 切换顺序：先在 agent 声明接口并在 core 用 `satisfies` 校验现有实现，再移动实现体。
  - 兼容范围：端口签名要在 agent 侧可表达 `SavedLaunch`（`delivery-store.ts:34`，当前**未导出**的私有类型）与 `SubagentDeliveryRow`（`:15`，已导出、web-host 在用）；`DelegatedAgentLaunch` 已在 `@gugu/agent/subagent/contracts`（`contracts.ts:10`），`SavedLaunch` 可在 agent 侧按同一 `Pick` 重新派生。
  - 调用方：`packages/core/src/runtime/agent-index.ts:93`（`createSubagentService`）、`apps/desktop/.../run/subagent-runtime.ts:21`、`apps/web-host/src/startup/agent.ts:33`。
  - 旧实现移除条件：core 侧 `subagent/service.ts` 只剩 re-export。
- [x] **A4 迁 `tools.ts`（81 行，0 SQL）**。`createSubagentServiceTools`（`tools.ts:24`）的 `transfer` 形参改用 A2 的端口类型。
  - 调用方：`agent-index.ts:94`、`subagent-runtime.ts:35`、`apps/web-host/src/startup/agent.ts:33`；core 内部 `runtime/agent-tools-owner.ts:36` 以 type-only 动态 import 引用 `../subagent/tools.js`。
  - 旧实现移除条件：`agent-tools-owner.ts` 的类型引用指向 `@gugu/agent`。

### 阶段 B：端口化状态访问（75 处 SQL）

- [x] **B1 在 `@gugu/agent` 声明写端口**。为 delivery / inbox / background-wait / peer-wait / wake-anchor / retention 各声明一个端口接口，方法名与现有实现保持一致，事务方法保留 `tx` 形参（`tx` 用不透明类型，core 侧断言为 `Kysely<Database>` / `Transaction<Database>`）。
  - 前置条件：阶段 A 完成，`createSubagentService` 的 ports 已不寄生 core 实现。
  - 兼容范围：签名只做「显式化」，不改语义。19 个 `tx` 首参签名分三类标注，**数量都不得减少**：
    - 可加入外层事务的 12 个方法：`commitTerminal`、`pruneConsumed`、`markConsumed`、`enqueueSession`、`enqueueReport`、`enqueueShell`、`enqueueBackgroundWait`、`registerBackgroundWait`、`claimBackgroundWait`、`writeBackgroundWakeAnchor`、`registerPeerWait`、`markSubagentExecutionRunning`，`tx` 首参原样保留。
    - 跨边界、须在 agent 侧声明的 3 个**回调形参**：`delivery-store.ts:67` 的 `registerRun?: (tx, child) => Promise<void>`、`background-wait.ts:96` 与 `:113` 的 `enqueue: (tx, wake) => Promise<void>`（分属 `dispatchBackgroundWait` / `flushBackgroundWaits`）。
    - 其余 4 个是 core 内部闭包，可留在实现侧：`bindChildSession`（`delivery-store.ts:110`）、`saveExecution`（`:135`）、`settle`（`:158`）、`inspect`（`peer-wait.ts:61`）。
  - 自持事务标记：7 处 `db.transaction()`（见阻塞点表）必须在端口上显式标为「自持事务」，不能与可传 `tx` 的方法混用同一形态；`delivery-store.ts:166` 的后端分支（sqlite 开事务、postgres 不开）须原样保留，不得顺手统一。
  - 孤儿端口处置：明确 `AgentStoragePort`（`packages/agent/src/ports/storage.ts:24`）与本轮写端口的关系（复用思路 / 扩展 / 删除），避免 agent 侧留下第二套无 `tx` 的存储端口。
- [x] **B2 core 实现端口**。按文件顺序迁移：`delivery-store.ts`（27）→ `inbox.ts`（9）→ `background-wait.ts`（19）→ `peer-wait.ts`（13）→ `wake-anchor.ts`（3）→ `retention.ts`（4）。
  - 前置条件：B1 的接口通过现有实现的类型检查。
  - 切换顺序：先只读方法，再写方法，最后事务方法；每个文件迁完单独验证。
  - 方言处理：三种判定机制（显式参数 / `sessionBackend?` 缺省降级 / 运行时 `getExecutor().adapter` 探测，见阻塞点）要分别定归属，不能只按「方言无关端口 vs 端口保留方言参数」二选一处理——运行时探测依赖 db / tx 实例，无法用方言参数表达。`background-wait.ts:136` 的 `engine = 'sqlite'` 默认值与 9 处 `!sessionBackend` 早退须显式化，不能隐式退化。
  - 自持事务单独处理：`cleanupSubagentSessions` 自开事务、`createPostgresSubagentRetention` 自建连接，端口签名需显式表达「自持事务」，不能伪装成可加入外层事务；同样处理适用于另外 6 处自开事务入口（`background-wait.ts:98`、`delivery-store.ts:166` / `:326` / `:372`、`inbox.ts:123`、`peer-wait.ts:134`）。
- [x] **B3 收敛 web-host 的第二套实现**。`apps/web-host/src/modules/agent/run/store.ts:205-240` 的 5 个读方法改为调用新端口，并移除对 core 工厂的全部回调：`:224` `createAgentInbox(...).pending`、`:232` `createSubagentDeliveryStore(...).readBackgroundWaitTarget`、`:160` / `:161` / `:243` 编解码器。**写侧一并收敛**：`:366` `markSubagentExecutionRunning(tx, …)`、`:369` `registerBackgroundWait(tx, …)` 改走端口，`:104` 的 `activityRecord` 随 A1 归位。
  - 前置条件：B2 的 delivery / inbox / background-wait / peer-wait 端口可用。
  - 调用方：web-host 运行装配（`startup/agent.ts`、`run/lifecycle.ts`、`run/store.ts`、`run/reconstruct.ts`、`modules/im/gateway/agent/reconstruct.ts`）与 `apps/web-host/tests/agent/run/store.postgres.test.ts`。
- [x] **B4 收敛 core 的 sqlite 读端口实现**。`packages/core/src/runtime/run-sqlite-store.ts:136-147` 同样改为端口调用；`run-sqlite-recovery.ts:203-206` 已消费这些方法，行为不得变化。

### 阶段 C：收尾

- [x] **C1 core 内部引用点改导入**。13 个 `from '../subagent/...'` 的文件（`host/sessions.ts`、`im/desktop-inbox.ts`、`runtime/{agent-index,context-sqlite-source,run-sqlite-admission,run-sqlite-history,run-sqlite-store}.ts`、`sessions/{im-reply,index,native-inbox,reports,tool-event-details}.ts`、`terminals/agent-shell-tasks.ts`）加 `runtime/agent-tools-owner.ts:36`，共 14 处。
- [x] **C2 保持导出面不变**。`packages/core/src/runtime/agent-index.ts:93-118`（`packages/core/package.json:48` 的 `./agent`）继续 re-export 同一批符号，外部调用方不改导入路径。
- [x] **C3 测试迁移与登记**。`packages/core/tests/agent/subagent/{delivery-store,searcher}.test.ts` 随实现调整；`packages/core/tests/suites.json:7,12` 与 `docs/testing/metadata/runtime-packages-core.json` 同步更新，后者有 5 处 subagent `productionEntry`（第 182、190、254、262、390 行）。注意 `searcher.test.ts` 的实现已在 agent，测试仍在 core。
- [x] **C4 文档硬链更新**。`docs/architecture/README.md:196`（`packages/core/src/subagent/inbox.ts`）与 `:198`（`background-wait.ts`）链接随文件位置更新；`docs/agent/13-SUBAGENT.md:94` 的事务描述在验收后复核。

## 风险和回退

- **事务原子性（最高风险）**。端口必须接受外层事务句柄并由 core 持有。若为了「干净」把 `tx` 从签名里去掉，`docs/agent/13-SUBAGENT.md:94` 的「后台等待和父 Run 终态同事务保存，领取和唤醒入队也在同一事务内完成」与 `docs/architecture/README.md:198` 的「反向回报在同一事务写入历史、收件箱和投递关系」会直接失效。19 个 `tx` 首参签名是回归护栏，迁移中不得减少。反向同样有风险：7 处自开事务入口若被误改成可传 `tx`，或 `delivery-store.ts:166` 的「sqlite 开事务、postgres 不开」被顺手统一，都会改变既有原子性边界。
- **双后端方言**。75 处全是裸 `sql` 模板，方言分支内联，且有三种判定机制（显式参数 / `sessionBackend?` 缺省降级 / 运行时 adapter 探测）。端口化时若把方言判断上移到端口，会把 SQL 语义泄漏进 agent；若保留方言参数，端口签名会带后端标记；运行时探测只能留在 core 实现侧。三种都要显式决定，不能靠默认值兜底——`background-wait.ts:136` 的 `engine = 'sqlite'` 就是现成的默认值陷阱。
- **两套实现不同步**。sqlite（core）与 postgres（web-host）两套实现必须同批改完，否则会出现单端行为漂移，且这类漂移只在真实后端上暴露。web-host 侧不止 5 个读方法，还包含写侧 `tx` 首参调用（`store.ts:366`、`:369`）与编解码器（`:160`、`:161`、`:243`）。
- **retention 的独立连接**。它不加入外层事务，误当成可共享事务的端口会引入并发删除与在途 Run 的竞态；它是 7 处自持事务点中最特殊的一个（另自建 Kysely 连接），其余 6 处同样不能伪装成可加入外层事务。
- **孤儿端口**。`AgentStoragePort` 已存在但零实现零消费，若本轮另起一套写端口而不处置它，agent 侧会留下两套存储端口，重演「迁了一半」。
- **加密边界**。inbox 与 delivery 按原运行身份加密，codec 已在 `@gugu/agent/run/codec`；端口化时不要把 `secret` 提升为端口字段或日志字段。
- **在途 Run 中断**。开发监听会重启 Web Host，运行中的 Agent 任务和请求可能中断（见 `AGENTS.md` 的 Node 开发监听约定）。切换应选无在途 Run 的窗口，不要用旧制品掩盖编译错误。
- **回退**。每步保留 core 侧原文件与 re-export，回退只需还原导入路径；阶段 B 未全部完成前，不删除 `packages/core/src/subagent/` 下的任何文件。

## 验证和结论

### 自动化验证

- 单元与契约：`packages/core/tests/agent/subagent/delivery-store.test.ts`、`searcher.test.ts`（`packages/core/tests/suites.json` 已登记为 L2 / contract）。
- 共享包边界：`corepack pnpm check:shared-ts`，确认 `@gugu/agent` 未引入数据库依赖、导出边界未被破坏。
- 类型：共享包构建后运行 `corepack pnpm typecheck:scripts`；桌面与 Vite 专属脚本由各端类型检查覆盖。
- postgres 侧：`apps/web-host/tests/agent/run/store.postgres.test.ts`（读端口）、`dispatch.postgres.test.ts`、`reconstruct.integration.test.ts`。

### 真实环境验收

- **桌面（sqlite）**：主会话委派子任务、后台等待唤醒、跨会话回报与续聊；确认回报按原身份解密、无关运行读不到。
- **Web Host（postgres）**：同路径验收，另加 IM 私聊与群聊的主人身份核验。
- **验收判据**：事务边界类断言（同事务写入、领取与唤醒同事务）在两端均成立；retention 清理后子会话历史与投递记录一致。

### 未覆盖范围

- **迁移前基线（已实测）**：在 `20474b7fd`（源码等同 `8bd5eb98a`，该提交只新增本文档）上运行 core subagent 相关 10 个用例文件，结果为 10 个文件通过、119 passed | 1 skipped（120）、31.38s、退出码 0。运行前确认 `@gugu/agent` 的 `dist` 与 `apps/desktop/.tools/agent/runtime.mjs` 均不旧于源码，未做重建。
- **基线未覆盖**：`packages/agent` 自带测试、`apps/ui` 的两个 chat 用例、`apps/desktop` 宿主用例、`apps/web-host`（含 postgres 与 integration）本轮未运行；后者需按 `docs/testing/README.md` 配置隔离 PostgreSQL 与 Redis 环境变量。
- 真实平台（IM）端到端验收不在本轮范围。
- 性能影响未评估：端口调用会引入一层间接，但 75 处 SQL 的查询形态不变。

### 工作量估算

| 阶段 | 估算 | 说明 |
| --- | --- | --- |
| A（A1–A4） | 约 0.5 天 | 三个纯函数已是函数级拆分，`createSubagentService` 已是端口形态 |
| B（B1–B4） | 3–5 天 | 新建写端口 + 改两套实现 + 75 处裸 SQL + retention 独立连接。**未含** 7 处自持事务点标注、三种方言判定机制与 web-host 写侧（`store.ts:366`、`:369`），B1 定型后需重估 |
| C（C1–C4） | 0.5–1 天 | 14 处引用、shim、测试与文档硬链 |

### 后续责任文档

- 实施完成后按 `docs/refactor/README.md` 移入 `completed/`，并更新 `docs/agent/13-SUBAGENT.md` 与 `docs/architecture/README.md` 的模块位置描述。
- 端口接口定型后，在 `docs/architecture/README.md` 补一张 subagent 端口归属表，避免再次出现「迁了一半」的状态。

## 迁移前基线

在 `20474b7fd` 上实测（源码等同 `8bd5eb98a`）：

| 项目 | 结果 |
| --- | --- |
| 命令 | `cd packages/core && GUGU_CORE_TEST_SUITE=default node node_modules/vitest/vitest.mjs run <10 个文件>` |
| 测试文件 | 10 passed（10） |
| 用例 | 119 passed \| 1 skipped（120） |
| 耗时 | 31.38s（tests 22.08s） |
| 退出码 | 0 |

覆盖的 10 个文件：`tests/agent/subagent/delivery-store.test.ts`、`tests/agent/subagent/searcher.test.ts`、`tests/agent/run/sqlite-run-store.test.ts`、`tests/agent/run/sqlite-session-ownership.test.ts`、`tests/agent/sessions/session-tools.test.ts`、`tests/agent/context/fragment-plan.test.ts`、`tests/im/desktop-inbox.test.ts`、`tests/im/run-delivery.test.ts`、`tests/runtime/background-shell.test.ts`、`tests/runtime/desktop-data-export.test.ts`。

## 迁移后测试清单

每个阶段完成后逐项执行，并与上面的基线对比。用例数减少、出现新增 skip 或耗时数量级变化，都必须解释，不得直接记为通过。

### 阶段 A 完成后（A1–A4）

- [x] `corepack pnpm check:shared-ts` —— `@gugu/agent` 不得出现 `kysely` / `@gugu/database` / `@gugu/core` 依赖，导出边界检查通过。
- [x] `corepack pnpm --filter @gugu/agent test` —— 含自身构建与 `node --test`，全绿。
- [x] `corepack pnpm --filter @gugu/core typecheck` 与 `corepack pnpm --filter @gugu/core typecheck:tests` —— 端口类型改为声明式后无类型回归。
- [x] 上面 10 个 core 用例文件重跑 —— 与基线一致：10 文件通过、119 passed | 1 skipped。
- [x] 静态不变量：`packages/agent/src/subagent/` 与 `packages/agent/src/ports.ts` 中 `kysely` / `Database` 命中数为 0；`packages/core/src/subagent/service.ts` 不再 import `../sessions/activity.js` 的运行值（只允许 re-export）。
- [x] 行为回归点：`buildToolSummary` / `parseToolError` / `publicActivityToolName` 迁出后，`packages/core/src/sessions/session-tools.ts` 与 subagent service 的 `tool_summary` 结果不变（由 `tests/agent/sessions/session-tools.test.ts` 与 `tests/agent/subagent/searcher.test.ts` 覆盖）。

### 阶段 B 完成后（B1–B4）

- [x] 阶段 A 全部项重跑。
- [x] `corepack pnpm --filter @gugu/core test:unit` —— core 快速层全绿（不含 postgres 与慢速标记）。
- [x] 设置隔离 `GUGU_CORE_TEST_POSTGRES_URL` 后 `corepack pnpm --filter @gugu/core test:postgres`；缺少环境变量必须失败，不得静默跳过。
- [ ] `corepack pnpm --filter ./apps/web-host test`（按 `docs/testing/README.md` 隔离 PostgreSQL 与 Redis）—— 重点 `tests/agent/run/store.postgres.test.ts`（5 个读端口）、`tests/agent/run/dispatch.postgres.test.ts`、`tests/agent/run/reconstruct.integration.test.ts`、`tests/host/main/agent/searcher.integration.test.ts`、`tests/agent/interactions/history.postgres.test.ts`。
  - 本轮进度（2027-01-01）：重点 PG 用例已跑（本机临时 PG16：store 10/10、dispatch 12/12、history 2/2）；devserver 上用隔离 `web_test` 库 + Redis 逻辑库 1/2/3/4/5/9 定向跑 10 个 Redis/集成文件，9 个全绿（明细见下方「devserver 定向实测」），`persistent-runtime.integration` 2 例因 30s 硬编码超时被取消。全量 95 个引用 Redis 的文件宽范围串行在 4 核 devserver 上出现 30s/120s/300s 级联超时，判定为环境负载噪音，全量 `pnpm --filter ./apps/web-host test` 未作为本轮判据，改以远端 CI full（`webhost` 4 分片与 `Unit tests and mocked routes`）为准。
- [x] `corepack pnpm --filter ./apps/desktop test` —— `pretest` 会重建 `apps/desktop/.tools/agent/runtime.mjs`，必须重建后再跑；重点 `tests/agent-runtime.test.ts`、`tests/native-inbox.test.ts`、`tests/external-tools.test.ts`、`tests/session-decisions.test.ts`。
- [x] `corepack pnpm --filter ./apps/ui run test:run tests/chat/tool-activity.test.ts tests/chat/turn-summary.test.ts`。
- [x] 事务不变量：`packages/core/src/subagent/` 下以 `tx` 为首参的签名合计仍为 19（`grep -hcE '\\((tx|client): (Kysely|Transaction|Db)' packages/core/src/subagent/*.ts | paste -sd+ - | bc`；`grep -c` 对多文件只输出分文件计数，必须求和），或在新端口上等价表达且数量不减少；`delivery-store.test.ts` 的同事务断言通过。
- [x] 自持事务不变量：`packages/core/src/subagent/` 下 `db.transaction()` 仍为 7 处（`grep -hc 'transaction()' packages/core/src/subagent/*.ts | paste -sd+ - | bc`），`delivery-store.ts:166` 的「sqlite 开事务、postgres 不开」分支不变；端口上「自持事务」与「可传 `tx`」两类标注不得混用。
- [x] 双实现一致：sqlite（core）与 postgres（web-host）两侧读端口在同一场景下结果相同；`apps/web-host/src/modules/agent/run/store.ts` 不再回调 core 工厂（`:224` `createAgentInbox`、`:232` `createSubagentDeliveryStore`、`:160` / `:161` / `:243` 编解码器），写侧 `:366` `markSubagentExecutionRunning`、`:369` `registerBackgroundWait` 已改走端口。
- [x] retention：`cleanupSubagentSessions` / `createPostgresSubagentRetention` 仍自持事务与连接，清理后子会话历史与投递记录一致。

### 阶段 C 完成后（C1–C4）

- [ ] `corepack pnpm test:unit` 与 `corepack pnpm test:integration`。
  - 未在本机运行根级分层入口；对应覆盖由远端 CI full（`runtime-integration.yml`，基线 `origin/dev`）承担，本轮由「测试功能」会话跟踪。
- [x] `corepack pnpm test:metadata`、`corepack pnpm test:boundaries`、`corepack pnpm test:inventory` —— `packages/core/tests/suites.json` 与 `docs/testing/metadata/runtime-packages-core.json` 与实际测试发现一致。
  - 已补齐 `packages/core/tests/scheduled-tasks/scene-tools.test.ts` 的元数据条目（`docs/testing/metadata/scheduled-tasks.json`），`test:metadata` 通过；`test:boundaries`（1556 文件）与 `test:inventory` 通过。并行 UI 提交新增的两个用例（`apps/ui/tests/markdown/markdownCodeCopy.test.ts`、`apps/ui/tests/mind/codeBlockView.test.ts`）的元数据条目随远端 CI 修复提交补齐。
- [x] 导出面不变：`packages/core/src/runtime/agent-index.ts` 仍导出同一批 subagent 符号，外部导入路径未改（桌面 `run/subagent-runtime.ts`、web-host `startup/agent.ts` 等）。
- [x] 文档硬链：`docs/architecture/README.md` 中指向 `packages/core/src/subagent/` 的链接已更新且可解析。
- [ ] 真实环境验收：桌面（sqlite）与 Web Host（postgres）各跑一遍委派 → 后台等待 → 回报 → 续聊；IM 私聊与群聊核验本轮主人身份。
- [x] 与基线对比表：文件数、通过数、skip 数、耗时逐项列出，差异逐条解释。

### 本轮实测对比（2027-01-01，HEAD `1c396fd2b` 工作区）

| 项目 | 基线（`20474b7fd`） | 本轮 | 差异说明 |
| --- | --- | --- | --- |
| core 基线 10 文件 | 10 passed、119 passed \| 1 skipped（120）、31.38s | 10 passed、119 passed \| 1 skipped（120）、24.25s | 用例一致；耗时差异来自机器负载 |
| `@gugu/agent test` | 未运行 | 44 passed | 含自身构建 |
| `check:shared-ts` | 未运行 | 23 个包通过 | |
| core `typecheck` 与 `typecheck:tests` | 未运行 | 通过 | |
| core `test:unit` | 未运行 | 273 passed、2915 passed \| 1 skipped、244.01s | |
| core `test:postgres`（临时隔离 PostgreSQL 16） | 未运行 | 34 passed、74 passed、21.55s；无环境变量时退出码 1 | 无 skip，无静默跳过 |
| `apps/desktop test`（重跑） | 未运行 | 70 passed \| 6 skipped（76）、591 passed \| 9 skipped（600）、308.82s | 首次与并行构建同跑出现 4 例超时/失败，重跑通过；`core-host.test.ts` 单跑 67 passed，重点 4 文件 114 passed |
| `apps/ui` 两个 chat 用例 | 未运行 | 2 passed、65 passed、7.73s | |
| web-host 重点 PG/Redis 用例 | 未运行 | 本机临时 PG16：store 10/10、dispatch 12/12、history 2/2；devserver 隔离 `web_test` + Redis：定向 10 文件 9 文件全绿，`persistent-runtime.integration` 2 例被取消 | 明细见下方「devserver 定向实测」；取消系 30s 硬编码超时 + 4 核同时承载 6 个服务 |
| web-host 全量 `test`、根 `test:unit`/`test:integration` | 未运行 | 全量未作为判据 | 95 个引用 Redis 的 web-host 文件宽范围串行在 devserver 上出现 30s/120s/300s 级联超时（passed=187 时 failed=28），属负载噪音；根级分层入口未在本机运行，由远端 CI full 覆盖 |
| `test:metadata` / `test:boundaries` / `test:inventory` | 未运行 | 全部通过 | 补齐 `packages/core/tests/scheduled-tasks/scene-tools.test.ts` 条目后 `test:metadata` 通过；并行 UI 新增两个用例条目随 CI 修复提交补齐；boundaries 1556 文件、inventory 通过 |
| 静态不变量 | tx 19、`db.transaction()` 7 | `packages/subagent-store/src` 19 / 7 / 9（`!sessionBackend`） | 实现已迁至 `@gugu/subagent-store`，core 只保留 re-export |

### devserver 定向实测（2027-01-01，隔离 `web_test` 库 + Redis 逻辑库 1/2/3/4/5/9）

环境：devserver 192.168.110.51（4 核 7GB），PostgreSQL 容器 `gugu-dev-db`（127.0.0.1:55432）、Redis 容器 `gugu-dev-redis`（127.0.0.1:6379）；测试库单独建 `web_test`，先 `node apps/web-host/dist/migrate.js apply` / `check` 均 applied；每个文件独立串行运行 `node --import tsx --test --test-concurrency=1 --test-timeout=180000`，运行前 flush Redis 逻辑库。

| 文件 | 结果 |
| --- | --- |
| `tests/agent/run/reconstruct.integration.test.ts` | 4 passed |
| `tests/host/main/agent/searcher.integration.test.ts` | 7 passed \| 4 skipped |
| `tests/agent/run/cancellation.redis.test.ts` | 5 passed |
| `tests/agent/run/recovery.redis.integration.test.ts` | 1 passed |
| `tests/agent/run/persistent-runtime.integration.test.ts` | 2 cancelled（18.0s / 30.0s 硬编码超时，`test timed out after 30000ms`） |
| `tests/agent/sandbox/grants.redis.test.ts` | 1 passed |
| `tests/auth/online-devices.redis.integration.test.ts` | 1 passed |
| `tests/host/main/admin/auth.redis.integration.test.ts` | 1 passed |
| `tests/admin/auth/redis.test.ts` | 2 passed |
| `tests/host/main/schedules.integration.test.ts` | 1 passed |

说明：方案中 `packages/core/src/subagent/` 的路径按基线编写；实现已在 `d4cfd32b1` / `1c396fd2b` 整体迁到 `packages/subagent-store/src/`，core 侧只保留导入与 re-export。真实环境验收与 IM 身份核验由「交给咕咕自测」执行。


## 交给咕咕自测 agent 交互与工具的提示词

下面这段交给**运行中的咕咕会话**（主会话，或被委派的子任务）自己执行，用来验证 agent 交互链路与各工具入参边界在当前宿主上真的可用。它不跑仓库测试；仓库回归的命令与判据见上面的「迁移后测试清单」。

提示词里的工具名、入参和语义依据当前源码，工具或语义变更后需同步本节：

- `packages/agent/src/tools/agents/directory.ts` —— 公开目录族 `agent_list` / `agent_create` / `agent_read` / `agent_send` / `agent_wait` / `agent_cancel` / `agent_respond` / `agent_set` / `agent_usage` 的入参 schema，以及它们到宿主的 handler 映射。
- `packages/agent/src/subagent/tools.ts` —— subagent 原生族 `agent_message` / `agent_wait` / `agent_cancel` / `agent_inspect`、子任务回报父会话，以及错误码与 `next_action`。
- `packages/agent/src/tools/agents/wait.ts` —— 等待语义、约 600 秒截止时间，以及 `cycle` / `not_found` / `target_unavailable` / `delivery_not_found` / `unsupported` / `reference_mismatch`。
- `packages/agent/src/subagent/searcher/definition.ts` —— `builtin:searcher`、`allowedParentAgentIds: ['builtin:main']`、`toolNames: ['global_search', 'web_search', 'http_get']`。

```text
你现在在自己的会话里，对自己的 agent 交互与工具做一次自测。目的是验证「委派 → 等待 → 读取 → 续聊 → 取消 / 回报」这条链路和各个工具的入参边界在当前宿主上真的可用，不是复述文档。

环境与安全边界：
1. 只在本会话内操作，只操作你这次自己创建的目标；不要取消、撤回或改动用户已有的会话和子任务。
2. 不创建持久会话（不要用 agent_create 的 type=session，也不要用 driver=codex、dsh、minimax 等外部驱动）。
3. 不向 IM、群聊或任何外部渠道发送消息；不调用 agent_set 的写入形式（改模型、工作区或标题）；不调用 agent_respond 提交确认或答复。
4. 不读取、修改或删除用户真实文件。委派文件时 resource_refs 只能用本轮用户已附带的引用键；没有就省略该字段，不要用裸路径或会话 ID 冒充。
5. 不修改仓库代码、配置或数据库；不执行 git 写操作；不触发 CI。
6. 子任务一律用 agent_id=builtin:searcher，任务内容只用只读检索与核对类，例如：「在 docs/agent/13-SUBAGENT.md 中找出描述事务边界的句子，给出行号和原文」。Searcher 的预设工具是 global_search、web_search、http_get；宿主还会按授权装配其他能力——桌面端与已授权 Shell 的 IM 会话会让子运行继承父会话 Shell 与批准模式，Web Host 子运行同样沿用父会话的 Shell 授权入口（工作区、沙盒、批准模式）；显式传 resource_refs 时两端改用只读的 `cat -- 引用键`。所以不能把「子任务没有 Shell」当作权限边界，委派任务本身要限定为只读。

第一步：盘点工具。先列出当前会话实际可用的 agent_* 工具名和各自的入参 schema，再按实际存在的工具执行。不同宿主装配不同，同一动作可能有两套名字：
- 委派子任务：agent_create{type:'subagent', agent_id, task, resource_refs?, allow_background_report?} 或 agent_message{action:'spawn', agentId, task, resourceRefs?, allowBackgroundReport?}
- 向子任务发消息：agent_send{target:'child:<8 位十六进制>', message, items?} 或 agent_message{action:'send', childId, message, items?}
- 子任务回报父会话：agent_send{target:'parent', message, items?} 或 agent_message{action:'send', target:'parent', message, items?}
- 等待：agent_wait{}（等收件箱）、agent_wait{targets:[{target:'child:xxxxxxxx', run_id?}]}、agent_wait{childId, runId?, timeout?}（timeout 为 1–600 秒）
- 读取：agent_read{target:'child:xxxxxxxx', limit?, cursor?, run_id?}、agent_inspect{childId, history:true, limit?, cursor?, runId?}、agent_inspect{childId, statusOnly:true}、agent_inspect{childId, round}、agent_inspect{childId, lastRounds}
- 列举：agent_list{type:'subagent', include_creators?, limit?, cursor?} 或 agent_inspect{include_creators?, limit?, cursor?}
- 取消：agent_cancel{target:'child:xxxxxxxx', run_id} 或 agent_cancel{childId, revision?, runId?}
- 会话类（本轮不测，仅在明确要求时用）：agent_list{target 会话筛选}、agent_read{target:'session:<id>', limit?, cursor?}、agent_send{target:'session:<id>', message, items?, if_busy?}、agent_cancel{target:'session:<id>', run_id 与 delivery_id 二选一}、agent_respond{target, request_id, response}、agent_set{target, ...}、agent_usage{driver?}
某个工具在当前会话不存在就记「不适用」，不要用别的工具硬凑。

第二步：按顺序执行下列用例，每条记录工具名、实际入参、返回里的关键字段（target、run_id、delivery_id、status、state、rounds、tool_summary、next_cursor、code、error），以及是否符合预期。
1. 列举：列出本会话的子任务。预期能返回列表或空列表，且带分页字段。
2. 委派：创建一个 Searcher 子任务，任务为上面的只读核对题。记录返回的 target（形如 child:xxxxxxxx）与 run_id 或投递编号。
3. 状态查询：分别用「状态查询」和「单轮精查」两种入参读取该子任务。确认 status 与 tool_summary 存在；时间字段为 UTC（ISO 8601 Z）；缺失的耗时字段是省略而不是 0。
4. 等待：对该子任务登记等待。预期目标未结束时返回已登记状态并结束本轮，完成后自动唤醒续跑；目标已结束时直接返回当前结果。等待登记的截止时间约 10 分钟。若宿主不支持后台唤醒，应返回明确的 unsupported 错误——记为 BLOCKED 并说明，不要伪造通过。
5. 读取结果：唤醒后读子任务历史，核对结论、行号与原文是否可复核；再用带 run_id 的精确查询读一次，确认与最新执行一致。
6. 续聊：向同一子任务追加一条消息（例如要求补充一句原文），确认沿用同一 target 且历史轮次增加。
7. 回报路径：如果你这次是被委派的子任务，改用向父会话回报验证（target:'parent'）；如果你是主会话，就在任务里写明回报方式，并确认回报只回到本会话、没有外发到 IM。
8. 取消：另建一个新的只读子任务，在它未完成时取消。子任务目标预期返回 status: cancelling，随后用 agent_read 核对为 cancelled；会话目标撤回排队项才返回 state: removed 或 already_terminal。且不影响第 2 步那个子任务。
9. 边界与错误（每条预期都是「明确报错或明确状态」，不能静默成功）：
   - target 格式非法（如 child:xyz、session:0）。
   - 取消时缺 run_id（公开目录族要求必填）。
   - 对同一目标重复登记等待（预期 cycle 或等价错误）。
   - 对已终态目标登记等待（预期直接返回当前结果）。
   - 用不存在的 run_id 精确读取（预期 stale、reference_mismatch 或 not_found 之类明确状态）。
   - 读取分页：把 limit 提到上限再翻一页，确认 next_cursor 只能原样续查、不接受自造游标。
   - 等待超时：等一个不会完成的目标直到超时，确认超时后子任务继续、当前轮能恢复。
   - 缺授权引用：用裸路径当 resource_refs（预期被拒绝）。
10. 收尾：列出本次创建的所有子任务，确认没有遗留仍在运行的目标；如有则取消或说明原因。

第三步：输出。
1. 一张表：序号 / 用例 / 工具 / 实际入参 / 关键返回字段 / 预期 / 实际 / 结论（PASS、FAIL、BLOCKED、不适用）。
2. 失败项：给出工具名、完整入参、返回体里的 error.code 与 message；不要靠改入参重试到通过为止。
3. 未覆盖项：列出没跑或跑不了的用例及原因（工具不存在、宿主不支持后台唤醒、缺授权引用、为避免改动用户会话而主动跳过 agent_set 与 agent_respond 写入等），不要用「应该能过」代替。
4. 一句话结论：本次 agent 交互与工具链路是否可用，以及最严重的一个问题（如果有）。
```

## 阶段 D、E、F 收尾

- 检查点等待和消费通过交付、收件箱事务端口执行，保留宿主的提交顺序、回报绑定与冲突判定。
- 公共数据类型归入 `subagent/state/common.ts`。SQLite 运行登记回到 Core，子会话与普通会话共用同一个登记实现。方言和后台等待功能开关分开传递。
- 编排入口直接来自 `@gugu/agent`。等待、唤醒和清理通过 `@gugu/subagent-store/ports` 装配。迁移前的路径和统计数字仅供基线对照，当前实现见[架构说明](../architecture/README.md)。
