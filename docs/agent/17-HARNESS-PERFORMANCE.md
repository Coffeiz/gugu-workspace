# Harness 性能优化与回归指南

[English](en/17-HARNESS-PERFORMANCE.md) · [专题索引](00-INDEX.md) · [运行架构](02-ARCHITECTURE.md) · [LoopScope](11-LOOPSCOPE.md)

共享 Harness 负责执行循环、终态提交与实时提醒判断。`@gugu/agent-store` 负责 SQLite 和 PostgreSQL 检查点事务。`@gugu/agent-host` 装配桌面运行时与双端 Worker 入口。Core 提供事务内业务操作。直接从所属包导入，原 `@gugu/core/agent` 已移除。 [性能记录](../devlog/2027-01-02-Harness与Core收敛.md)区分本地回放、客户端和网络耗时。SQLite 保留原自动检查点。

下文记录内置咕咕从打开会话到显示回复的运行路径，外部客户端只覆盖宿主管理与共用显示层。表内数值按所列工厂或调用点的默认值记录。测试列供定向回归，涉及计时、真实服务和升级的场景仍需按第 13 节测量。

## 1. 先确定等待发生在哪一步

```text
Desktop  IPC → Core Worker → SQLite 准入 ───────────┐
Web / IM → PostgreSQL 调度 → 按会话准入 → 租约 ────┴→ 上下文 → 模型 ↔ 工具
                                                         ↓
页面绘制 ← 消息投影与增量渲染 ← IPC 或 HTTP/SSE ← 持久事件与检查点
```

| 现象 | 第一个对照 | 下一步 |
| --- | --- | --- |
| 回到页面白屏 | 模块是否重挂、同键读了几次 | §2 区分列表、详情与历史校准 |
| 多会话依次才开始 | 比较入队、拿到名额、取得租约和模型开始时间 | §3 看是否同键，§7 查写回争用 |
| 一直准备回复 | 对齐上下文开始、发出请求和响应头 | §4、§8–9 查本地工作，§6 查连接 |
| 连续追问变慢 | 同模型同入口比较真实出站前缀与 usage | §5 核对断点和服务端读取 |
| 首字快但页面卡 | 比较首个正文事件、绘制与按键延迟 | §7、§10 分开观察提交批量和主线程 |
| 空闲后重开慢 | 分辨连接、进程、详情或检索副本被回收 | §6、§9、§11 查不同生命周期 |

页内 5 分钟快照、30 分钟上下文、180 秒连接和模型服务端前缀缓存各自独立。重启后首次连接也可能命中服务端缓存。

**专题跳转**　[上下文与预算](04-CONTEXT-ENGINEERING.md) · [检索](06-RAG-AND-KNOWLEDGE.md) · [运行恢复](10-RELIABILITY.md) · [子任务](13-SUBAGENT.md) · [外部客户端](14-EXTERNAL-AGENTS.md) · [时间线](16-AGENT-SESSION.md)

## 2. 会话恢复与首屏

| 实现位置 | 核心逻辑、参数与失效条件 | 回归入口 |
| --- | --- | --- |
| [desktop/shell/index.vue](../../apps/ui/src/desktop/shell/index.vue) · [AgentsPage.vue](../../apps/ui/src/desktop/external-agents/AgentsPage.vue) · [desktop/external-agents/index.vue](../../apps/ui/src/desktop/external-agents/index.vue) · [useExternalAgents.ts](../../apps/ui/src/desktop/external-agents/composables/useExternalAgents.ts) · [sessionLifecycle.ts](../../apps/ui/src/shared/components/common/chat/sessions/sessionLifecycle.ts) | 首次模块与数据共用 `SkeletonGate`。智能体页保留三栏和内嵌聊天。隐藏时保留订阅，暂停额度轮询、异常核对与已读副作用。内置详情由 GuguChat 恢复。`useSessionListRefresh` 合并 160 ms 内的刷新，执行中变脏再补一轮，作用域销毁取消定时器。 | [session-list-recovery.test.ts](../../apps/ui/tests/desktop/session-list-recovery.test.ts) · [useChatSession.test.ts](../../apps/ui/tests/chat/composables/useChatSession.test.ts) |
| [inFlightReads.ts](../../apps/ui/src/shared/utils/inFlightReads.ts) · [agent-session-transport.ts](../../apps/ui/src/desktop/shell/agent-session-transport.ts) · [shared/api/client.ts](../../apps/ui/src/shared/api/client.ts) | `createInFlightReads` 只合并同一身份、同一键的在途读取。Desktop IPC 与 Web GET 各自接入，消费者拿独立结果。身份切换、写入前后和桌面目标会话事件使相关读取失效。旧请求完成不能移除新请求。 | [apiInFlightDedup.test.ts](../../apps/ui/tests/services/apiInFlightDedup.test.ts) |
| [useSessionSnapshots.ts](../../apps/ui/src/shared/components/common/chat/sessions/useSessionSnapshots.ts) · [useChatSessions.ts](../../apps/ui/src/shared/components/common/chat/sessions/useChatSessions.ts) · [useExternalAgents.ts](../../apps/ui/src/desktop/external-agents/composables/useExternalAgents.ts) | 先画目标快照，校准历史后再接交互和续流。内置缓存 4 个会话、5 分钟。外部详情和滚动位置各 24 项，默认无时间过期。超限淘汰，清理身份状态时不可跨账号回填。 | [useSessionSnapshots.test.ts](../../apps/ui/tests/chat/composables/useSessionSnapshots.test.ts) · [useChatSessions.test.ts](../../apps/ui/tests/chat/composables/useChatSessions.test.ts) |
| [sessions/desktop.ts](../../packages/core/src/sessions/desktop.ts) · [agent/chat/read.ts](../../apps/web-host/src/modules/agent/chat/read.ts) · [history-page.ts](../../packages/agent/src/sessions/history-page.ts) | `readDesktopAgentHistoryPage` 按 `message_seq` 倒序取 21 行，展示 20 行。`createAgentMessageHistory` 默认 50，限制 1–200。`projectAgentHistoryPage` 还原正序。区分前插、向后补拉和空游标页，不能用 UI 页长截断模型历史。 | [desktop-inbox.test.ts](../../packages/core/tests/im/desktop-inbox.test.ts) · [message-history.test.ts](../../apps/web-host/tests/agent/sessions/message-history.test.ts) |

