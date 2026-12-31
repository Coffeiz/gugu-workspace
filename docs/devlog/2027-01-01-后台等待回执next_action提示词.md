## 2027-01-01 · 后台等待回执 next_action 提示词统一

### 现象
主会话调用 `agent_wait` 等待运行中的子任务后，回执只返回 `status: running`，模型看到 `next_action` 仍是“等待任务回报，无需轮询。”，于是持续调用 `agent_wait` 与 `agent_read` 轮询进度；Run 长时间不结束，后台等待也来不及随终态登记，只能手动取消。

### 根因
`agent_wait` 面向模型统一投影为 `projectAgentResult`，但 `nextAgentAction` 中“已登记后台等待”的提示只在回执带 `state: registered` 时命中。子任务等待路径（`child:`）仅返回运行状态，未标明登记结果；会话等待（`waitForAgents`）本身带 `state: registered`，却没有强调“汇报并结束本轮回复”。外部 Agent 的工具描述与指南也仍沿用“说明已挂起”，没有给出禁止继续查看的下一步动作。

### 修复
- `packages/agent/src/tools/agents/receipt.ts`：`state: registered` 文案改为明确要求“现在向用户汇报当前进展并结束本轮回复，不要再次调用 agent_wait 或 agent_read 查看该目标”；新增 `already_registered` 分支，重复等待更直接提示无需再等待或查看。
- `packages/agent/src/runner/loop.ts`：子任务、会话间（peer）与后台 Shell 三类等待登记成功后，统一在回执标记 `state: registered`、`background_wait: true`；同一等待目标重复调用时标记 `already_registered: true`，并继续沿用既有去重登记逻辑；回执投影统一走 `receipt.ts`。协作工具投影出的 `next_action` 会同步写入展示结果，工具面板可见，与其他工具的展示保持一致。
- 工具描述与外部 Agent 指南同步：`packages/agent/src/tools/agents/directory.ts`（含外部工具描述）、`packages/agent/src/subagent/tools.ts`、`packages/agent/src/context/modules/subagent-catalog.ts`、`packages/core/src/host/external-guides.ts`、`packages/external-agents/src/server/directory.ts`。外部 Agent 的 `agent_wait` 经共享 `projectAgentResult` 投影，自动获得同一 `next_action`。

### 回归测试
- `packages/agent/tests/agent-receipts.test.ts`：子任务已登记/重复等待、会话等待回执与外部 Agent 工具描述均命中新提示词。
- `packages/core/tests/agent/subagent/searcher.test.ts`：后台等待用例断言模型上下文收到“不要再次调用 agent_wait 或 agent_read”及重复等待提示，展示时间线保留登记标记。
- 本地 `@gugu/agent build`、`@gugu/core build`、`@gugu/external-agents build` 通过；`agent-receipts.test.ts`（9 passed）、`searcher.test.ts`（14 passed）、`packages/external-agents/tests/runtime.test.ts`（169 passed）通过；测试环境已重建并重启 Web 宿主生效。
