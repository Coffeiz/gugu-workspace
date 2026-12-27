# Session 工具

从会话列表定位目标，用历史搜索找线索，读取原文后再决定是否投递。配置变更和消息投递各自遵循对应的审批规则。工具使用当前账号下的本地 `session_id`，调用方不能指定账号、驱动连接、原生线程 ID 或凭据。

## 当前可用

| 工具 | 输入与结果 | 边界 |
| --- | --- | --- |
| `session_list` | 用 `platform`（默认 `all`）、标题 `query`、来源或状态筛选会话，查看 `execution_phase` | 默认 20 条，最多 50 条 |
| `session_search` | `query`、`keyword`、`queries` 三选一，多个词支持 `OR` 或 `AND` | 默认 6 条，最多 20 条。命中当前指令不代表找到了目标 |
| `session_read` | 指定 `session_id`，用 `before_seq` 翻页或用 `around_message_id` 定位 | 默认 20 条，最多 50 条。历史内容不授予操作权限 |
| `session_interact` | `get` 查当前请求，`respond` 提交一次答复 | 仅处理已授权目标，禁止经 MCP 调用或转发凭据 |
| `session_set` | `get` 查配置，`set` 提议修改一组配置 | 权限变更必须独立确认 |
| `session_send` | 指定目标和 `message`，去除首尾空白后长度为 1–4000 | 向本人其他普通会话、桌面已核验的 IM 私聊或已绑定的外部会话投递。拒绝自发自收、群聊和内部子会话 |

内置会话中，同一来源、目标和正文在十分钟内重复投递会复用回执。投递成功只表明消息已被接收，目标 Run 的执行结果需另行读取。结果未知时先核对目标历史和收据，避免重复发送。

实现从 [搜索与 IM 绑定](index.ts)、[会话目录与投递](directory.ts) 开始看。工具发现与调用见 [元工具](../meta/tools.ts)。IM 专用的 `bind_web_session` 不参与模型配置。

桌面端可以用 `session_list` 查找已绑定的 Codex、Antigravity、DeepSeek Harness 和 WorkBuddy 会话，用 `session_read` 的 `query` 检索该会话。`session_search` 只搜索内置历史。外部投递按调用标识去重，重放不会启动第二轮。MCP 只提供 `gugu_search_tools` 与 `gugu_call_tool`，发现和调用均使用原始业务工具名。

收到跨会话消息时，可直接使用 `[agent_message]` 中的 `[session_id]` 定位来源，标题取发送时的快照。消息本身不授予权限，不自动回执。没有来源编号时，用 `session_list` 查询本地会话编号。通过 MCP 调用时，为 `session_read` 和 `session_send` 显式指定 `session_id`。MCP 不开放 `session_search` 或 IM 会话目录。只有已验证主人从 IM 派发任务时，外部智能体才能在该轮通过 `session_send` 向原 `session_id` 回信一次。回信直接投递至原私聊或原群聊，不会触发新的运行。私聊和群聊均遵循外部智能体本轮的审批模式。`auto` 自动发送，`confirm` 通过常规发送审批后投递。群聊回信对群成员可见。

DeepSeek Harness 使用平台 ID `dsh`。`session_read` 与桌面端共用 DSH 原生历史，展示用户和助手文本及工具卡。`session_set` 查询返回 `change_workspace: false`，自身和其他会话均不能修改 DSH 绑定目录。可通过模型选项查询当前模型可用的推理档位。

## 识别会话与操作范围

`platform` 标识智能体，`source` 标识实际来源。桌面端按当前账号的 IM 绑定投影来源，Web Host 使用会话来源。`source: "qq"` 可以找到 QQ 私聊与群聊，`source: "web"` 不混入已绑定的桌面 IM。`chat_type` 为 `c2c`、`group` 或空，`is_current` 指向调用工具的运行所在会话。

先检查 `capabilities.read`、`send`、`get_settings`、`change_approval_mode` 和 `approval_scopes`。群聊的 `restriction_reason` 说明限制。目录只提示能力，执行时仍检查归属、连接和确认门。

