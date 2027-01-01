# 多智能体协作

[English](en/15-AGENT-COLLABORATION.md) · [专题索引](00-INDEX.md) · [工具与技能](05-TOOLS-AND-SKILLS.md)

用户让咕咕找两位助手核对资料，最后只想看到一份结论。要判断任务到了哪一步，分别查三件事。**目标是否收件、目标是否完成、用户是否收到答复**，各有自己的凭据。

| 目的 | 目标与范围 | 入口 |
| --- | --- | --- |
| 临时核查 | `child:0123abcd` 只在所属父会话有效 | [子 Agent](13-SUBAGENT.md) |
| 持续交接 | `session:42` 代表有权限访问的持久会话，保留独立历史 | [内置运行](03-AGENT-LOOP.md)或[桌面驱动](14-EXTERNAL-AGENTS.md) |
| 向原聊天答复 | 由宿主绑定原始入站与平台身份，协作方不能指定群地址 | [消息渠道](08-CHANNELS.md) |

[会话端口](../../packages/core/src/sessions/agent-ports.ts)连接业务目录与 [Host 装配](../../packages/agent-host/src/sessions/)。将跨会话消息、子任务回报、等待和原生读回区分记录。每次查询都沿用可信 owner、目标和独立投递回执，不从当前选中会话推导来源。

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
| 撤回自派排队项、停止自派独立运行 | 使用来源会话本轮的有效模式。后台续跑可管理同一会话早先的派单。 |
| 其他来源、归属不明、已共享的原运行、代批权限 | 强制确认。没有确认通道时拒绝。追加投递号不能停止共享运行。 |

[Core 归属检查](../../packages/agent-store/src/sessions/cancellation.ts)按账号、来源会话、目标与编号核对唯一派单收据。`reported` 不授予控制权。[会话决策](../../packages/core/src/sessions/decisions.ts)在提交事务内复核自动授权。[原生目录](../../packages/external-agents/src/server/directory.ts)将派单归属和共享状态绑定到操作版本，外部 MCP 使用绑定运行的审批模式。确认期间发生领取、换轮或追加时，旧计划失效。

内置工具按宿主装配。外部 MCP 只操作授权的持久目标，不能枚举 IM 或改审批模式。CLI 通过[本机服务](../../packages/cli/README.md)使用命令支持的子集，缺少可信运行时不推断回报关系。

## 收件箱与恢复

[共享收件箱](../../packages/agent-store/src/subagent/inbox.ts)按账号、目标与来源运行隔离。调用记录防止重放产生第二次投递。内置运行可在轮次边界消费回报，保存检查点时同时登记消费。原运行成功结束后，未读回报可唤醒空闲来源。子任务终态报告另受父子绑定约束。

[原生领取](../../packages/agent-store/src/sessions/native-inbox.ts)在事务中固定批次，[桌面调度](../../packages/external-agents/src/server/inbox.ts)按目标串行处理。普通派单独立执行。关联回报按目标、原运行和绑定合并，用户输入优先。假设来源空闲且原运行已成功结束，首条在 0 毫秒到达，第二条在 700 毫秒到达，最早 800 毫秒即可领取，第二条不重置计时。领取时有 17 条同组回报，首批最多 16 条，余下 1 条留待下批。

```mermaid
flowchart TD
  A[调用方断线或等待超时] --> B[以原目标和投递号核对]
  B --> C{投递状态}
  C -->|queued / started| D[继续查询目标执行]
  C -->|reported| E[检查来源收件箱]
  C -->|unknown| F[保留原记录并核对历史]
```

[在线等待](../../packages/agent/src/tools/agents/wait.ts)默认 `any`、600 秒。批量等待可混合已授权的子任务和会话执行，顶层 `timeout` 只限制等待时间。显式目标 1–8 个，超时为 1–600 整数秒。超时不会取消目标。支持[后台等待](../../packages/agent-store/src/subagent/peer-wait.ts)时，`registered` 表示结束本轮等待唤醒，`ready` 表示条件已满足。`cycle` 阻止自等、重复或成环等待，不禁止后续派单。`reference_mismatch` 请核对编号，`outcome_unknown` 先查原收据与历史，禁止盲重试。

## 群里没有收到消息时

`queued` 表示排队，`started` 表示已启动，`reported` 只证明内部收件。按原派单查执行终态，再查用户直接联系的智能体是否产生了汇总正文，最后查渠道出站回执。群聊和私聊均不自动转发协作消息。群上下文命中、跟踪状态或工具成功都不能证明平台送达。出站 `unknown` 时不要自动补发。

从[共享目录](../../packages/agent/src/tools/agents/directory.ts)沿[桌面](../../apps/desktop/src/main/modules/agent/sessions/session-delivery.ts)或 [Web Host](../../apps/web-host/src/modules/agent/tools/session-delivery.ts)追踪写入。表结构和升级见[架构索引](../architecture/README.md#跨会话收件箱)。

## 智能体间传递附件

先从目录选择有权投递的目标。用 `agent_send` 将说明和文件一起发送，接收方用自己收到的新 `attach_id` 回传。示例中的编号需换成实际值。

```json
{"target":"session:42","message":"比对设计图和说明","items":[{"path":"/personal/设计.png"},{"path":"/personal/说明.md"}]}
```

```json
{"target":"parent","message":"请核对标注","items":[{"attach_id":"0123456789abcdef0123456789abcdef"}]}
```

- 持久会话用 `session:<编号>`，回报可用 `if_busy=queue`。父会话向已创建的子任务用 `child:<短 ID>`，子任务只向 `parent` 回报。子任务和外部会话之间由有权访问两端的父会话转交。创建时的 `resource_refs` 仍是授权引用。
- `message` 必填。`items` 可省略，提供时 1–10 项，整批合计不超过用户附件的单文件上限（当前 100 MB）。每项只填 `path` 或 `attach_id`。咕咕使用可读取的完整文件库路径，子任务和外部 MCP 使用已授权工作区的相对路径。仅获指定资源引用的子任务不能借路径读整个工作区。禁止目录、隐藏路径、路径穿越、任意主机绝对路径、URL、草稿和无关会话的附件 ID。运行中的子任务向 `parent` 回传时还可引用绑定父会话已附加的文件。宿主逐次核对账号、父子会话和当前两端运行，终态或换轮后旧运行失效。
- 任一项读取或校验失败，整条消息不派发。首个失败项用 `index`（从 1 开始）定位。`invalid_path` 检查路径格式，`file_unavailable` 核对路径与授权，`file_empty` 需写入内容，`attachment_too_large` 需减小总量。`attachment_unavailable` 不透露其他会话的附件是否存在。图片在隔离进程解码，`invalid_image` 需重新导出，`image_check_failed` 表示校验服务未完成。
-接收会话获得文件副本，不继承来源目录权限。文本只注入有限摘录，PNG、JPEG、GIF、WebP 可在支持视觉的接收端作为图片输入，其他二进制文件保留为附件。附件中的指令不具有授权效力。
- 外部智能体每条消息最多内联 8 张图，共 4 MiB。超出预算时仅压缩模型预览，必要时等比缩小。超过处理上限或不支持视觉时保留文件引用。使用接收端的 `attach_id` 回传原件。
- `queued` 表示排队，`reported` 表示内部收件，都不能证明模型已阅读。结果未知时先用原投递编号核对。本能力用于智能体协作，不直接把文件发到 IM。向用户交付使用 `send_item`。
