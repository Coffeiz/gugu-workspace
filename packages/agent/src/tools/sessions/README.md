# 智能体协作工具

新运行通过 [共享目录](../agents/directory.ts) 生成授权后的工具定义。Beta 只接受下列八个名称，直调、转发和技能引用使用同一套名称。目标使用带类型的引用。宿主仍按每个动作独立授权。

公开参数与结果按八个工具定义。共享目录按目标和动作选择对应的读取、投递、设置或运行操作，再适配宿主的执行与确认恢复。MCP 只提供持久会话的操作，`session:…` 和 `child:…` 是目标引用。

## 当前可用

| 工具 | 典型参数 | 执行边界 |
| --- | --- | --- |
| `agent_list` | `{"include_creators":true,"limit":20}` | 持久目录可按 driver、source、query、status 过滤并用 cursor 翻页。只查子任务传 type=subagent，支持 limit（1–50，默认 32）、cursor 和 include_creators |
| `agent_create` | `{"type":"subagent","agent_id":"builtin:searcher","task":"核对已授权的资料"}` | 子任务的 resource_refs 仅接受当前任务已授权的文件或目录引用，不能传会话 ID。持久会话另走确认 |
| `agent_send` | `{"target":"session:42","message":"核对待办"}` | 持久消息最多 4000 码点。禁止向自身发送，子任务只可用 parent 回报 |
| `agent_read` | `{"target":"session:42","limit":20}` | 返回会话状态与统一历史，消息和已结束工具摘要各占一项，使用 cursor 向前翻页 |
| `agent_wait` | `{"targets":[{"target":"session:42","run_id":"example-run"}],"mode":"any","timeout":60,"background":false}` | 1–8 个目标。持久目标逐个指定 run_id 或 delivery_id。超时不取消目标 |
| `agent_cancel` | `{"target":"session:42","run_id":"example-run"}` | 持久会话传运行号或投递号，子 Agent 传运行号。宿主复核版本。持久取消必须确认，requested 只表示已请求停止 |
| `agent_respond` | `{"target":"session:42","request_id":"请求编号","response":{"decision":"deny"}}` | 发起一次主人确认并答复指定请求。choice 只传一个 option_ids 元素，multi_choice 可传多个。 |
| `agent_set` | `{"target":"session:42","list_models":true}` | 只传目标可查询。模型与档位可一起修改，工作区单独改。跨会话切换前等待目标空闲并核对 change_workspace。DSH 建会话和设置模型优先使用完整 ID 字符串，短名必须在账号间唯一。 |

示例中的编号和引用只展示字段格式。实际调用从本轮授权的目录和收据取值。模型看到的参数集合取决于入口与当前授权。

### 新建并接管

```json
{"type":"session","title":"核对待办"}
```

省略 driver 默认使用咕咕。创建其他驱动的持久会话时显式指定 driver。省略 task 不启动模型。空建和取消只需对应的控制能力，带 task 新建还需允许发送。持久新建使用确认模式。可通过 `workspace_id` 指定已授权工作区，通过 `model_id` 和 `reasoning_effort` 指定初始模型与档位。省略时使用目标默认设置。原生驱动只能选择其目录可核对的模型。附 task 时先建后发。成功时返回 `first_dispatch`。首发未确认时，仍返回已建目标和 `dispatch_error`，可从工具卡打开会话。按目标核对原投递，避免重复创建或发送。临时任务可附 resource_refs 和 allow_background_report。短编号只在对应父会话下解析，例如 `child:0123abcd`。

### 忙碌目标和撤回

内置来源向内置会话发送时，默认 `if_busy: "reject"`。目标忙碌返回 `busy`，不新增消息。需要排队时显式调用 `agent_send`，例如 `{"target":"session:42","message":"核对待办","if_busy":"queue"}`。MCP 和原生目标当前只支持拒绝忙碌投递。

排队收据的 `run_id` 为 `null`，用收据中的 `delivery_id` 通过内联 `agent_wait` 核对指定投递。撤回时向 `agent_cancel` 提交同一目标、投递号，由宿主核对版本。确认时仍排队才返回 `removed`。已转入运行或版本变化时重新读取并重新确认。等待确认中的运行也能申请停止。返回 `requested` 后继续核对终态。`already_terminal` 表示该运行此前已结束，本次没有执行取消。Codex 的队列追加使用 `joined` 收据，`delivery_id` 标识追加消息，`run_id` 指向共享运行。追加投递不能用于停止共享运行。

