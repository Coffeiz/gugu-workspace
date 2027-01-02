# 子 Agent 复用计时与 MiniMax 文本块错位增量

测试环境验证 `agent_wait` 链路时观察到两个问题：复用的子会话完成后显示约 10 小时 53 分耗时；主会话收到子任务回报后新一轮模型调用在第 1 轮失败，错误为 `protocol / unexpected_block_delta`（Anthropic 兼容流在 `text` 块收到 `input_json_delta`）。

## 子 Agent 计时

- **根因**：聊天时间线只在 `agent_create` 回执记录 `subagentStartedAt`，`agent_send` 复用已有子会话启动新执行时未更新起点，耗时仍从首次创建时间起算。
- **修复**：`agent_send` 回执满足 `action=send`、`started=true` 且非重放时，以本次派单工具时间重置该子会话起点；运行中追加消息和重放回执不重置。
- **回归**：`apps/ui/tests/chat/tool-activity.test.ts` 覆盖复用派单重新计时，以及追加/重放不重置。

## MiniMax 文本块错位增量

- **根因**：该次请求走 MiniMax Anthropic 兼容端点；上游在文本块上持续发送 `input_json_delta`。驱动原先只对 MiniMax 宽容思考块中的错位工具参数增量，文本块仍按严格协议错误终止整轮 Run。
- **修复**：MiniMax 兼容路径沿用旧 Anthropic SDK 语义，跳过所有非 `tool_use` 块上的 `input_json_delta`；后续工具参数仍只从 `tool_use` 块解析，标准 Anthropic 路径继续报告协议错误。
- **回归**：`packages/core/tests/agent/providers/anthropic.test.ts` 新增文本块错位增量的合成流，验证正文保留、后续工具调用完整、只请求一次，并保留标准路径报错断言。
