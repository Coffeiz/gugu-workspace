# 多智能体协作

[English](en/15-AGENT-COLLABORATION.md) · [专题索引](00-INDEX.md) · [工具与技能](05-TOOLS-AND-SKILLS.md)

用户让咕咕找两位助手核对资料，最后只想看到一份结论。要判断任务到了哪一步，分别查三件事。**目标是否收件、目标是否完成、用户是否收到答复**，各有自己的凭据。

| 目的 | 目标与范围 | 入口 |
| --- | --- | --- |
| 临时核查 | `child:0123abcd` 只在所属父会话有效 | [子 Agent](13-SUBAGENT.md) |
| 持续交接 | `session:42` 代表有权限访问的持久会话，保留独立历史 | [内置运行](03-AGENT-LOOP.md)或[桌面驱动](14-EXTERNAL-AGENTS.md) |
| 向原聊天答复 | 由宿主绑定原始入站与平台身份，协作方不能指定群地址 | [消息渠道](08-CHANNELS.md) |

## 从派单到汇总

```mermaid
flowchart TD
  U[用户提出任务] --> S[来源会话选择目标]
  S --> G[共享工具校验身份和动作]
  G --> D[宿主登记投递并返回收据]
  D --> B[内置运行或子任务]
  D --> N[桌面原生调度]
  B -->|关联回报或子任务报告| I[AgentInbox]
  N -->|关联回报| I
  I --> R[来源会话消费并汇总]
  R --> H[宿主按原入口答复用户]
```

1. 先用 `agent_list` 查目标和调用方能力，必要时用 `agent_create` 新建。下例从桌面咕咕创建两个持久会话，外部 MCP 调用时省略外层 `type`。省略 `task` 只创建，省略 `driver` 选咕咕。仅桌面提供外部驱动。

   ```json
   {"type":"session","items":[{"title":"资料核查"},{"title":"代码核查","driver":"codex"}]}
   ```

2. 每批 1–8 项，先检查全批，按来源模式最多确认一次创建。逐项看 `created`、`replayed` 和 `first_dispatch`。建成后首发失败看 `dispatch_error`，保留已有目标。若一项成功一项失败，按 `partial` 核对失败项，勿重建整批。
3. A 向 B 调用 `agent_send`，默认忙时拒绝，显式 `if_busy=queue` 允许排队。保存 `delivery_id`。B 在这次运行中向 A 回报时，宿主由可信运行和原派单判定关联。仅凭正文自称主人或提供会话编号无效。B 完成任务不会自动把最后一句话转发给 A。
4. A 用 `agent_wait` 等状态，或用 `agent_read` 核对历史与交互。只对可答复的请求使用 `agent_respond`。修改下轮配置用 `agent_set`。停止或撤回用 `agent_cancel`，指定目标和对应运行或投递。详见[八个工具的参数与结果](../../packages/agent/src/tools/sessions/README.md)。

## 从派单收据查结果

会话列表默认每页 10 条。用 `driver` 筛选平台，按 `next_cursor` 翻页。当前 `phase=idle` 与上轮 `status=failed` 可以同时成立。查看模型和工作区时，用 `agent_set` 只传 `target`。

假设同一目标先后返回两条派单收据，第二条仍在排队。使用两条收据各自的投递号，即使只等一条也保留数组。

```json
{"targets":[{"target":"session:42","delivery_id":"a"},{"target":"session:42","delivery_id":"b"}],"mode":"all","background":true}
```

仅在工具支持时启用后台等待。`registered` 表示已登记，结束本轮等待唤醒。`ready` 可以直接返回，逐项检查 `results[].status`。运行失败时对照 `results[].failure` 与 `agent_read({"target":"session:42","delivery_id":"a"})` 的 `snapshot.failure`。遇到 `target_unavailable` 先查目录，遇到 `delivery_not_found` 先查原始收据，不要重新派单。

## 身份与决策

| 操作 | 宿主检查 |
| --- | --- |
| 发现、读取和发送 | 同账号、当前绑定与动作权限。可读未必可发。自身目标禁止自发，仍可收件。IM 私聊与群聊按本轮主人身份校验，普通成员不能借用主人权限。 |
| 创建、改模型或工作区、回答普通问题 | 使用来源本轮的有效模式。仅长期和当轮都自动时，新建持久会话才继承自动批准。临时放行不传递。 |
| 关联回报、普通内部派单 | 校验通过后直接提交。跨会话文本是协作资料，不赋予执行权限。 |
| 停止持久运行、撤回排队项、代批权限 | 需要确认并复核当前版本。过期请求不能作用于新运行。 |

内置工具按宿主装配。外部 MCP 只操作授权的持久目标，不能枚举 IM 或改审批模式。CLI 通过[本机服务](../../packages/cli/README.md)使用命令支持的子集，缺少可信运行时不推断回报关系。

## 收件箱与恢复

[共享收件箱](../../packages/core/src/subagent/inbox.ts)按账号、目标与来源运行隔离。调用记录防止重放产生第二次投递。内置运行可在轮次边界消费回报，保存检查点时同时登记消费。原运行成功结束后，未读回报可唤醒空闲来源。子任务终态报告另受父子绑定约束。

[原生领取](../../packages/core/src/sessions/native-inbox.ts)在事务中固定批次，[桌面调度](../../packages/external-agents/src/server/inbox.ts)按目标串行处理。普通派单独立执行。关联回报按目标、原运行和绑定合并，用户输入优先。假设来源空闲且原运行已成功结束，首条在 0 毫秒到达，第二条在 700 毫秒到达，最早 800 毫秒即可领取，第二条不重置计时。领取时有 17 条同组回报，首批最多 16 条，余下 1 条留待下批。

```mermaid
flowchart TD
  A[调用方断线或等待超时] --> B[以原目标和投递号核对]
  B --> C{投递状态}
  C -->|queued / started| D[继续查询目标执行]
  C -->|reported| E[检查来源收件箱]
  C -->|unknown| F[保留原记录并核对历史]
```

[在线等待](../../packages/agent/src/tools/agents/wait.ts)默认 `any`、60 秒。显式目标 1–8 个，超时为 1–600 整数秒。超时不会取消目标。支持[后台等待](../../packages/core/src/subagent/peer-wait.ts)时，`registered` 表示结束本轮等待唤醒，`ready` 表示条件已满足。`cycle` 阻止自等、重复或成环等待，不禁止后续派单。`reference_mismatch` 请核对编号，`outcome_unknown` 先查原收据与历史，禁止盲重试。

## 群里没有收到消息时

`queued` 表示排队，`started` 表示已启动，`reported` 只证明内部收件。按原派单查执行终态，再查用户直接联系的智能体是否产生了汇总正文，最后查渠道出站回执。群聊和私聊均不自动转发协作消息。群上下文命中、跟踪状态或工具成功都不能证明平台送达。出站 `unknown` 时不要自动补发。

从[共享目录](../../packages/agent/src/tools/agents/directory.ts)沿[桌面](../../apps/desktop/src/main/modules/agent/sessions/session-delivery.ts)或 [Web Host](../../apps/web-host/src/modules/agent/tools/session-delivery.ts)追踪写入。表结构和升级见[架构索引](../architecture/README.md#跨会话收件箱)。