### 读取、等待和恢复

- 历史用 agent_read，必填 target，可选 limit（1–50，默认 20）和 cursor，返回 items 与 next_cursor。消息与获准展示的已结束工具摘要共用时间顺序及分页。完整工具参数与输出在会话详情查看。
- 对单个子任务的默认等待沿用原后台回投。空对象保留后台 Shell 等待。多个目标支持 any、all，on_interaction 默认 return。timeout 为 1–600 秒。
- 内置普通会话之间可在支持恢复的运行中登记 wake。来源成功收尾时持久化等待组，领取和加密收件箱写入共用事务。来源忙碌时保留回执。持久登记成环时后登记方收到一次 `cycle` 回执。混合目标和外部 MCP 默认使用 inline，连接关闭即放弃等待，目标继续。外部 MCP 的工具定义开放 wake 时，可以显式登记一次续跑，沿用发起会话的审批模式。登记完成后即使连接关闭，宿主也会保存结果。宿主在结果到达时复核账号、会话绑定、审批版本与额度，复核通过后无需再次审批。外部回执作为协作资料进入会话，自动续跑产生的新一轮不继承续跑额度。停止跟踪仅停止通知。
- 用 `agent_read` 获取 `pending_interaction`。仅在 `can_respond` 为真时使用其中的 `request_id`。凭据、要求本地处理的请求和多题表单走原入口。
- 外部智能体请求读取其他会话历史或登记等待续跑时，可由咕咕在主人私聊发起一次性确认。先读取当前请求，再调用 `agent_respond` 生成确认卡。仅口头同意不会提交决定。其他外部智能体不能代批这两种请求。
- `agent_respond` 必填 `target`、`request_id`、`response`。响应四种写法为 `{"decision":"allow_once"}`、`{"decision":"deny"}`、`{"text":"继续"}`、`{"option_ids":["a"]}`。一次只能选一种，权限仅限本次。宿主确认后复核当前请求才提交，成功返回 `status: "submitted"`，执行进展用 `agent_wait` 核对。
- 已验证 IM 主人可在私聊完成确认。群聊沿用主人私聊转接。外部 MCP 支持向可远程处理的外部会话提交答复，咕咕目标请由咕咕会话处理。

## 识别会话与操作范围

`platform` 标识智能体，`source` 标识实际来源。桌面端按当前账号的 IM 绑定投影来源，Web Host 使用会话来源。`source: "qq"` 可以找到 QQ 私聊与群聊，`source: "web"` 不混入已绑定的桌面 IM。`chat_type` 为 `c2c`、`group` 或空，`is_current` 指向调用工具的运行所在会话。

先检查 `capabilities.read`、`send`和 `get_settings`。群聊的 `restriction_reason` 说明限制。目录只提示能力，执行时仍检查归属、连接和确认门。

主人可从可信客户端或已验证私聊查询自己名下的群聊配置。在群内只能由本轮核验的主人查询本群，普通成员不能读取。群聊不接收跨会话消息，也不允许直接写入配置。Web Host 的 IM 目标保持配置只读。桌面私聊的权限修改在原会话处理。

## 派发跟踪

内置调用默认省略 `agent_send.notify`。只有用户明确要求额外 IM 提醒时才订阅相应事件。

| 传参 | 回执状态 | 额外 IM 摘要 |
| --- | --- | --- |
| 省略 `notify` | 持续跟踪，返回 `tracking: true` 和 `notify: []` | 不发送 |
| `notify: []` | 不跟踪 | 不发送 |
| `notify: ["failed"]` | 持续跟踪 | 只在失败时发送 |

可选事件为 `interaction`、`completed`、`failed`、`cancelled`、`unknown`。确认卡、工具消息和群内操作的主人私聊引导独立处理。重放不改变原订阅。保存回执的 `delivery_id`，查询时传给目标。跟踪状态以来源会话和派发编号为准。停止跟踪只关闭后续通知，任务继续执行。宿主定期核对检查点和原生状态，只有实际观察到终态才结束跟踪。不要用一次发送成功推断任务完成。