## 3. 运行准入和并发

| 实现位置 | 核心逻辑、参数与失效条件 | 回归入口 |
| --- | --- | --- |
| [admission.ts](../../apps/web-host/src/workers/admission.ts) · [app.ts](../../apps/web-host/src/startup/app.ts) · [lifecycle.ts](../../apps/web-host/src/modules/agent/run/lifecycle.ts) · [bootstrap.ts](../../apps/web-host/src/modules/im/gateway/bootstrap.ts) · [recover.ts](../../apps/web-host/src/modules/im/gateway/interactions/recover.ts) | WebHost 进程共享 `createSessionWorker`，普通 Web、IM 和恢复路径按 `ownerId` + `sessionId` 互斥，最多 5 个不同键。同键先进先出，完成后剩余任务排回队尾。子运行走独立路径，跨进程仍依赖数据库租约。 | [worker-admission.test.ts](../../apps/web-host/tests/workers/worker-admission.test.ts) · [dispatch-harness.integration.test.ts](../../apps/web-host/tests/agent/run/dispatch-harness.integration.test.ts) |
| [dispatch-supervisor.ts](../../packages/agent/src/harness/scheduling/dispatch-supervisor.ts) · [dispatch-worker.ts](../../packages/agent/src/harness/scheduling/dispatch-worker.ts) | `createAgentDispatchSupervisor` 合并唤醒，默认 30 s 恢复扫描、并发 8，`listReady`(100)。扫描并发和实际准入分别限流。`createAgentDispatchWorker` 在准入后取得执行租约。验证重复通知、取消、抢占和故障恢复。 | [dispatch-supervisor.test.ts](../../packages/core/tests/agent/run/dispatch-supervisor.test.ts) · [dispatch-worker.test.ts](../../packages/core/tests/agent/run/dispatch-worker.test.ts) |
| [modules/agent/run/runner.ts](../../apps/desktop/src/main/modules/agent/run/runner.ts) · [admission.ts](../../packages/agent-store/src/run/sqlite/admission.ts) · [coordination.ts](../../packages/agent-store/src/run/sqlite/coordination.ts) | Desktop 的 `createDesktopAgentRuns` 管理运行实例，`registerSqliteAgentRun` 保护本地写入。不同会话可并行等待模型，同会话检查活动运行和排队。SQLite 短写事务仍会竞争，不能套用 Web 的 5 路上限。 | [sqlite-session-ownership.test.ts](../../packages/core/tests/agent/run/sqlite-session-ownership.test.ts) · [sqlite-run-store.test.ts](../../packages/core/tests/agent/run/sqlite-run-store.test.ts) |
| [prepare.ts](../../apps/web-host/src/modules/agent/chat/prepare.ts) · [postgres-history.ts](../../packages/core/src/sessions/postgres-history.ts) · [usage.ts](../../packages/agent-store/src/run/postgres/usage.ts) | PostgreSQL 新建会话按账号协调事务锁，避免并发创建争抢。写回先处理用量再入队索引，核对 FOR KEY SHARE 和事务顺序。已有会话不应整轮持有账号锁。 | [chat.integration.test.ts](../../apps/web-host/tests/host/main/agent/chat.integration.test.ts) · [retention.test.ts](../../apps/web-host/tests/im/gateway/agent/retention.test.ts) |

## 4. 上下文与历史复用

