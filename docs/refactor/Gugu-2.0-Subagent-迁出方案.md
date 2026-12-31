# Gugu 2.0 Subagent 迁出方案

## 范围和依据

状态：待评审。本文是执行清单，不是已验收结论。

- **基线提交**：`8bd5eb98a`（分支 `perf-2-resource-lifecycle`）。
- **适用版本**：当前工作区源码，共享包 `@gugu/agent` 与 `@gugu/core`。
- **依据**：2026-12-31 对源码的静态核对（文件清点、行数与裸 SQL 计数、import 与导出面追踪）。**未运行构建与测试**，所有数字来自源码静态统计。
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

1. **读端口已存在**。`packages/agent/src/ports.ts:289-299` 的 `RunStore<C>` 上有 5 个可选方法：`readAgentInbox`、`hasPendingSubagents`、`readSubagentFinals`、`readBackgroundWaitTarget`、`isSubagentPending`。agent 侧 `src/runner/loop.ts`（23 处）与 `src/runner/tool-execution.ts:135`（1 处）已按 `ports.store.xxx?.()` 消费。
2. **导出面已预留**。`packages/agent/package.json:40` 已有 `"./subagent/*"`。
3. **编排层已是端口形态**。`createSubagentService(ports)`（`packages/core/src/subagent/service.ts:32`）已经只依赖一个 ports 对象：`deliveries` 取交付存储的 12 个方法、`inbox` 取 2 个方法，另有 `childCheckpoints`、`requestCancellation`、`schedule`、`parentBinding`、`authorizeResources`。**唯一问题是这些端口类型用 `Pick<ReturnType<typeof createSubagentDeliveryStore>, ...>` 寄生在 core 实现上**，没有独立接口。
4. **事务句柄已是显式形参**。6 个带 SQL 的文件里有 19 个签名以 `tx` 为首参（delivery-store 8、background-wait 4、inbox 4、peer-wait 2、wake-anchor 1），例如 `commitTerminal(tx, child, parent, outcome)`、`markConsumed(tx, parent, childId, checkpointVersion)`、`writeBackgroundWakeAnchor(tx, identity, ...)`。端口化时保留 `tx` 形参即可，原子性不需要重新设计。

### 阻塞点

- **类型来源在 core**：6 个 SQL 文件都 `import type { Database } from '../data/schema.js'`，并牵连 `../data/codec.js`、`../contracts/index.js`、`../sessions/interaction-history.js`、`../sessions/session-tools.js`、`../runtime/run-sqlite-admission.js`、`../attachments/transfer.js`。
- **编排层的两个 core 依赖**：`service.ts:4` 需要 `../sessions/activity.js` 的 `buildToolSummary` / `parseToolError` / `publicActivityToolName`；`tools.ts:1` 需要 `../attachments/transfer.js` 的 `withTransferStorage` / `subagentTransfer` / `TransferStorage` / `TransferDelivery`。
- **读端口有两套实现，第二套不在 core**：`packages/core/src/runtime/run-sqlite-store.ts:136-147`（sqlite）与 `apps/web-host/src/modules/agent/run/store.ts:205-240`（postgres）。后者第 232 行还回调 core 工厂：`createSubagentDeliveryStore(db, secretKey, undefined, 'postgres').readBackgroundWaitTarget(...)`。
- **retention 不共享事务**：`retention.ts:7` 的 `cleanupSubagentSessions(db, dialect)` 内部自开 `db.transaction()`；`retention.ts:66` 的 `createPostgresSubagentRetention(pool)` 自建 `new Kysely({ dialect: new PostgresDialect({ pool }) })`，不是共享 db 句柄。
- **双后端方言内联**：`inbox.ts:6`、`peer-wait.ts:5` 直接 import `PostgresAdapter`；75 处 SQL 全部是裸 `sql` 模板，**0 处 query builder**（`selectFrom` / `insertInto` / `updateTable` / `deleteFrom` 命中数为 0）。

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

- [ ] **A1 抽 activity 三个纯函数**。把 `publicActivityToolName`（`packages/core/src/sessions/activity.ts:8`）、`parseToolError`（:38）、`buildToolSummary`（:64）迁到 `@gugu/agent`，`activity.ts` 保留 re-export。
  - 前置条件：确认三者只依赖 `@gugu/agent/tools/configuration`、`node:crypto`、`@gugu/agent/models`（当前已满足）。
  - 调用方：`packages/core/src/sessions/session-tools.ts:2`（用到全部 5 个导出）、`packages/core/src/subagent/service.ts:4`。
  - 兼容范围：`readActivity` / `deliveryPhase` 留在 core，`session-tools.ts` 的 import 路径不变。
  - 旧实现移除条件：core 内无本地定义、仅剩 re-export，且 `session-tools.ts` 与 service 行为一致。
