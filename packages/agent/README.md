# @gugu/agent

独立内置 Agent 运行时包。与业务数据层（`@gugu/core`）、业务契约层（`@gugu/business-contracts`）、模型传输层（`@gugu/model-gateway`）及外部智能体适配包（`@gugu/external-agents`）职责分离，供 Desktop、Web Host 及未来分布式 SaaS Worker 共用同一套运行入口与协议。

> 进度与路线图见 [PRD-AGENT-11](../../docs/prds/PRD-AGENT-11-Agent解耦与桌面智能体接入.md) 与 [Core 与 Agent 解耦及 Worker 迁移计划](../../docs/refactor/Gugu-2.0-Core与Agent解耦及Worker迁移计划.md) §11。

## 子入口与职责

导入任一入口均不得自行启动监听或连接数据库。

| 入口 | 导出路径 | 职责与边界 |
| --- | --- | --- |
| `@gugu/agent` | `dist/index.js` | 运行时工厂（`createAgentRuntime`）及工具注册聚合，只依赖端口与契约 |
| `@gugu/agent/tools` | `dist/tools/index.js` | 工具注册表（`AgentToolRegistry`）与业务切片工具（当前已落地项目读取与新增待办） |
| `@gugu/agent/protocol` | `dist/protocol/index.js` | **纯协议定义与 JSONL 帧编解码**；禁止引入 `@gugu/core`、数据库驱动、Electron、Fastify、`node:fs`/`http`/`child_process` |
| `@gugu/agent/worker` | `dist/worker/index.js` | 统一 Agent Worker 运行器（`createAgentWorker`）与显式启动的 stdio 传输循环（`runAgentWorkerStdio`） |

## 目标目录结构（完成迁出后）

```text
packages/agent/
├── package.json
├── tsconfig.json
├── README.md
├── src/
│   ├── index.ts              根入口：运行时工厂与装配
│   ├── protocol/             纯协议、版本协商、事件序号与编解码
│   ├── worker/               统一 Worker 生命周期、排空、健康检查与 stdio/IPC 传输
│   ├── ports/                纯端口契约（业务、模型、存储、沙箱、宿主能力）
│   ├── tools/                工具注册表、能力发现与各域工具定义（经 @gugu/business-contracts 调用 Core）
│   ├── runtime/              Run 循环、Runner、调度、取消与崩溃恢复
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
Desktop / Web Host / SaaS Worker
        │
        ├── @gugu/agent ──► @gugu/business-contracts
        │       └──► @gugu/model-gateway
        │
        └── @gugu/core  ──► @gugu/business-contracts
```

- **禁止** `@gugu/agent` 直接或传递依赖 `@gugu/core`、`electron`、`fastify`、`better-sqlite3`、`pg`。
- 业务事务、owner 校验、资源版本与操作收据（`core_operation_receipts`）由 Core 通过 `@gugu/business-contracts` 端口实现。
- 外部智能体（Codex / Antigravity / Claude Code）原生会话与驱动由 `@gugu/external-agents` 独立管理，不混入本包。

## 当前状态与迁移策略

- **已落地**：四子入口骨架、纯协议与编解码、`createAgentWorker` / `runAgentWorkerStdio`、项目读取与新增待办垂直切片工具。
- **待迁出**：`packages/core/src/agent/` 中现有运行循环、工具与重耦合模块正按「绞杀者模式」分 4 批迁入本包（详见迁移计划 §11）。迁出过程中保持单一事实来源，每迁出一块即在 Core 改为从 `@gugu/agent` 转发，不并行维护两套实现。

## 构建与测试

```bash
corepack pnpm --filter @gugu/agent build
corepack pnpm --filter @gugu/agent typecheck
corepack pnpm --filter @gugu/agent test
```