| 实现位置 | 核心逻辑、参数与失效条件 | 回归入口 |
| --- | --- | --- |
| [context-source.ts](../../apps/desktop/src/main/modules/agent/context/context-source.ts) · [agent/run/reconstruct.ts](../../apps/web-host/src/modules/agent/run/reconstruct.ts) · [gateway/agent/reconstruct.ts](../../apps/web-host/src/modules/im/gateway/agent/reconstruct.ts) · [prepare.ts](../../packages/agent/src/context/prepare.ts) · [observation.ts](../../packages/agent/src/observation.ts) | Desktop、Web、IM 经 `prepareRunContextSources` 与 `observeContextLoad` 分来源计时。独立读取可重叠。`discoverToolsAndRecall` 并发发现工具与召回，取消向下传播，端口结束前释放短事务和连接。 | [preparation.test.ts](../../packages/core/tests/agent/context/preparation.test.ts) · [history-preparation.test.ts](../../packages/core/tests/agent/context/history-preparation.test.ts) |
| [prepare.ts](../../packages/agent/src/context/prepare.ts) · [assemble.ts](../../packages/agent/src/context/assemble.ts) | `ensureSessionSnapshot` 复用系统提示与会话信息。`snapshotIsUsable` 要求版本 3、内容完整、未过期，核对传入的语言、工作区绑定和访问范围摘要。默认空闲 30 分钟。显式 `invalidateSessionSnapshot` 或不匹配后重建，动态输入按本轮追加。 | [session-snapshot.test.ts](../../packages/core/tests/agent/context/session-snapshot.test.ts) · [snapshot-codec.test.ts](../../packages/core/tests/agent/context/snapshot-codec.test.ts) |
| [assemble.ts](../../packages/agent/src/context/assemble.ts) · [compaction.ts](../../packages/agent/src/context/compaction.ts) | `prepareContext` 按历史水位恢复，避免重复注入当前消息。`resolveCompactionLimits` 给输出预留 min(`maxOutputTokens`, `contextTokens` − 1)，其余为输入预算。压缩或溢出裁剪后重验历史边界、工具对和前缀。 | [budget-compaction-reflection.test.ts](../../packages/core/tests/agent/context/budget-compaction-reflection.test.ts) · [history-preparation.test.ts](../../packages/core/tests/agent/context/history-preparation.test.ts) |
| [fitted-image-reader.ts](../../packages/agent/src/attachments/fitted-image-reader.ts) · [modules/agent/run/runner.ts](../../apps/desktop/src/main/modules/agent/run/runner.ts) · [history-images.ts](../../apps/web-host/src/modules/agent/context/history-images.ts) | `createFittedImageCache` 的 `readAndFit` 默认 LRU 20 项、总量 32 MiB，超大单项不入缓存。先授权并打开，再比对文件类型、大小、设备、inode、mtime 和 ctime。规格或文件变化需重新适配。Desktop 在 `createDesktopAgentRuns` 内跨轮复用，键含账号、会话、附件、扩展名和模型规格，Web 跟随 `createWebHistoryImageReplayPort` 的实例。 | [image-replay.test.ts](../../packages/core/tests/agent/context/image-replay.test.ts) · [history-images.test.ts](../../apps/web-host/tests/agent/context/history-images.test.ts) |
| [budget.ts](../../packages/agent/src/context/budget.ts) · [assemble.ts](../../packages/agent/src/context/assemble.ts) · [history-compaction.ts](../../packages/agent/src/harness/persistence/history-compaction.ts) | `shouldCompact` 在有效 `contextInput` 达窗口 85% 时触发预压缩判断，未知用量不触发。上次失败后增长不足 8,000 token 时延后重试。厂商溢出恢复单独处理。 | [budget-compaction-reflection.test.ts](../../packages/core/tests/agent/context/budget-compaction-reflection.test.ts) |

## 5. 模型前缀与缓存命中

| 实现位置 | 核心逻辑、参数与失效条件 | 回归入口 |
| --- | --- | --- |
| [assemble.ts](../../packages/agent/src/context/assemble.ts) · [runtime.ts](../../packages/agent/src/providers/runtime.ts) · [cache.ts](../../packages/model-gateway/src/providers/cache.ts) | `buildFixedRequestPrefix` 把固定部分与动态检索分开。`prepareAnthropicCache` 去旧标记，按协议消息顺序计算链式摘要。单锚点取稳定尾部，多锚点候选为基线、继承点、稳定尾部，去重后只在 active 模式标记。厂商、格式、模型、策略或前缀不匹配时重选。 | [anthropic.test.ts](../../packages/core/tests/agent/providers/anthropic.test.ts) · [runtime.test.ts](../../packages/core/tests/agent/providers/runtime.test.ts) |
| [cache.ts](../../packages/model-gateway/src/providers/cache.ts) · [cache-probe.ts](../../packages/model-gateway/src/providers/cache-probe.ts) | MiniMax 的 Anthropic 路径允许跨过历史内联图片，跳过末尾含图消息，图片内容参与摘要。其他策略在首个易变图片处截断可标记范围。`providerCacheDiagnostics` 检查真实请求。工具参数、系统提示或入口变化时先比较实际前缀，保留原始消息顺序。 | [anthropic.test.ts](../../packages/core/tests/agent/providers/anthropic.test.ts) · [image-replay.test.ts](../../packages/core/tests/agent/context/image-replay.test.ts) |
| [runtime.ts](../../packages/agent/src/providers/runtime.ts) · [cache.ts](../../packages/model-gateway/src/providers/cache.ts) | 分支请求开启 `cacheSingleflight`、支持缓存且 `stableRequestFingerprint` 有效时，`InProcessPrefixCoordinator` 按账号、厂商、协议、端点、凭据与指纹摘要排队。仅同一协调器和键生效。取消等待时仍须释放顺序，不能向不同请求复用模型答案。 | [runtime.test.ts](../../packages/core/tests/agent/providers/runtime.test.ts) |

## 6. 模型连接与宿主 RPC