- [ ] **A2 抽 transfer 端口类型**。在 `@gugu/agent/attachments/transfer` 声明存储端口（`db` 句柄以不透明类型表达），core 的 `withTransferStorage`（`packages/core/src/attachments/transfer.ts:133`）与 `subagentTransfer`（:193）作为实现。
  - 前置条件：A1 完成；确认 `TransferStorage`（`transfer.ts:16`）中 `db: Db` 的使用点全部在 core 侧。
  - 调用方：`packages/core/src/subagent/tools.ts:1`。
  - 旧实现移除条件：`tools.ts` 不再 import `../attachments/transfer.js` 的运行值。
- [ ] **A3 迁 `service.ts`（403 行，0 SQL）**。ports 类型从 `Pick<ReturnType<typeof createSubagentDeliveryStore>, ...>` 改为 `@gugu/agent` 内声明的接口。
  - 前置条件：A1、A2 完成。
  - 切换顺序：先在 agent 声明接口并在 core 用 `satisfies` 校验现有实现，再移动实现体。
  - 调用方：`packages/core/src/runtime/agent-index.ts:93`（`createSubagentService`）、`apps/desktop/.../run/subagent-runtime.ts:21`、`apps/web-host/src/startup/agent.ts:33`。
  - 旧实现移除条件：core 侧 `subagent/service.ts` 只剩 re-export。
- [ ] **A4 迁 `tools.ts`（81 行，0 SQL）**。`createSubagentServiceTools`（`tools.ts:24`）的 `transfer` 形参改用 A2 的端口类型。
  - 调用方：`agent-index.ts:94`、`subagent-runtime.ts:35`、`apps/web-host/src/startup/agent.ts:33`；core 内部 `runtime/agent-tools-owner.ts:36` 以 type-only 动态 import 引用 `../subagent/tools.js`。
  - 旧实现移除条件：`agent-tools-owner.ts` 的类型引用指向 `@gugu/agent`。

### 阶段 B：端口化状态访问（75 处 SQL）

- [ ] **B1 在 `@gugu/agent` 声明写端口**。为 delivery / inbox / background-wait / peer-wait / wake-anchor / retention 各声明一个端口接口，方法名与现有实现保持一致，事务方法保留 `tx` 形参（`tx` 用不透明类型，core 侧断言为 `Kysely<Database>` / `Transaction<Database>`）。
  - 前置条件：阶段 A 完成，`createSubagentService` 的 ports 已不寄生 core 实现。
  - 兼容范围：签名只做「显式化」，不改语义；`commitTerminal`、`pruneConsumed`、`markConsumed`、`enqueueSession`、`enqueueReport`、`enqueueShell`、`enqueueBackgroundWait`、`registerBackgroundWait`、`claimBackgroundWait`、`writeBackgroundWakeAnchor`、`registerPeerWait`、`markSubagentExecutionRunning` 的 `tx` 首参必须原样保留。
- [ ] **B2 core 实现端口**。按文件顺序迁移：`delivery-store.ts`（27）→ `inbox.ts`（9）→ `background-wait.ts`（19）→ `peer-wait.ts`（13）→ `wake-anchor.ts`（3）→ `retention.ts`（4）。
  - 前置条件：B1 的接口通过现有实现的类型检查。
  - 切换顺序：先只读方法，再写方法，最后事务方法；每个文件迁完单独验证。
  - 方言处理：先定「一个方言无关端口 + 两个实现」还是「端口保留方言参数」，`PostgresAdapter` 分支（`inbox.ts:6`、`peer-wait.ts:5`）不能隐式退化。
  - retention 单独处理：`cleanupSubagentSessions` 自开事务、`createPostgresSubagentRetention` 自建连接，端口签名需显式表达「自持事务」，不能伪装成可加入外层事务。