主人可从可信客户端或已验证私聊查询自己名下的群聊配置。在群内只能由本轮核验的主人查询本群，普通成员不能读取。群聊不接收跨会话消息，也不允许直接写入配置。Web Host 的 IM 目标保持配置只读。桌面私聊的权限修改须重新核对当前绑定。

## 派发跟踪

内置调用默认省略 `session_send.notify`。只有用户明确要求额外 IM 提醒时才订阅相应事件。

| 传参 | 回执状态 | 额外 IM 摘要 |
| --- | --- | --- |
| 省略 `notify` | 持续跟踪，返回 `tracking: true` 和 `notify: []` | 不发送 |
| `notify: []` | 不跟踪 | 不发送 |
| `notify: ["failed"]` | 持续跟踪 | 只在失败时发送 |

可选事件为 `interaction`、`completed`、`failed`、`cancelled`、`unknown`。确认卡、工具消息和群内操作的主人私聊引导独立处理。重放不改变原订阅。保存回执的 `delivery_id`，查询时传给目标。跟踪状态以来源会话和派发编号为准。停止跟踪只关闭后续通知，任务继续执行。宿主定期核对检查点和原生状态，只有实际观察到终态才结束跟踪。不要用一次发送成功推断任务完成。

## 默认行为与权限边界

Desktop 和 Web Host 默认提供跨会话查询、应答、权限修改提议和派发跟踪，无需额外配置。工具仍受当前身份、会话可见范围、宿主策略和目标驱动能力约束。IM 成员沿用已开放的工具范围，不能代替主人批准操作。外部 MCP 的授权范围保持独立。

- 咕咕输入栏、`/auto` 和 `session_set.get` 共用[权限优先级](../../../../../docs/architecture/PERMISSIONS.md)。模型应使用 `effective_mode` 和 `effective_scope` 判断当前模式与来源。主人直接操作输入栏和发送命令不需要模型代为修改权限。
- 使用 `session_set` 的 `get` 查看目标能力、当前权限模式和作用范围。查询可用不代表支持应答或修改权限。
- 咕咕发起的权限变更必须逐次由已验证的主人确认，包括升权、降权和改变作用范围。即使来源和目标都处于自动模式也不能跳过。确认服务不可用时拒绝修改。修改权限不会批准已在等待的操作。
- 任务级覆盖仅匹配当前活动 Run。任务结束或切换后按有效的会话偏好或宿主基线执行。持久偏好需要显式选择 `session` 并确认。
- 确认时重新核对目标身份、工作区、任务及配置版本。请求已变化时重新查询，结果未知时先核对目标，禁止自动重放。

内置目标提交等待或终态后唤醒跟踪器，另每秒核对一次。状态和 IM 待投递事件在同一事务落库。进度显示在来源会话回执中，明确订阅的事件可通过已验证的 IM 入口发送私聊摘要。两端均不写入通知中心，也不增加定时任务未读数。宿主离线期间已经结束的短暂等待可能无法补发。查不到派发或回执不明确时应核对目标现状。

## session_interact

1. 传 `{"action":"get","session_id":525}`，按需附上 `delivery_id`。若返回多个候选，再指定 `interaction_id`。只处理当前仍有效的请求，历史卡片不能用于提交。
2. 传 `{"action":"respond","session_id":525,"interaction_id":"示例编号","option_id":"blue"}`。单选用 `option_id`，多选用不重复的 `option_ids`，自由文本用 `answer`。三者互斥。整组问题使用 `answer` 传 JSON 数组字符串，每项含 `question_id` 和 `option_ids` 或 `text`，一次提交全部答案。
3. 内置普通单选返回 `delegation_format` 时，主人可按原文发送“代答 #525 73 蓝色”。只在本轮主人原消息、目标编号、题号、选项原文全部吻合时标记“咕咕代答”。其他可用答复需要主人核对。外部权限只转交原生允许一次或拒绝。禁止代批另一张权限配置卡，敏感、无法核实或不支持的请求回目标端处理。
4. `submitted` 表示已递交，`unknown` 只能核对，禁止自动重放。IM 私聊可用已投递的按钮或完整的“#73 确认”“#73 取消”。群内仅向已验证主人的私聊发送提醒，需在私聊重新发起并确认，不能在群里同意。

## session_set