| 实现位置 | 核心逻辑、参数与失效条件 | 回归入口 |
| --- | --- | --- |
| [client-pool.ts](../../packages/model-gateway/src/providers/client-pool.ts) · [runtime.ts](../../packages/agent/src/providers/runtime.ts) · [modules/agent/run/runner.ts](../../apps/desktop/src/main/modules/agent/run/runner.ts) · [agent.ts](../../apps/web-host/src/startup/agent.ts) | `createModelTransportPool` 设置空闲 180 s，每池 128 项，每账号 8 项。`providerConfigKey` 包含协议、地址、凭据、请求头、超时与网络身份摘要。租用结束释放，满载使用私有连接。Desktop 仅给非云、非 Desktop BYOK 路径注入此工作区池，切账号或关闭时释放。 | [transport.test.ts](../../packages/core/tests/agent/providers/transport.test.ts) · [runtime.test.ts](../../packages/core/tests/agent/providers/runtime.test.ts) |
| [app.ts](../../apps/web-host/src/startup/app.ts) · [bootstrap.ts](../../apps/web-host/src/modules/im/gateway/bootstrap.ts) · [resources.ts](../../apps/web-host/src/modules/im/gateway/agent/resources.ts) | Web 普通服务与 IM 分别建池并关闭。IM 没有自定义 `transportFactory` 时可用共享池，`bindTransport` 每轮重绑授权。授权撤销、网络身份变化、远端主动断开都要独立验证。 | [transport.test.ts](../../packages/core/tests/agent/providers/transport.test.ts) · [agent-rag-transport.test.ts](../../apps/web-host/tests/byok/agent-rag-transport.test.ts) |
| [desktop-proxy-requests.ts](../../packages/core/src/runtime/desktop-proxy-requests.ts) · [worker.ts](../../packages/agent-host/src/desktop/worker.ts) · [system-proxy.ts](../../apps/desktop/src/main/adapters/network/system-proxy.ts) · [desktop-model-transport.ts](../../packages/core/src/runtime/desktop-model-transport.ts) | Desktop Worker 用 `shareDesktopProxyRequests` 合并同源未完成查询。单个取消只移除该等待者，最后一人离开才中止底层操作。完成即删除。连接和隧道保活不延长系统代理决策，不跳过地址校验。 | [desktop-host-method-policy.test.ts](../../packages/core/tests/runtime/desktop-host-method-policy.test.ts) · [transport.test.ts](../../packages/core/tests/agent/providers/transport.test.ts) |

## 7. 检查点和事件持久化

| 实现位置 | 核心逻辑、参数与失效条件 | 回归入口 |
| --- | --- | --- |
| [coordinator.ts](../../packages/agent/src/harness/execution/coordinator.ts) · [store.ts](../../packages/agent-store/src/run/sqlite/store.ts) · [PostgreSQL store.ts](../../packages/agent-store/src/run/postgres/store.ts) | `createAgentRunner` 在准备阶段没有追加内容时保留已有上下文密文，状态和事件继续提交。引导、子任务回执或收件箱有新增时必须同步更新上下文，恢复时不能重复消费。 | [engine.test.ts](../../packages/core/tests/agent/run/engine.test.ts) · [sqlite-run-store.test.ts](../../packages/core/tests/agent/run/sqlite-run-store.test.ts) |
| [checkpoint-worker.ts](../../packages/agent/src/harness/persistence/checkpoint-worker.ts) · [codec.ts](../../packages/agent/src/harness/persistence/codec.ts) · [store.ts](../../packages/agent-store/src/run/sqlite/store.ts) · [PostgreSQL store.ts](../../packages/agent-store/src/run/postgres/store.ts) | `createBackgroundCheckpointCodec` 将上下文编码放入 Worker。`createAgentRunCodec` 在启用压缩、JSON.length ≥ 16,384 且 UTF-8 ≤ 32 MiB 时尝试 gzip 级别 1，仅保留更小结果。旧格式可读，认证后限额解压。异常、身份错配和超限不得绕过验证。 | [run-codec.test.ts](../../packages/core/tests/agent/run/run-codec.test.ts) · [sqlite-run-store.test.ts](../../packages/core/tests/agent/run/sqlite-run-store.test.ts) |
| [coordinator.ts](../../packages/agent/src/harness/execution/coordinator.ts) · [event-stream.ts](../../packages/agent/src/harness/events/event-stream.ts) | 文本累计到 256 个字符串单位或 200 ms 即触发 `flushPendingToken`，推进用量游标前先提交正文。`createAgentRunEventStream` 按序号读取，依赖唤醒并默认每 10 s 轮询补查。恢复应覆盖断连、游标重复和最终小块。 | [stream-commit.test.ts](../../packages/core/tests/agent/run/stream-commit.test.ts) · [core/tests/agent/run/event-stream.test.ts](../../packages/core/tests/agent/run/event-stream.test.ts) · [web-host/tests/agent/run/event-stream.test.ts](../../apps/web-host/tests/agent/run/event-stream.test.ts) |

### 最后一段文本到完成通知

1. 以最后一次成功的 provider timing 事件作为模型结束。末字可能早于用量和工具事件。llm 跨度可能包含持久化回合写入，三者应分开统计。
2. [模型回合](../../packages/agent/src/harness/execution/provider-round.ts)在条件允许时将用量随回合结束合并提交。中断和异常路径保留用量游标。[准备计划](../../packages/agent/src/harness/persistence/prepare.ts)一次算出通知资格，[提交](../../packages/agent/src/harness/persistence/commit.ts)等存储成功再发布并调用可选的实时回调。两个生产 Store 都在写入时校验租约，不具备该保证的端口仍需预检。
3. [历史投影](../../packages/agent/src/harness/persistence/history-projection.ts)按序号读取本次锚点，进入事务后重新核验归属、版本和用户消息。历史、检查点、事件和必要意图同事务保存。[桌面续接清理](../../packages/agent-store/src/run/sqlite/continuation.ts)仅删除该用户同会话已结束的旧记录。区分准备和删除耗时。保留自动 WAL 检查点，额外空闲检查点增加了维护时间，未见稳定收益。
4. 桌面选窗，Web 消费实时终态。[展示前](../../apps/ui/src/shared/utils/chatReplySound.ts)重新读取账号、当前视图和偏好。浏览器具备 Web Locks 与摘要能力时用短期指纹跨标签去重（256 条、60 秒），内存集合只覆盖单个渲染进程。回放与快照静音。即使请求 `eventsOnly`，等待、丢失终态或流中断仍补读历史。
5. [桌面后处理](../../packages/agent-host/src/sqlite/effects.ts)从持久记录恢复。Worker 默认并发 2，SQLite 认领租约 120 秒，发送前失败依次退避 1、10、60 秒，发送后回执丢失标记 unknown。已接受或拒绝的记录保留七天。Web 反思区间与会话历史共用事务。投递与反思耗时分开统计。