- [ ] **B3 收敛 web-host 的第二套读端口实现**。`apps/web-host/src/modules/agent/run/store.ts:205-240` 的 5 个方法改为调用新端口，移除第 232 行对 `createSubagentDeliveryStore` 的回调。
  - 前置条件：B2 的 delivery / inbox / background-wait 端口可用。
  - 调用方：web-host 运行装配（`startup/agent.ts`、`run/lifecycle.ts`、`run/store.ts`、`run/reconstruct.ts`、`modules/im/gateway/agent/reconstruct.ts`）与 `apps/web-host/tests/agent/run/store.postgres.test.ts`。
- [ ] **B4 收敛 core 的 sqlite 读端口实现**。`packages/core/src/runtime/run-sqlite-store.ts:136-147` 同样改为端口调用；`run-sqlite-recovery.ts:203-206` 已消费这些方法，行为不得变化。

### 阶段 C：收尾

- [ ] **C1 core 内部引用点改导入**。13 个 `from '../subagent/...'` 的文件（`host/sessions.ts`、`im/desktop-inbox.ts`、`runtime/{agent-index,context-sqlite-source,run-sqlite-admission,run-sqlite-history,run-sqlite-store}.ts`、`sessions/{im-reply,index,native-inbox,reports,tool-event-details}.ts`、`terminals/agent-shell-tasks.ts`）加 `runtime/agent-tools-owner.ts:36`，共 14 处。
- [ ] **C2 保持导出面不变**。`packages/core/src/runtime/agent-index.ts:93-118`（`packages/core/package.json:48` 的 `./agent`）继续 re-export 同一批符号，外部调用方不改导入路径。
- [ ] **C3 测试迁移与登记**。`packages/core/tests/agent/subagent/{delivery-store,searcher}.test.ts` 随实现调整；`packages/core/tests/suites.json:7,12` 与 `docs/testing/metadata/runtime-packages-core.json` 同步更新。注意 `searcher.test.ts` 的实现已在 agent，测试仍在 core。
- [ ] **C4 文档硬链更新**。`docs/architecture/README.md:196`（`packages/core/src/subagent/inbox.ts`）与 `:198`（`background-wait.ts`）链接随文件位置更新；`docs/agent/13-SUBAGENT.md:94` 的事务描述在验收后复核。

## 风险和回退

- **事务原子性（最高风险）**。端口必须接受外层事务句柄并由 core 持有。若为了「干净」把 `tx` 从签名里去掉，`docs/agent/13-SUBAGENT.md:94` 的「后台等待和父 Run 终态同事务保存，领取和唤醒入队也在同一事务内完成」与 `docs/architecture/README.md:198` 的「反向回报在同一事务写入历史、收件箱和投递关系」会直接失效。19 个 `tx` 首参签名是回归护栏，迁移中不得减少。
- **双后端方言**。75 处全是裸 `sql` 模板，方言分支内联。端口化时若把方言判断上移到端口，会把 SQL 语义泄漏进 agent；若保留方言参数，端口签名会带后端标记。两种都要显式决定，不能靠默认值兜底。
- **两套实现不同步**。sqlite（core）与 postgres（web-host）两套读端口实现必须同批改完，否则会出现单端行为漂移，且这类漂移只在真实后端上暴露。
- **retention 的独立连接**。它不加入外层事务，误当成可共享事务的端口会引入并发删除与在途 Run 的竞态。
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

- 本文档的所有现状数字来自静态核对，**未运行构建与测试**；进入实施前需在基线提交上跑一次现有测试作为对照。
- 真实平台（IM）端到端验收不在本轮范围。
- 性能影响未评估：端口调用会引入一层间接，但 75 处 SQL 的查询形态不变。

### 工作量估算

| 阶段 | 估算 | 说明 |
| --- | --- | --- |
| A（A1–A4） | 约 0.5 天 | 三个纯函数已是函数级拆分，`createSubagentService` 已是端口形态 |
| B（B1–B4） | 3–5 天 | 新建写端口 + 改两套实现 + 75 处裸 SQL + retention 独立连接 |
| C（C1–C4） | 0.5–1 天 | 14 处引用、shim、测试与文档硬链 |

### 后续责任文档

- 实施完成后按 `docs/refactor/README.md` 移入 `completed/`，并更新 `docs/agent/13-SUBAGENT.md` 与 `docs/architecture/README.md` 的模块位置描述。
- 端口接口定型后，在 `docs/architecture/README.md` 补一张 subagent 端口归属表，避免再次出现「迁了一半」的状态。
