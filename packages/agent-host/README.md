# @gugu/agent-host

为 Desktop 和 WebHost 装配内置 Agent。业务数据和身份由宿主提供。协议定义属于 `@gugu/agent/protocol`，数据库事务属于 `@gugu/agent-store`。

| 公开入口 | 调用方 | 职责 |
| --- | --- | --- |
| [worker](src/worker/index.ts) | Desktop 启动、WebHost 调度 | 握手、代次、接单、恢复、取消、排空与 stdio 传输 |
| [sqlite](src/sqlite.ts) | Desktop Runner | 将可信会话端口、存储、协调与历史投影装配为单个运行实例 |
| [runtime](src/runtime.ts) | Desktop Runner、WebHost 重建 | 并行执行互不依赖的提交后消费者，全部结算后汇总异常 |

不要把原始凭据、连接对象或用户正文放进诊断字段。跨事务操作需有独立恢复依据。`runCommittedEffects` 只负责进程内任务结算，无法提供崩溃后的持久投递保证。

先构建共享依赖，再运行 `pnpm --filter @gugu/agent-host test`。双端联调与验收范围见[执行清单](../../docs/refactor/Gugu-2.0-Harness重构与Core收敛方案.md)。