对齐 `run.committed` 和 `run.published` 或 `run.publish_failed`，再看 `notification.decided`、`notification.requested`。请求播放的时间不能代表实际听到提示音的时间。[LoopScope](../../packages/loopscope/src/trace.ts)按 100 ms 合并活跃快照，终态立即调度。[Host 桥](../../packages/agent-host/src/observation/)将编码移到 Worker。比较事件时间时需与 Collector 到达时间区分。

`Agent final commit` 内依次查看 `checkpoint_ms` → `projection_ms` → `transaction_setup_ms` → `outbox_ms` → `continuation_ms` → `history_ms` → `release_ms` → `commit_ms`。两端采集范围有差异，缺失值不要计零。样本和限制见[开发记录](../devlog/2027-01-02-Harness与Core收敛.md)。

## 8. 索引与记忆写入

| 实现位置 | 核心逻辑、参数与失效条件 | 回归入口 |
| --- | --- | --- |
| [sqlite-history.ts](../../packages/core/src/sessions/sqlite-history.ts) · [postgres-jobs.ts](../../packages/core/src/rag/postgres-jobs.ts) · [rebuild-worker.ts](../../packages/core/src/rag/rebuild-worker.ts) | `enqueueSessionIndex` 在业务事务内合并同一会话变更，保留最早历史水位。PostgreSQL 锁任务行。未建基线或已有全量任务时全量优先。`createSqlRagRebuildWorker` 以代次判断完成，不能吞掉处理中到达的更新。 | [global-search-sessions.test.ts](../../packages/core/tests/unit/data/global-search-sessions.test.ts) · [jobs.postgres.test.ts](../../apps/web-host/tests/agent/rag/jobs.postgres.test.ts) |
| [session-index-source.ts](../../packages/core/src/rag/session-index-source.ts) · [persistent-writer.ts](../../packages/core/src/rag/persistent-writer.ts) | `createSessionRagSource` 和 `createSqlRagPersistentIndexWriter` 跳过仅会话更新时间变化的旧消息。正文、邻接上下文、范围、撤回、删除和压缩水位仍参与更新。减少写放大后仍需读取相关历史。 | [global-search-sessions.test.ts](../../packages/core/tests/unit/data/global-search-sessions.test.ts) · [jobs.postgres.test.ts](../../apps/web-host/tests/agent/rag/jobs.postgres.test.ts) |
| [agent-sqlite.ts](../../packages/core/src/memory/agent-sqlite.ts) · [rebuild-worker.ts](../../packages/core/src/rag/rebuild-worker.ts) · [indexing.ts](../../apps/web-host/src/modules/agent/memory/indexing.ts) | Desktop 从同一账号快照取投影和版本，`reconcileSqliteMemoryIndex` 核对任务代次、完成态与版本。缺收据或不一致要重建，修改、遗忘及撤回及时失效。Web 走独立记忆索引入口，不能套用 SQLite 收据判断。 | [context-builder.test.ts](../../packages/core/tests/agent/rag/context-builder.test.ts) · [memory.test.ts](../../apps/web-host/tests/agent/rag/memory.test.ts) |

## 9. 检索与向量缓存

