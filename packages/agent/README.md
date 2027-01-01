# @gugu/agent

从[运行时架构](../../docs/agent/02-ARCHITECTURE.md)看宿主边界。修改委派看[子 Agent](../../docs/agent/13-SUBAGENT.md)，修改客户端看[外部智能体](../../docs/agent/14-EXTERNAL-AGENTS.md)，排查投递看[多智能体协作](../../docs/agent/15-AGENT-COLLABORATION.md)。

独立内置 Agent 运行时包。与业务数据层（`@gugu/core`）、业务契约层（`@gugu/business-contracts`）、模型传输层（`@gugu/model-gateway`）及外部智能体适配包（`@gugu/external-agents`）职责分离，供 Desktop 与 Web Host 共用同一套运行入口与协议。

> 进度与路线图见 [PRD-AGENT-11](../../docs/prds/completed/%5B已完成%5DPRD-AGENT-11-Agent解耦与桌面智能体接入.md) 与 [Core 与 Agent 解耦及 Worker 迁移计划](../../docs/refactor/completed/%5B已完成%5DGugu-2.0-Core与Agent解耦及Worker迁移计划.md) §11。

Desktop、Web Host 与外部 Agent MCP 共用授权目录检索和结果投影。工具发现成功时提供原生 JSON，业务回执继续使用字段和自适应表格。工具定义、模型回执格式、参数校验与观测约定见[工具开发规范](./src/tools/README.md)。

## 子入口与职责

导入任一入口均不得自行启动监听或连接数据库。

| 入口 | 导出路径 | 职责与边界 |
| --- | --- | --- |
| `@gugu/agent` | `dist/index.js` | 运行时工厂（`createAgentRuntime`）及工具注册聚合，只依赖端口与契约 |
| `@gugu/agent/tools` | `dist/tools/index.js` | 工具注册表（`AgentToolRegistry`）与业务切片工具（项目、联系人、日历、笔记、画布及定时任务） |
| `@gugu/agent/protocol` | `dist/protocol/index.js` | **纯协议定义与 JSONL 帧编解码**；禁止引入 `@gugu/core`、数据库驱动、Electron、Fastify、`node:fs`/`http`/`child_process` |
| `@gugu/agent-host/worker` | `dist/worker/index.js` | 统一 Agent Worker 运行器（`createAgentWorker`）与显式启动的 stdio 传输循环（`runAgentWorkerStdio`） |

## 主要目录

```text
packages/agent/
├── package.json
├── tsconfig.json
├── README.md
├── src/
│   ├── index.ts              根入口：运行时工厂与装配
│   ├── protocol/             纯协议、版本协商、事件序号与编解码
│   ├── ports/                纯端口契约（业务、模型、存储、沙箱、宿主能力）
│   ├── tools/                工具注册表、能力发现与各域工具定义（经 @gugu/business-contracts 调用 Core）
│   ├── harness/              运行循环、提交、事件、通知、调度与恢复
│   ├── context/              规范化历史、压缩、前缀缓存锚点
│   ├── interactions/         提问、确认门与一次性消费契约
│   ├── sessions/             会话目录与状态投影
│   ├── subagent/             子 Agent 委派与交付收件箱
│   ├── memory/               记忆读写与清理规则
│   ├── rag/                  检索与上下文构建
│   ├── skills/               技能加载与可见性校验
│   ├── security/             命令风险分级与安全边界规则
│   └── providers/            对接 @gugu/model-gateway 的适配胶水
└── tests/
```

## 依赖方向

```text
Desktop / Web Host
        │
        ├── @gugu/agent-host ──► @gugu/agent-store ──► @gugu/database
        ├── @gugu/agent ──► @gugu/business-contracts
        │       └──► @gugu/model-gateway
        │
        └── @gugu/core  ──► @gugu/business-contracts
```

- **禁止** `@gugu/agent` 直接或传递依赖 `@gugu/core`、`electron`、`fastify`、`better-sqlite3`、`pg`。
- 业务事务、owner 校验、资源版本与操作收据（`core_operation_receipts`）由 Core 通过 `@gugu/business-contracts` 端口实现。
- 外部智能体（Codex / Antigravity / Claude Code）原生会话与驱动由 `@gugu/external-agents` 独立管理，不混入本包。

## 宿主接入

[统一宿主](../agent-host/README.md)持有 Worker 入口。[运行存储](../agent-store/README.md)实现双端事务。执行层只依赖端口。

新增或调整工具时遵循[工具开发规范](src/tools/README.md)，批量写入复用统一的确认流程。

- [桌面](../../apps/desktop/src/main/startup/agent.ts) 在账号子进程里调用 `createDesktopAgentWorker`。恢复、接单与关闭共享生命周期，持久化沿用 SQLite。
- [Web Host](../../apps/web-host/src/modules/agent/run/lifecycle.ts) 调用 `createAgentDispatchRuntime`，通过端口接入 PostgreSQL、Redis 和宿主权限检查。并发启动共享一次恢复，关闭时先停止接单。
- `createAgentWorker` 和 `runAgentWorkerStdio` 提供可选的 JSONL 传输。宿主必须提供可信授权和租约端口。内存事件只用于当前进程内续订。产品运行沿用各宿主的持久事件库。
- 业务工具由宿主注入授权后的实现。Core 仍依赖本包的运行契约和共享实现，Agent 不反向加载 Core。

## 图片回放

[共享缩放缓存](src/attachments/fitted-image-reader.ts)默认最多保留 20 项、合计 32 MiB，超预算按最近最少使用顺序淘汰。单张超限时只返回本次处理结果。每次命中前仍须按账号和会话授权、打开文件并核对大小与指纹。桌面运行时跨轮复用时还按扩展名和模型图片处理规格区分。上下文组装计时中的 `image_replay` 与 `build_area` 是 `assemble_messages` 的分项，统计时避免重复相加。

## 构建与测试

```bash
corepack pnpm --filter '@gugu/agent...' build
corepack pnpm --filter @gugu/agent typecheck
corepack pnpm --filter @gugu/agent test
```