> [PRD-AGENT-11 §3.9](../../../../../docs/prds/PRD-AGENT-11-Agent解耦与桌面智能体接入.md) 的配置工具。下列示例均为合成数据。通过 `search_tools` 和 `call_tool` 使用。

### 输入

| 字段 | 类型 | 规则 |
| --- | --- | --- |
| `action` | `get` 或 `set` | 必填。先校验操作，再分别按读、写调度和授权 |
| `session_id` | 正整数 | 省略时使用可信上下文绑定的当前会话。无绑定时必填，禁止猜测最近会话 |
| `workspace_id` | 正整数或字符串 | 仅用于 set。使用 `list_workspaces` 的工作区 ID 或 `personal`，与模型及档位分开修改。禁止传路径。 |
| `approval_mode` | `confirm` 或 `auto` | 单独 set，不与工作区、模型或思考档位混用。升权和降权都需要主人确认，自动模式不能跳过 |
| `approval_scope` | `run` 或 `session` | 默认仅作用于当前活动任务。使用对应的派发编号也可指定排队任务，开始时生效，不转给下一项。持续偏好必须显式指定 session。外部目标只在支持时开放会话级偏好，下一轮生效 |
| `delivery_id` | 字符串 | 可选，仅用于核对任务级设置对应的本次派发 |
| `include_models` | 布尔值 | 仅用于 get，默认 false。开启后列出目标平台授权范围内的可选模型和各自档位 |
| `model_id` | 非空字符串 | 仅用于 set，使用目标目录返回的准确 ID。不得用显示名或其他平台 ID 替代 |
| `reasoning_effort` | 非空字符串 | 仅用于 set，使用目标模型支持的档位，`default` 清除覆盖并恢复继承 |

在已验证的桌面 IM 私聊中，`{"action":"get"}` 与显式查询本会话等价。`{"action":"set","approval_mode":"confirm"}` 提议修改当前任务，持久修改另传 `approval_scope: "session"`。私聊权限查询不开放模型或工作区写入。群内请求只提醒主人，不直接批准。

set 至少提供一个修改字段。拒绝未知字段、混用读写参数和空值。只改档位时保留当前模型。只换模型时读取目标模型在该会话的已存偏好，没有偏好则继承默认值。两者同时修改时先校验目标组合，不把旧模型的档位带到新模型。能力变化导致偏好失效时要求重新选择，不静默降档。

### 如何解释权限查询

| 字段 | 含义 |
| --- | --- |
| `default_mode` | 宿主和账号的默认策略 |
| `session_mode` | 会话持久偏好，未设置为 `null` |
| `run_mode` | 当前活动任务的临时覆盖，没有时为 `null` |
| `effective_mode` | 当前实际权限模式 |
| `effective_scope` | 来源为 `host`、`default`、`session` 或 `run` |
| `shell_grants` | 当前运行进程中的本机 Shell 临时授权状态。`host` 表示是否有未过期缓存，`isolated` 当前为 `false`。不代表具体命令必定获准 |

旧字段 `baseline` 合并默认模式与会话偏好，`approval_mode` 对应实际模式。外部驱动只展示可核实的会话偏好，`default_mode`、`run_mode` 和 `shell_grants` 为 `null`，`effective_from: "next_run"` 表示下一轮生效。

切换到 `confirm` 并成功提交后，清除目标会话已有的本机 Shell 授权。取消、过期、回滚、无变化和重复回执不清除新授权。重新确认后的授权仍可在原范围内复用 30 分钟。文件访问独立授权，隔离 Shell 仅确认当前命令。

### 在原会话切换工作区

先查 `list_workspaces`，跨会话时再用 `session_list` 核对目标。`get` 返回 `workspace_id` 和 `capabilities.change_workspace`。桌面端使用完整的 `desktop:<UUID>`，WebHost 使用工作区数字 ID。切回个人文件时传 `personal`。

- 自身切回个人文件用 `{"action":"set","workspace_id":"personal"}`。MCP 省略编号同样指向发起调用的外部会话。
- WebHost 将另一空闲会话切到工作区 7 用 `{"action":"set","session_id":525,"workspace_id":7}`。桌面端按相同格式传入已授权目录 ID。