| 实现位置 | 核心逻辑、参数与失效条件 | 回归入口 |
| --- | --- | --- |
| [context-builder.ts](../../packages/core/src/rag/context-builder.ts) · [context.ts](../../apps/web-host/src/modules/agent/rag/context.ts) · [rag.ts](../../apps/web-host/src/modules/im/gateway/agent/rag.ts) | `createAgentRagContextBuilder` 与 Web 适配共用主人检索，`createPostgresImRagContextBuilder` 单独核验投递权限和群范围。自动召回按置信度取最多 5 项，排除已注入内容。Web IM 的 10 s 截止触发中止，区分超时与晚到结果。 | [context.test.ts](../../apps/web-host/tests/agent/rag/context.test.ts) · [rag.test.ts](../../apps/web-host/tests/im/gateway/agent/rag.test.ts) |
| [automatic-corpus.ts](../../packages/agent/src/rag/automatic-corpus.ts) · [lexical-index.ts](../../packages/agent/src/rag/lexical-index.ts) · [sqlite-owner.ts](../../packages/core/src/rag/sqlite-owner.ts) | `prepareAutomaticRagCorpus` 按数据库、账号和授权范围绑定词法索引。未就绪返回 `index_warming`。多范围缓存最多 4 项、合计 50,000 文档，超大索引不驻留。Desktop 的 `startSqliteOwnerCorpus` 每页 128 行并主动让出线程，本连接消费脏行，外部提交改变 data_version 后重新加载。 | [context-builder.test.ts](../../packages/core/tests/agent/rag/context-builder.test.ts) · [scoped-search.test.ts](../../packages/core/tests/agent/rag/scoped-search.test.ts) |
| [context-builder.ts](../../packages/core/src/rag/context-builder.ts) · [persistent-index.ts](../../packages/core/src/rag/persistent-index.ts) · [scoped-search.ts](../../packages/agent/src/rag/scoped-search.ts) | `createSqlRagPersistentIndexReader` 仅在启用 `cacheSqliteOwner` 且为无附属范围的 owner 查询时复用最近快照。按数据库、账号、代次检查，发布前复查代次和并发替换。超过 50,000 文档不缓存。群、成员、项目与 PostgreSQL 走对应权限查询。 | [snapshot-capacity.test.ts](../../packages/core/tests/agent/rag/snapshot-capacity.test.ts) · [scoped-search.test.ts](../../packages/core/tests/agent/rag/scoped-search.test.ts) · [context-builder.test.ts](../../packages/core/tests/agent/rag/context-builder.test.ts) |
| [index-cache-service.ts](../../packages/agent/src/rag/index-cache-service.ts) · [snapshot-cache.ts](../../packages/agent/src/rag/snapshot-cache.ts) · [memory-loader.ts](../../packages/agent/src/rag/memory-loader.ts) · [vector-reader.ts](../../packages/agent/src/rag/vector-reader.ts) | `RagIndexCacheService` 和 `RagSnapshotCache` 默认 30 分钟，按范围和版本判定。记忆文档 LRU 256 项、滑动 30 分钟，解析向量文件的缓存各 8 项，无时间过期但校验内容哈希。缓存不授予访问权。 | [service-cache.test.ts](../../packages/core/tests/agent/rag/service-cache.test.ts) · [memory-loader.test.ts](../../packages/core/tests/agent/rag/memory-loader.test.ts) · [ttl-cache.test.ts](../../packages/core/tests/agent/rag/ttl-cache.test.ts) |
| [query-embedding.ts](../../packages/agent/src/rag/query-embedding.ts) · [scoped-search.ts](../../packages/agent/src/rag/scoped-search.ts) · [agent-sqlite.ts](../../packages/core/src/memory/agent-sqlite.ts) | `embedRagQuery` 传入 `cacheOwnerId` 才缓存，键含账号、模型配置和规范化查询。64 项、创建后 5 分钟，网络截止 4 s，响应上限 2 MiB。失败不当成功缓存。`createScopedRagSearch` 限制 1–50，向量不可用时核对词法召回及权限。 | [query-embedding.test.ts](../../packages/core/tests/agent/rag/query-embedding.test.ts) · [scoped-search.test.ts](../../packages/core/tests/agent/rag/scoped-search.test.ts) · [sqlite-context.test.ts](../../packages/core/tests/agent/memory/sqlite-context.test.ts) |
| [owner-worker.ts](../../packages/core/src/rag/owner-worker.ts) · [node-jieba.ts](../../packages/agent/src/rag/node-jieba.ts) | Desktop owner 检索 Worker 完成任务后 600 s 释放临时快照，再次收到任务时取消旧定时器。`getAgentRagJieba` 在当前执行环境内复用分词器。清空快照不等于退出线程或跨线程共享词典。 | [context-builder.test.ts](../../packages/core/tests/agent/rag/context-builder.test.ts) · [tokenizer.test.ts](../../packages/core/tests/agent/rag/tokenizer.test.ts) |

## 10. 流式显示、滚动与输入

| 实现位置 | 核心逻辑、参数与失效条件 | 回归入口 |
| --- | --- | --- |
| [agent/run/stream.ts](../../packages/agent-host/src/postgres/stream.ts) · [chat-sse.ts](../../packages/agent/src/chat-sse.ts) · [useChatStream.ts](../../apps/ui/src/shared/components/common/chat/run/useChatStream.ts) · [agent-session-transport.ts](../../apps/ui/src/desktop/shell/agent-session-transport.ts) | Web 的 Redis 唤醒接事件流，`encodeAgentChatSse` 负责编码。Desktop 走宿主传输。`useChatStream` 区分历史恢复和实时事件，切换会话时防止旧流污染新详情。首个状态事件、正文到达与 DOM 绘制分别计时。 | [useChatStream.test.ts](../../apps/ui/tests/chat/composables/useChatStream.test.ts) · [agent-session-stream.test.ts](../../apps/desktop/tests/agent-session-stream.test.ts) |
| [useStreamText.ts](../../apps/ui/src/shared/components/common/chat/run/useStreamText.ts) · [ChatMessageRow.vue](../../apps/ui/src/shared/components/common/chat/messages/ChatMessageRow.vue) · [ExternalReply.vue](../../apps/ui/src/desktop/external-agents/components/ExternalReply.vue) | `useStreamText` 按字素推进，基础 25 ms 播 5 个，按 12 批追赶，流式基础批量最多 32。可见长度达到 2,048 后流式间隔与批量都翻倍，智能视图范围单独处理。替换消息、非追加更新、结束和卸载时检查计时器与末尾完整性。 | [useStreamText.test.ts](../../apps/ui/tests/chat/composables/useStreamText.test.ts) |
| [markdown.ts](../../apps/ui/src/shared/components/common/chat/messages/markdown.ts) · [useStreamText.ts](../../apps/ui/src/shared/components/common/chat/run/useStreamText.ts) · [markdownStreamMotion.ts](../../apps/ui/src/shared/components/common/content/markdownStreamMotion.ts) | `useAssistantMarkdown` 每条回复独立复用 `createStreamMarkdownRenderer`。尾部满 1,024 后寻找安全段落边界。语言或前缀变更清空。围栏、引用定义、HTML、数学块或 gugu-ui 等走整体解析。`createMarkdownStreamMotion` 仅动画末尾最多 24 个片段，持续 260 ms，避免重包历史节点。 | [useStreamText.test.ts](../../apps/ui/tests/chat/composables/useStreamText.test.ts) · [GuguChatMessageListScroll.test.ts](../../apps/ui/tests/chat/GuguChatMessageListScroll.test.ts) |
| [streamPaint.ts](../../apps/ui/src/shared/components/common/chat/run/streamPaint.ts) · [toolActivity.ts](../../apps/ui/src/shared/components/common/chat/messages/tools/toolActivity.ts) · [markdownStreamMotion.ts](../../apps/ui/src/shared/components/common/content/markdownStreamMotion.ts) · [markdownTableViewport.ts](../../apps/ui/src/shared/components/common/content/markdownTableViewport.ts) | 流式展示在 beforeinput 后 120 ms 内按 75 ms 调度，覆盖长回复的 50 ms 间隔，批量取基础值的三倍，可见窗口共用下一帧。离页只暂停展示，返回对齐最新正文。复用 260 ms 内的动画片段。正文空与非空切换时重新分组。待解析的 Markdown 尾部达到 512 个 UTF-16 单元后，普通竖线表格可复用完整行。表头内容、列宽、主题或视口变化时重新检查浮动表头。始终执行 HTML 消毒。 | [streamPerformance.test.ts](../../apps/ui/tests/chat/streamPerformance.test.ts) |
| [ChatMessageList.vue](../../apps/ui/src/shared/components/common/chat/messages/ChatMessageList.vue) · [sessionLifecycle.ts](../../apps/ui/src/shared/components/common/chat/sessions/sessionLifecycle.ts) | 按消息身份与偏移恢复阅读锚点，历史前插补偿高度，无锚点再跟随底部。KeepAlive 停用时忽略零偏移，激活时按贴底状态或原偏移恢复，重新测量复用行。480 ms 是布局揭示等待上限。验证长表格反复变高、工作摘要折叠、外部会话恢复和末行可达性。 | [GuguChatMessageListScroll.test.ts](../../apps/ui/tests/chat/GuguChatMessageListScroll.test.ts) · [chat-session-scroll.spec.ts](../../apps/ui/e2e/chat-session-scroll.spec.ts) |