## 设置和权限

查询传 `{"target":"session:42"}`，需要完整模型目录时加 `list_models:true`。结果含会话设置、当前模型可用的推理档位、工作区及修改能力。查会话列表用 `agent_list`，查消息和简短状态用 `agent_read`。

切换工作区前用 list_workspaces 核对授权。个人文件用 personal，桌面目录用 desktop:UUID，Web 目录用数字编号。审批模式通过会话权限设置调整。宿主在变更前读取当前值，必要时确认并在提交时复核。

```json
{"target":"session:42","model_id":"example-model","reasoning_effort":"high"}
```

### 协作工具的复核与纠错

- 子会话分页可从 `{"type":"subagent","limit":6,"include_creators":true}` 开始。下一页原样带回 `next_cursor` 作为 `cursor`，直到返回 null。仅在同一账号、同一父会话下复用。遇到 `INVALID_CURSOR` 从第一页重新查询。
- `INVALID_RESOURCE_REFS` 表示引用不适用或未获授权。只传本轮授权的文件或目录引用键。需要读取会话时使用 `agent_read`，无需文件时省略 `resource_refs`。
- DSH 的完整模型 ID 是字符串，例如 `{"model_id":"[\"example-account\",\"flash\"]"}`。只有一个账号匹配时也可传 `"flash"`。查询和回读以完整 ID 为准。
- 对其他桌面咕咕会话，先查空闲状态和 `capabilities.change_workspace`，再单独提交工作区变更。目标可能在确认期间启动。收到 `busy` 或 `stale_target` 且 `changed:false` 时，本次没有切换。收到 `unknown` 时先回读，禁止直接重发。提交成功后只传 `target` 查询，核对 `workspace_id`。
- 读取 `pending_interaction.kind`。单选 `choice` 只提交一个有效 ID，多选 `multi_choice` 可提交多个不同的有效 ID。单选误传多项会收到 `invalid_answer`，重新读取仍有效的请求后再答复。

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

### 结果与恢复

- `effective_from: "next_run"` 表示修改不会影响当前运行。get 的 `model` 与 set 的 `current` 表示下一次新 Run 的选择。运行中可另返 `active_model` 显示实际锁定值。未请求目录时省略 `available_models`。模型 ID、档位和在线状态只出现在结果中，不动态改写工具参数枚举。
- 相同设置返回 `changed:false`，不递增版本。成功回执按调用 ID 重放。等待确认时不提交，拒绝、权限不足、档位不支持或目标忙碌时不写入。遇到版本冲突先重新查询。
- 原生驱动部分成功时返回 `partial` 与已核验的实际状态。失联且无法核实时返回 `unknown`，恢复连接后先回读，不盲目重放或继续投递。只读驱动应声明能力限制。
- 外部调用默认关闭，当前咕咕账号按客户端授权。MCP 消息投递和模型、档位、工作区变更均遵守发起会话本轮审批模式。禁止通过外部 MCP 修改自动批准、Shell 权限、沙盒、工作区访问授权或 MCP 授权。详见[外部智能体包](../../../../external-agents/README.md)。

WorkBuddy 使用平台 ID `workbuddy`。仅可访问当前账号下已经绑定的会话，使用 ACP 加载原会话。可通过 `agent_list`、`agent_read` 和 `agent_send` 协作。`agent_set` 不支持更换其工作区。微信登录由用户在桌面智能体页主动发起，工具不触发授权。

### IM 交互恢复

支持分步问答的主人私聊逐题收集 `ask_user` 的答案，复核后发送“确认提交”才提交整组，发送“取消问答”放弃。无法准确表达的输入回原客户端处理。

桌面 QQ 私聊发卡后遇到 Core 短暂断线，只重试保存回执，不重发卡片。若发送记录仍在 `sending` 且回调没有消息编号，须核对主人、连接、会话、等待中的原运行及未过期的一次性确认或取消令牌。按钮选中不等于操作成功。不能确认结果时先查原会话，禁止重新执行。