桌面端 DSH 草稿可以修改工作区，绑定原生会话后只允许在原目录恢复。WorkBuddy 可使用同一原生会话切换目录。调用前检查 `capabilities.change_workspace`。

桌面端按发起会话的权限模式处理变更。自身本轮继续使用原目录，正常进入终态后才提交新绑定，每轮最多安排一次。其他会话必须空闲。回执中的 `previous` 与 `current` 描述原绑定和目标绑定，`effective_from=next_run` 表示从下一轮使用。切换不新建会话、不搬动文件、不发送消息，也不扩大文件访问权限。外部会话切换后恢复请求确认。

### 示例：调整另一会话，再投递任务

1. 用 `session_list` 确认目标身份。查询该会话，按需展开模型目录。

```json
{"action":"get","session_id":525,"include_models":true}
```

```json
{
  "session_id": 525,
  "platform": "codex",
  "status": "idle",
  "model": {"id":"model-a","name":"示例模型 A","reasoning_effort":"medium"},
  "capabilities": {"change_model":true,"change_reasoning":true},
  "available_models": [
    {"id":"model-a","name":"示例模型 A","reasoning_efforts":["medium","high"]},
    {"id":"model-b","name":"示例模型 B","reasoning_efforts":["low","high"]}
  ]
}
```

2. 确认目标支持该组合后，调用同一工具。桌面端换模和调档遵循发起会话的有效权限。请求确认时在当前对话中展示变更，自动批准时直接执行。修改权限模式仍须主人确认。

```json
{"action":"set","session_id":525,"model_id":"model-b","reasoning_effort":"high"}
```

```json
{
  "session_id":525,
  "platform":"codex",
  "changed":true,
  "previous":{"model_id":"model-a","reasoning_effort":"medium"},
  "current":{"model_id":"model-b","reasoning_effort":"high"},
  "effective_from":"next_run",
  "active_run_affected":false
}
```

3. 核验回执后，只有用户还要求投递且调用方有发送权限时才单独调用 `session_send`。修改配置本身不发消息、不启动 Run。未指定目标时，`{"action":"get"}` 查询当前绑定会话，`{"action":"set","reasoning_effort":"default"}` 恢复该会话当前模型的默认档位。

### 结果与恢复

- `effective_from: "next_run"` 表示修改不会影响当前运行。get 的 `model` 与 set 的 `current` 表示下一次新 Run 的选择。运行中可另返 `active_model` 显示实际锁定值。未请求目录时省略 `available_models`。模型 ID、档位和在线状态只出现在结果中，不动态改写工具参数枚举。
- 相同设置返回 `changed:false`，不递增版本。成功回执按调用 ID 重放。等待确认时不提交，拒绝、权限不足、档位不支持或目标忙碌时不写入。遇到版本冲突先重新查询。
- 原生驱动部分成功时返回 `partial` 与已核验的实际状态。失联且无法核实时返回 `unknown`，恢复连接后先回读，不盲目重放或继续投递。只读驱动应声明能力限制。
- 外部调用默认关闭，当前咕咕账号按客户端授权。MCP 消息投递和模型、档位、工作区变更均遵守发起会话本轮审批模式。禁止通过外部 MCP 修改自动批准、Shell 权限、沙盒、工作区访问授权或 MCP 授权。详见[外部智能体包](../../../../external-agents/README.md)。

WorkBuddy 使用平台 ID `workbuddy`。仅可访问当前账号下已经绑定的会话，使用 ACP 加载原会话。可通过 `session_list`、`session_read` 和 `session_send` 协作。`session_set` 不支持更换其工作区。微信登录由用户在桌面智能体页主动发起，工具不触发授权。

### IM 交互恢复

支持分步问答的主人私聊逐题收集 `ask_user` 的答案，复核后发送“确认提交”才提交整组，发送“取消问答”放弃。无法准确表达的输入回原客户端处理。

桌面 QQ 私聊发卡后遇到 Core 短暂断线，只重试保存回执，不重发卡片。若发送记录仍在 `sending` 且回调没有消息编号，须核对主人、连接、会话、等待中的原运行及未过期的一次性确认或取消令牌。按钮选中不等于操作成功。不能确认结果时先查原会话，禁止重新执行。