切页恢复时消息行的同步测量与 ResizeObserver 均保留小数布局高度，避免视口上方多行的舍入误差累加。用 `apps/ui/e2e/chat-session-scroll.spec.ts` 分别检查内置和外部会话的首帧位置。

## 11. 子任务与外部客户端资源

| 实现位置 | 核心逻辑、参数与失效条件 | 回归入口 |
| --- | --- | --- |
| [background-wait.ts](../../packages/agent/src/subagent/state/background-wait.ts) · [background-wait.ts](../../packages/agent-store/src/subagent/background-wait.ts) · [peer-wait.ts](../../packages/agent-store/src/subagent/peer-wait.ts) | `registerBackgroundWait` 将后台等待与父运行终态同事务登记，按原执行和交付身份唤醒，避免父循环持续占用。重试、超时、取消、回滚和续聊须避免重复交付。前台等待仍可能占用时间。 | [delivery-store.test.ts](../../packages/core/tests/agent/subagent/delivery-store.test.ts) · [searcher.test.ts](../../packages/core/tests/agent/subagent/searcher.test.ts) |
| [session-pool.ts](../../packages/external-agents/src/server/session-pool.ts) · [external-agents/src/server/index.ts](../../packages/external-agents/src/server/index.ts) | 仅 Desktop。`SessionPool` 对空闲预热进程和已绑定进程分别保留 1 和 3 个空闲槽，默认 10 分钟。预热复用核对驱动、实例、工作区、身份、审批和 MCP 状态及代次。失配或过期需重新建立。不能把空闲上限视为活跃会话数。 | [session-pool-ttl.test.ts](../../packages/external-agents/tests/session-pool-ttl.test.ts) |
| [session-cache.ts](../../packages/external-agents/src/server/session-cache.ts) · [idle-resources.ts](../../packages/external-agents/src/server/idle-resources.ts) · [0111_external_question_indexes.ts](../../packages/database/src/migrations/0111_external_question_indexes.ts) | Desktop 的 `SessionCache` 为空闲可回放详情设置 12 项、64 MiB、10 分钟预算，回收详情时保留列表预览。核对不可回放保护。SQLite 0111 仅补问答范围与请求引用索引，保留 0110 校验和。验证升级后列表和历史可读。 | [session-pool-ttl.test.ts](../../packages/external-agents/tests/session-pool-ttl.test.ts) · [questions.test.ts](../../packages/external-agents/tests/questions.test.ts) |
| [chat-fab-window.ts](../../apps/desktop/src/main/platform/chat-fab-window.ts) · [memory-pressure.ts](../../apps/desktop/src/main/platform/memory-pressure.ts) | Desktop 的 `releaseHidden` 检查隐藏窗口移交和回收条件，正常等待 600 s，压力路径可提早处理。macOS 的 `watchMemoryPressure` 每次检查结束 15 s 后再查，重复非零级别在 60 s 内合并。验证带草稿隐藏、重新打开和压力解除。 | [chat-fab-window.test.ts](../../apps/desktop/tests/chat-fab-window.test.ts) · [memory-pressure.test.ts](../../apps/desktop/tests/memory-pressure.test.ts) |

## 12. LoopScope 诊断

| 实现位置 | 核心逻辑、参数与失效条件 | 回归入口 |
| --- | --- | --- |
| [observation.ts](../../packages/agent/src/observation.ts) · [coordinator.ts](../../packages/agent/src/harness/execution/coordinator.ts) · [assemble.ts](../../packages/agent/src/context/assemble.ts) | 按 run、round 与父子 span 对齐 Agent context load、Agent context preparation breakdown 和 Agent round preparation。先看来源读取、工具发现、召回与组装，再看压缩、引导、回执和提交。`image_replay` 与 `build_area` 已计入 `assemble_messages`，嵌套和重叠阶段不能累加。 | [engine.test.ts](../../packages/core/tests/agent/run/engine.test.ts) · [desktop-loopscope.test.ts](../../packages/core/tests/runtime/desktop-loopscope.test.ts) |
| [runtime.ts](../../packages/agent/src/providers/runtime.ts) · [cache-probe.ts](../../packages/model-gateway/src/providers/cache-probe.ts) | 模型慢时核对连接复用、代理、DNS、隧道、事件循环活跃时间、响应头、思考、可见首字与流结束。多个相对请求起点的累计时间不能相加。Collector 不可用时仍应完成运行。 | [trace.test.ts](../../packages/loopscope/trace.test.ts) · [transport.test.ts](../../packages/core/tests/agent/providers/transport.test.ts) |

## 13. 回归与性能对照

桌面端排查排队超时时，分开统计正文增量与会话状态通知。只有纯 token 跳过列表广播，IPC 观察者和 IM 继续按游标拉取事件。分别测量模型输出期间的列表、队列和事件读取次数，以及输出结束后的终态可见时间和索引维护时间。后者可能晚于回复显示。见[桌面 Core Worker 对照记录](../devlog/2027-01-01-Core-Worker流式与收尾.md)。

### 从仓库根目录选择测试

先按[测试指南](../../docs/testing/README.md)准备共享包。Core 用 `test:list` 查文件所属套件，再选择 unit、integration、ipc 或 postgres。WebHost 的 Node 测试和 Core 的 Vitest 分开执行。下面的 Web 示例只跑准入单测。数据库与 Redis 集成用例需要隔离实例，禁止指向用户数据。

```sh
corepack pnpm --filter @gugu/core run test:list
corepack pnpm --filter @gugu/core run test:unit
corepack pnpm --filter ./apps/web-host exec node --import tsx --test --test-concurrency=1 tests/workers/worker-admission.test.ts
corepack pnpm --filter ./apps/desktop exec vitest run tests/agent-session-stream.test.ts tests/memory-pressure.test.ts
corepack pnpm --filter ./apps/ui run test:run tests/services/apiInFlightDedup.test.ts tests/chat/composables/useStreamText.test.ts tests/chat/streamPerformance.test.ts tests/chat/GuguChatMessageListScroll.test.ts
corepack pnpm --filter ./packages/external-agents exec vitest run tests/session-pool-ttl.test.ts
corepack pnpm --filter @gugu/loopscope test
```

### 可复现的对照步骤

1. **固定输入。** 记录提交、构建模式、宿主、入口、工具、模型、语言、权限、历史长度、图片数量和后台负载。隔离环境交替跑基线与候选。分别标出进程重启、连接冷启动、前缀冷启动和连续追问，排除预热轮。
2. **测调度。** 每个会话预置 36 条合成历史，模型替身每 40 ms 返回一块，共 20 块。1、3、5 个不同会话各同步发起至少 3 批。记录批内峰值、排队时间、每请求耗时和每批最慢请求。再测同键重复、超过 5 路、取消、租约恢复、父等子与 IM 顺序。核对无重复执行、无串号、无丢失。
3. **测真实模型。** 固定长前缀连续短问，再逐一改变图片、工具、模型或工作区，对照 Prefix Diff 和 usage。读取占比为 `cacheRead / (input + cacheWrite + cacheRead)`，只用于拆分字段且 input 已排除读写的口径。已包含缓存的总输入直接作分母。缺失或分母为零记未知，禁止字符估算。连续热对话可观察 90% 目标，5 分钟分组仅用于实验。响应头、首次思考、首个可见正文和完成时间分别报告。
4. **测交互。** 回放长列表、表格、代码、智能视图和多路生成，记录主线程忙碌占比、按键到下一帧的 P95 和最大值、丢字、锚点与末行。Electron 补测中文组合输入、离页返回、历史前插、断线续流及外部客户端。浏览器自动化耗时与真实输入延迟分列。
5. **测完整性。** 修改、撤回、压缩或删除历史并切换账号，确认索引和详情失效、权限重新核验。重启后恢复旧检查点，检查重复事件与取消。升级测试用隔离旧库验证 0110 → 0111，核对历史问答和预览。用[桌面采样脚本](../../apps/desktop/scripts/diagnostics/bench-desktop-startup.ts)记录完整进程树，漏采须标记无效。
6. **归档。** 保存样本数、失败与取消数、原始分组、版本和限制。小样本列逐次值。LoopScope 只在受控开发环境排查，采集前排除凭据。报告和普通日志不带真实正文、附件名、地址、密钥或用户标识。临时探针和测试数据用后清理。

### 历史证据与适用范围

[开发记录](../../docs/devlog/2027-01-01-智能体会话恢复与长会话性能优化.md)第 6–8 节保留测量条件。固定模型下 WebHost 整批中位数（1 / 3 / 5 路，ms）从 1205 / 3568 / 5878 变为 1188 / 1572 / 1855。Desktop 同一实现两次为 948 / 1112 / 1527 和 920 / 1006 / 1070，只反映波动。真实 MiniMax 两组结果方向不同，且早于放开准入。不能用固定模型结果推断真实首字收益。长会话热追问也出现过高命中伴随慢响应头。

[Electron 流式绘制对照](../devlog/2027-01-01-智能体页面流式绘制与输入延迟.md)采用固定正文增量和中文组合输入。长表格三轮平均渲染进程 CPU 的中位数从 60% 降至 55%，输入到下一帧的 P95 保持 6 ms，采样峰值从 101% 升至 107%。复测时分别检查布局、GPU 进程 CPU 和峰值。回放不含模型响应或系统输入法耗时。

[PERF-2](../../docs/prds/PRD-PERF-2-桌面内存与资源生命周期优化.md)仍在实施。历史设计的详情数量与当前 SessionCache 不同，按 §11 的调用点评估。长稳、不同系统与发布构建分别验收。变更时同步维护中英文两页的源码入口、参数、作用域、失效条件和回归链接，测量报告留在 [devlog](../../docs/devlog/README.md)。
