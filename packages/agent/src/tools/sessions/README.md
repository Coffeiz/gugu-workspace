# 智能体协作工具

本页维护公开参数与回执。执行顺序、合并算例和渠道边界见[多智能体协作](../../../../../docs/agent/15-AGENT-COLLABORATION.md)。

新运行通过 [共享目录](../agents/directory.ts) 生成授权后的工具定义。Beta 只接受下列八个名称，直调、转发和技能引用使用同一套名称。目标使用带类型的引用。宿主仍按每个动作独立授权。

公开参数与结果按八个工具定义。共享目录按目标和动作选择对应的读取、投递、设置或运行操作，再适配宿主的执行与确认恢复。MCP 只提供持久会话的操作，`session:…` 和 `child:…` 是目标引用。

## 模型收到的回执

Desktop 和 Web 共用[回执转换](../agents/receipt.ts)。八个公开工具的成功回执在顶层提供一次 `next_action`，批量结果和首发回执不逐项重复提示。程序按结构化字段判断状态，提示文字仅指导下一步。失败调用沿用统一错误处理。

模型文本由[共享格式化器](../../providers/tool-result-format.ts)生成。仅展开八个协作工具的 `{ok:true,data:{…}}` 成功外壳，业务字段、错误详情和第三方 MCP 数据保持原有层次。存储和恢复继续使用结构化工具记录。

`agent_list` 的目标、`agent_wait` 的批量结果及 `agent_read` 的内层记录满足[自适应列表](../README.md#自适应列表)条件时，按表头定位列。保留完整目标引用、游标及顶层 `next_action`。含嵌套对象的记录继续逐字段展示，待确认项和交互选项保持原格式。

创建子任务后的模型文本示例（省略可选元数据）：

```text
[tool_result]agent_create · success
[created]true
[status]queued
[target]child:abc12345
[type]subagent
[agent_id]builtin:searcher
[driver]gugu
[run_id]example-run
[task]核对已授权的资料
[background_report]false
[next_action]任务已异步派发，需要结果时用返回的 target 调用 agent_wait，无需重复创建。
```

后台等待唤醒和后台命令完成通知沿用工具文本格式。子任务最终结果与跨会话回报保留来源提示，正文使用同一套字段渲染规则。多行正文使用围栏，跨会话回报不构成用户授权。旧收件箱文本不做迁移。

- `created` 表示已建立任务。任务摘要合并空白，含省略号最多 160 个码点。`background_report` 表示创建时是否请求独立后台报告，不能用它判断已完成或已送达。
- 直接复用 `target`，无需从内部子任务编号拼接。协作字段统一为 `agent_id`、`run_id`、`message_id`、`updated_at`、`timed_out` 等。历史正文及业务载荷保持原样。
- `dispatch=queued` 用投递号等待，`reported` 无需等待。中止等待不代表目标取消。遇到未知结果先核对原回执，遇到待确认请求按授权处理。

## 当前可用

| 工具 | 典型参数 | 执行边界 |
| --- | --- | --- |
| `agent_list` | `{"include_creators":true,"include_models":true,"limit":20}` | 持久会话默认每页 10 条，limit 可选 1–50。按 driver、source、query、status 过滤并用 cursor 翻页。传 `include_creators:true` 返回创建目录，叠加 `include_models:true`（默认 false）按需返回各驱动的 `default_model_id` 与 `available_models`。只查子任务传 type=subagent，支持 limit（1–50，默认 32）、cursor 和 include_creators |
| `agent_create` | `{"type":"subagent","agent_id":"builtin:searcher","task":"核对已授权的资料"}` | 子任务的 resource_refs 使用本轮用户附带的文件引用键。持久创建按来源权限决策 |
| `agent_send` | `{"target":"session:42","message":"核对待办"}` | 持久消息最多 4000 码点。禁止向自身发送，子任务只可用 parent 回报 |
| `agent_read` | `{"target":"session:42","limit":5}` | 按轮次返回 `rounds` 与 `tool_summary`，`limit` 计轮次（默认 5、上限 20），使用 `cursor` 向前翻页 |
| `agent_wait` | `{"targets":[{"target":"session:42","run_id":"example-run"}],"mode":"any"}` | 1–8 个目标。持久目标逐个指定 run_id 或 delivery_id。顶层 `timeout` 可选，整数秒 1–600，默认 600。仅后台唤醒模式：已终态或需交互立即返回，未结束则登记后结束本轮，完成/失败/需审批时自动唤醒 |
| `agent_cancel` | `{"target":"session:42","run_id":"example-run"}` | 必填 target。持久会话另传 run_id 或 delivery_id，子 Agent 另传 run_id。宿主复核版本。自派排队项和独立运行跟随来源当前审批模式，其他来源和共享原运行强制确认，requested 只表示已请求停止 |
| `agent_respond` | `{"target":"session:42","request_id":"请求编号","response":{"decision":"deny"}}` | 按来源模式答复普通问题，权限请求须主人确认。choice 只传一个 option_ids 元素，multi_choice 可传多个。 |
| `agent_set` | `{"target":"session:42","list_models":true}` | 只传目标可查询。模型与档位可一起修改，工作区单独改。跨会话切换前等待目标空闲并核对 change_workspace。DSH 建会话和设置模型优先使用完整 ID 字符串，短名必须在账号间唯一。 |

示例中的编号和引用只展示字段格式。实际调用从本轮授权的目录和收据取值。模型看到的参数集合取决于入口与当前授权。

### 新建并接管

单建沿用原参数与回执。批建用 `{"type":"session","items":[{"title":"资料整理"},{"driver":"codex","title":"代码核对"}]}`。外部 MCP 和桌面 CLI 省略外层 `type`。每批 1–8 项，逐项复用单建字段，不能混用顶层单建参数或嵌套批次；仅列出当前宿主支持的驱动。任一项含 `task` 都须有投递权限，首发可能产生费用。

先核对全部目标，再按发起会话的有效权限决定是否展示一张整批确认卡。来源长期与当前模式均为自动时，新目标继承自动模式。一次批准或临时自动不传递。按输入顺序返回 `items`（`index` 从 0 开始）与 `created_count`。状态 `completed` 表示全部成功，`partial` 包含建成但首发失败，`failed` 表示未确认任何创建成功，`pending` 表示尚未结算完毕。执行期间允许部分成功，不回滚已建目标。遇到未知结果先核对原会话，禁止整批盲重试。

```json
{"type":"session","title":"核对待办"}
```

省略 driver 默认使用咕咕。创建其他驱动的持久会话时显式指定 driver。省略 task 不启动模型。空建和取消只需对应的控制能力，带 task 新建还需允许发送。无可信来源的创建默认请求确认。可通过 `workspace_id` 指定已授权工作区，通过 `model_id` 和 `reasoning_effort` 指定初始模型与档位。省略时使用目标默认设置。原生驱动只能选择其目录可核对的模型。附 task 时先建后发。成功时返回 `first_dispatch`。首发未确认时，仍返回已建目标和 `dispatch_error`，可从工具卡打开会话。按目标核对原投递，避免重复创建或发送。临时任务可附 resource_refs 和 allow_background_report。短编号只在对应父会话下解析，例如 `child:0123abcd`。

批量回执的每一项都含布尔值 `replayed`，表示该项是否重用了既有创建收据。桌面宿主为外部创建和设置预留 120 秒。创建响应丢失时只按来源会话、请求键和原始参数核对事务收据，不重复创建或发送任务。

- `created:true` 表示已建会话。若另有 `dispatch_error`，请单独核对首发任务。
- `created:false` 表示确认未进入原生创建且没有本地会话。按错误码排查后仅重试该项。客户端验证失败为 `client_unavailable`，目录读取失败为 `model_catalog_unavailable`，模型或档位复核不一致为 `model_selection_changed`，工作区校验失败为 `workspace_unavailable`，本地会话保存失败为 `creation_failed`。
- 桌面咕咕创建外部会话并首发时，`first_dispatch.tracking` 与普通发送共用跟踪登记。登记失败保留原投递号，禁止因此重发。回报不登记跟踪。
- 外部会话创建复核失败时，`code` 标识处理结果，`stage` 标识失败环节，`reason` 给出可核实的原因类别。例如 `approval` 与 `changed` 表示批准版本已变化，`model_catalog` 与 `timeout` 表示目录请求超时。无法确认原因时只返回 `failed`。不要从单次失败推断客户端离线。
- `stale_target` 表示创建计划复核失败，`denied` 表示未获批准。两者均返回 `created:false`，不生成首发或投递号。外部会话的批准绑定请求键、来源、任务、权限、目标账号与工作区、模型 ID 和档位。刷新模型显示名不会作废批准。
- `created:null` 表示尚不能判定是否已创建。`outcome_unknown` 表示无法确认。例如原生创建已发出但尚无本地收据。不要据此重试整批或重复派发。

### 忙碌目标和撤回

排队成功只代表消息已保存。桌面目标在创建运行检查点之前启动失败时，按投递号查询返回 `failed`，同一调用仍复用原收据。确认启动失败并排除故障后，可用新调用重新派发。遇到存储空间不足时先释放空间，再核对投递状态，结果未知时不要重发。

具有可信运行身份的咕咕与桌面外部 MCP 派发时，默认 `if_busy: "reject"`。目标忙碌返回 `busy`，不新增消息。需要排队时显式调用 `agent_send`，例如 `{"target":"session:42","message":"核对待办","if_busy":"queue"}`。原生目标等待空闲。关联回报返回 `reported`，按原运行合并，无需礼貌回执。同轮可继续派发新任务。普通排队可跨轮次按原目标和 `delivery_id` 核对。回报的投递号不代表回报方的运行。原生会话解除阻塞后仍无确定终态时返回 `unknown`，检查结果项的 `code` 区分引用不匹配和执行结果未确认。缺少来源运行的直接调用不支持排队。

桌面咕咕（含 IM）向外部会话发送时，宿主为恢复连接、读取历史和登记投递预留 120 秒，不等待模型完成任务。宿主响应中断后只用原调用键查询一次回执，不重新派单。匹配的回执沿用原投递号并恢复跟踪。没有可信回执时，工具返回 `dispatch: "unknown"` 和 `code: "outcome_unknown"`，本轮可继续核对。请先用 `agent_read` 核对目标，不能据此断定未送达或自动重试。用户主动停止仍按取消流程处理。

宿主按账号、来源会话、目标与编号核对唯一派单收据。同一来源可跨轮操作。回报不授予取消权，模型不能指定派单归属。

排队收据的 `run_id` 为 `null`，用收据中的 `delivery_id` 通过 `agent_wait` 核对指定投递。撤回时向 `agent_cancel` 提交同一目标、投递号，由宿主核对版本。桌面咕咕发起撤回后，确认意图生效期间暂停领取对应排队项，保持原有顺序。拒绝、到期或发起运行结束后解除暂停。确认时仍排队且尚未领取才返回 `removed` 和 `changed:true`。原生目标切换到下一轮后，仍可按原投递号查询已登记的历史终态。已转入运行或版本变化时重新读取并重新确认。等待确认中的运行也能申请停止。返回 `requested` 后继续核对终态。`already_terminal` 表示该运行此前已结束，本次没有执行取消。Codex 的队列追加使用 `joined` 收据，`delivery_id` 标识追加消息，`run_id` 指向共享运行。追加投递不能用于停止共享运行。

### 读取、等待和恢复

- 会话列表只提供摘要。用 `target` 定位，`driver` 区分智能体，`source` 和 `chat_type` 区分消息来源。结合 `phase`、`queued_count` 及 `capabilities` 中的发送与排队能力判断是否可派单。用 `agent_read` 查消息，`agent_set({"target":"session:42"})` 查设置，按需传 `list_models:true`。只有显式传 `include_creators:true` 才请求创建目录，叠加 `include_models:true` 才按需附带可用模型目录（`default_model_id` 与 `available_models`）。创建时 `model_id` 未命中或存在歧义会区分 `not_found` / `ambiguous`，并返回 `available_models` 与 `usage_hint`。
- 单任务也要传 `targets` 数组。多任务示例为 `{"targets":[{"target":"session:42","delivery_id":"a"},{"target":"session:42","delivery_id":"b"}],"mode":"all"}`。请替换为真实回执。若把执行引用放到顶层，按 `tool_input_invalid` 中的 `usage_hint` 和 `example` 修正等待参数，不要重新派单。
- `agent_list({"type":"session","status":"failed"})` 仅筛选最近一轮失败的会话。外部会话会附带最近失败的 `delivery_id`。当前空闲和上次运行失败可以同时成立。不会列出最新运行已成功的历史失败项。
- 精确查询接受客户端附带的合法 `limit`，只查状态，不能带 `cursor`。外部目标不可见时，读取和等待返回 `target_unavailable`。目标可见但查不到指定轮次时返回 `delivery_not_found`。等待读到其他编号时标记 `reference_mismatch`，已知投递的结果无法确认时标记 `outcome_unknown`。`stale_target` 用于操作所依赖的版本或绑定已变化。先核对目录和原始回执，勿重复派单。
- 子任务用 `agent_list({"type":"subagent"})` 后按返回状态筛选，不传 `status`。用 `agent_read({"target":"child:1234abcd"})` 读取子任务历史，可选 `limit` 和 `cursor`。传 `run_id` 筛选历史轮次，未匹配时返回 `stale:true` 和空轮次。
- `agent_read` 读取会话失败轮次时仍可返回历史，时间线的 `failure` 描述最新运行。指定 `delivery_id` 或 `run_id` 查询状态时读取 `snapshot.failure`。顶层 `error` 表示读取本身失败。缺少分类的旧时间线仍返回 `run_failed`。
- `agent_wait` 即时回执及后台唤醒均按投递返回 `results[].failure`。只有已核实的失败才附带原因。按 `code` 判断处置方式，`message` 用于展示，`stage` 是归类阶段，`provider_code` 仅在识别出受支持的业务码时提供。参考[外部运行错误](../../../../external-agents/README.md#运行失败与重试)。
- `retryable` 只表示错误可能暂时存在。重试前检查原投递和已执行的工具，不能据此自动重复发消息、写入数据或重新派发任务。结果未知时先核对，不推断任务已失败。
- `agent_wait` 返回 `cycle` 表示当前会话等待自身、同一来源重复登记等待，或等待关系成环。请结束已有等待或改用其他目标。回查投向当前会话的消息时也不能等待自身。

- 历史用 `agent_read`，必填 `target`（内置咕咕、外部会话和 `child:` 子智能体口径统一），可选 `limit`（1–20，默认 5，**计轮次数**）和 `cursor`，返回 `rounds`、`has_more` 与 `next_cursor`。每轮内含正序 `messages`（单条正文上限 4000 字，超出标 `truncated: true`）与可选的轮级 `tool_summary`（含 `total`/`success`/`failed`/`cancelled`/`active`/`unknown`、去重计数的 `tools`（最多 16 项，超出置 `tools_truncated: true`）、以及仅展开失败项的 `failures`（含可选的原始 `error_code` 与脱敏 `error_excerpt` ≤120 字））。`elapsed_ms`（工具累计耗时）和 `wall_ms`（本轮最早开始到最晚结束墙钟差）**仅在存在实测数据时返回，缺失时省略，不以 0 冒充**。外部长消息可通过 `content_tail` 检查结尾，续读时将 `next_content_cursor` 原样传入 `cursor`，按顺序拼接每段 `content`，不拼接预览。完整工具参数与输出在会话详情查看。
- 子会话的 `child:…` 仅在原账号、原父会话内有效。`agent_send` 向活动执行追加消息，完成后只需给原目标发增量要求，同一父运行内也能多次续聊。新执行返回独立 `run_id`，重放原调用沿用原回执。续聊重新校验工作区及资源权限。
- 运行中追加的父指令按消费顺序进入子会话历史，标记为 `source=parent_agent`，随检查点提交；续聊恢复文本，不重新授权附件。已答复后到达的指令只需补充新增内容。
- 内置主会话可用 `agent_wait({"targets":[{"target":"child:0123abcd"},{"target":"child:89abcdef"}],"mode":"all","timeout":30})`，也可混合已授权的会话执行引用。批量子目标按登记时的执行编号锁定。重复查询已完成结果不重新投递，登记后不要轮询。
- 单个子任务默认等待最新执行。核对某次结果时使用 `agent_wait({"targets":[{"target":"child:0123abcd","run_id":"01234567-abcd-4123-9123-456789abcdef"}]})`。执行编号来自对应派单回执。跨父运行查终态无需后台标记，等待仍活跃的执行需原派单允许后台回报。
- `RUN_NOT_FOUND` 时通过 agent_list 核对原会话及编号。`WAIT_NOT_ALLOWED` 时查看进展，勿重复派单。`SESSION_NOT_RESUMABLE` 表示已失败或取消，先核对原因再决定是否另建任务。
- 对单个子任务的默认等待沿用原后台回投。空对象保留后台 Shell 等待。多个目标支持 any、all，on_interaction 默认 return。
- 内置普通会话之间可在支持恢复的运行中登记 wake。来源成功收尾时持久化等待组，领取和加密收件箱写入共用事务。来源忙碌时保留回执。持久登记成环时后登记方收到一次 `cycle` 回执。桌面主会话及已验证的 IM 主人可混合等待咕咕和四种外部会话。`agent_wait` 仅支持后台唤醒登记：`ready` 表示条件已满足，`registered` 表示本轮应结束，等待系统恢复（默认 deadline 为当前时间 + 10 分钟）。无法登记时返回 `unsupported`，请改用 `agent_read` 查看进度。不要重新派发或重复等待。外部 MCP 的工具定义开放 wake（即具备 `external_wake` 授权）时才开放 `agent_wait`，登记续跑沿用发起会话的审批模式。登记完成后即使连接关闭，宿主也会保存结果。宿主在结果到达时复核账号、会话绑定、审批版本与额度，复核通过后无需再次审批。外部回执作为协作资料进入会话，自动续跑产生的新一轮不继承续跑额度。停止跟踪仅停止通知。
- 只查待答用 `agent_read({"target":"session:42","view":"interaction"})`。该视图不带历史、分页或执行编号，不接受 child 目标。没有待答时返回 `pending_interaction: null`，不轮询。`status` 表示执行状态，`interaction_status` 为 `pending` 或 `none`，`has_pending_interaction` 标记是否存在当前可见请求。执行完成后仍可有待答。`agent_set.capabilities.interaction_kinds` 只列可回答的类型，`question_initiation` 为 `unknown` 时须由目标确认可用工具，`unsupported` 表示该通道不支持发起问答。默认历史页也会附上待答。
- 按 `pending_interaction.response_format` 填写 `response`，尖括号内容需替换。选项 ID 是从 `"1"` 开始的字符串，每题独立编号，仅当前请求有效。不要提交标签、原生编号或自行拆分 ID。仅在 `can_respond` 为真时使用其中的 `request_id`。异步问题在运行中和空闲时都可能出现。凭据及本地专属请求走原入口。`agent_set` 只报告交互能力，不提交答案。
- 外部智能体请求读取其他会话历史或登记等待续跑时，可由咕咕在主人私聊发起一次性确认。先读取当前请求，再调用 `agent_respond` 生成确认卡。仅口头同意不会提交决定。其他外部智能体不能代批这两种请求。
- `agent_respond` 必填 `target`、`request_id`、`response`。单题或权限响应为 `{"decision":"allow_once"}`、`{"decision":"deny"}`、`{"text":"继续"}`、`{"option_ids":["1"]}`。一次只能选一种，权限仅限本次。宿主按策略审批并复核当前请求后才提交，成功返回 `status: "submitted"`。外部答复的 `delivery_status` 区分已提交（submitted）、原生接收确认（confirmed）和送达未知（unknown）。确认接收不保证模型采用了答案。用交互视图或目标历史核对，不重发。
- 外部会话返回 `already_submitted` 时停止提交，`outcome_unknown` 时只核对。已失效的编号返回 `expired`，题目已变更返回 `stale_request`，当前来源查不到的编号返回 `not_found`。均按 `code` 判断，不能据此推断其他来源的记录。
- 已验证 IM 主人可在私聊和群聊直接完成确认（群聊回调严格绑定发起者，仅展示操作范围摘要，审批仍绑定完整参数与版本）。外部 MCP 支持向可远程处理的外部会话提交答复，咕咕目标请由咕咕会话处理。

## 识别会话与操作范围

`driver` 标识智能体驱动，`source` 标识实际来源。桌面端按当前账号的 IM 绑定投影来源，Web Host 使用会话来源。`source: "qq"` 可以找到 QQ 私聊与群聊，`source: "web"` 不混入已绑定的桌面 IM。`chat_type` 为 `c2c`、`group` 或空，`is_current` 指向调用工具的运行所在会话。发送权限以调用方为准，禁止向自身发送不影响接收其他会话的派单。

先检查 `capabilities.read`、`send`和 `get_settings`。当前会话禁止自发、绑定不可用时，`restriction_reason` 说明具体原因。目录只提示能力，执行时仍检查归属、连接和确认门。

IM 按本轮发送者核验主人身份。已验证主人在群聊与私聊使用相同的会话协作工具。普通成员、未知身份和失效授权即使进入工具允许列表，也不能发现或执行这些工具。只有同账号且绑定有效的 IM 会话能接收内部派单。内部派单不等于向群成员公开发送消息。桌面端 `group_context_search` 仅查本轮入口消息之前的历史。后续轮次能搜到的内容可能包含内部回报，不能据此认定 QQ 已收到。核对群回复应查对应出站回执，`unknown` 时不要自动补发。

查询、普通派单、关联回报和等待按既有规则直接执行。创建会话、代答普通问题等按本轮权限处理，`auto` 允许的动作自动通过，`confirm` 请求确认。提权和危险操作仍需相应确认。群内确认只展示范围摘要，只有原发起主人可操作。群聊和私聊中，协作智能体只向原派单会话回报，由用户直接联系的智能体汇总回复。两种模式均不向 IM 转发协作消息。

## 派发跟踪

派发成功只表示目标已接收。持久会话返回 `delivery_id` 时，保存该编号并结合来源会话查询进度。`tracking: true` 表示宿主持续核对检查点或原生状态。重放沿用原跟踪关系，停止跟踪只停止更新回执，目标任务继续执行。

| 场景 | 行为 |
| --- | --- |
| 等待交互或到达终态 | 更新跟踪回执，不向 IM 推送状态摘要，也不唤醒来源会话 |
| 需要完成后汇报 | 来源调用 `agent_wait` 登记后台等待并在唤醒后汇总结果 |
| 目标主动回报 | 使用 `agent_send` 向派单方回报，收到 `reported` 后无需重复发送。关联回报由来源运行读取或按续跑规则处理 |
| 需要主人操作 | 确认卡片独立投递，保留身份、权限与群聊发起者绑定校验 |

## 设置和权限

查询传 `{"target":"session:42"}`，需要完整模型目录时加 `list_models:true`。结果含会话设置、当前模型可用的推理档位、工作区及修改能力。查会话列表用 `agent_list`，查消息和简短状态用 `agent_read`。

切换工作区前用 list_workspaces 核对授权。个人文件用 personal，桌面目录用 desktop:UUID，Web 目录用数字编号。审批模式通过会话权限设置调整。宿主在变更前读取当前值，必要时确认并在提交时复核。

```json
{"target":"session:42","model_id":"example-model","reasoning_effort":"high"}
```

### 协作工具的复核与纠错

- 会话列表的 `observed_at` 是该页查询完成时间。确认卡可能让同一批次的后续调用晚几分钟才执行。取消返回 `already_terminal` 时，按执行编号核对最新状态，勿用确认前的列表判断当前运行。
- 外部会话的 `queued_count` 包含宿主本地队列（含暂停项）与共享收件箱待投递数量。外部设置查询返回 `workspace_name`，切换收据的 `previous` 和 `current` 也包含该名称。
- 外部设置查询返回 `stale_target` 时重新读取当前目标。遇到 `target_unavailable`、`unavailable` 或 `settings_read_failed` 时核对目标可见性、客户端连接和目录状态。查询错误不代表已经修改配置。
- 桌面咕咕会话的 `queued_count` 表示正在排队的跨会话投递数。查询 `agent_list({"status":"queued"})` 时也会返回运行中且有排队消息的目标，主阶段仍为 running。子 Agent 目录按父会话隔离，跨轮可复用。
- 显式指定的咕咕会话标题不会被首轮自动命名覆盖。省略标题仍允许自动命名。
- DSH 的短名匹配多个账号时返回 `ambiguous_model`，在已加载的目录中找不到时返回 `model_not_found`。请按完整模型 ID 重新选择。
- 外部会话切换工作区时，若宿主回执丢失，桌面只核对同一请求已提交的收据。无法确认时先回读当前设置，不要盲目重发。

- `agent_list` 的 `type=session` 查询持久会话（含外部智能体），`type=subagent` 查询当前父会话下的子任务。两者独立，子任务为空时返回成功的空列表。群聊发起子任务和恢复执行时均复核原运行的主人身份，不继承其他群成员或后续消息的授权。
- 子会话分页可从 `{"type":"subagent","limit":6,"include_creators":true}` 开始。下一页原样带回 `next_cursor` 作为 `cursor`，直到返回 null。仅在同一账号、同一父会话下复用。遇到 `INVALID_CURSOR` 从第一页重新查询。
- `INVALID_RESOURCE_REFS` 表示引用不适用或未获授权。桌面也接受与本轮附件精确匹配的文件链接。`open_item(reference_only=true)` 单独生成的链接不会授予委派权限。请让用户随本轮消息附带文件，不要传裸路径或文件夹链接。需要读取会话时使用 `agent_read`，无需文件时省略 `resource_refs`。
- DSH 的完整模型 ID 是字符串，例如 `{"model_id":"[\"example-account\",\"flash\"]"}`。只有一个账号匹配时也可传 `"flash"`。查询和回读以完整 ID 为准。DSH 新建从客户端独立目录取值，已有会话使用该会话的模型目录。切换保存下一轮偏好，发送前由实际连接核验完整 ID，不能切换时停止发送，不能改用其他账号。
- 对其他桌面咕咕会话，先查空闲状态和 `capabilities.change_workspace`，再单独提交工作区变更。目标可能在确认期间启动。收到 `busy` 或 `stale_target` 且 `changed:false` 时，本次没有切换。收到 `unknown` 时先回读，禁止直接重发。提交成功后只传 `target` 查询，核对 `workspace_id`。
- 多题 `questions` 按返回顺序一次答全，例如 `{"answers":[{"question_id":"q1","option_ids":["1"]},{"question_id":"q2","text":"蓝色"}]}`。遵守各题的 `selection_mode` 和 `allow_custom_answer`。过期时重新核对当前题，投递结果未知时不要重发。
- `stepwise=true` 表示按步提交。首步按单选处理，后续仅在客户端给出时展示 `selected` 和 `control`。例如先选图像，拿到新请求后按新编号选音频，再在新一步选择 `control=submit`。每步均需核对当前选项，提交回执已有下一题时直接使用，否则按需只查待答。不要自动勾选、代为提交或把取消当作普通答案。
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
- 外部调用默认关闭，当前咕咕账号按客户端授权。内部派单与关联回报通过校验后直接提交。MCP 读取会话历史、登记后台续跑和变更模型、档位、工作区遵守发起会话本轮审批模式。禁止通过外部 MCP 修改自动批准、Shell 权限、沙盒、工作区访问授权或 MCP 授权。详见[外部智能体包](../../../../external-agents/README.md)。

登录、目录切换和模型能力按[驱动能力矩阵](../../../../../docs/agent/14-EXTERNAL-AGENTS.md#驱动能力矩阵)核对，工具不代用户登录。

### IM 交互恢复

支持分步问答的主人私聊逐题收集 `ask_user` 的答案，复核后发送“确认提交”才提交整组，发送“取消问答”放弃。无法准确表达的输入回原客户端处理。

桌面 QQ 私聊发卡后遇到 Core 短暂断线，只重试保存回执，不重发卡片。若发送记录仍在 `sending` 且回调没有消息编号，须核对主人、连接、会话、等待中的原运行及未过期的一次性确认或取消令牌。按钮选中不等于操作成功。不能确认结果时先查原会话，禁止重新执行。

`agent_send` 和底层 `agent_send` 共用可选的 `items`，1–10 项整批合计不超过用户附件的单文件上限（当前 100 MB）。单项用 `path` 或 `attach_id`，任一预检失败则整条拒绝。历史附件的归属在会话级，来源运行结束不会自动使附件失效。执行时核验当前运行。子任务可向父会话回传自身或当前绑定父会话的已附加文件，其他会话 ID 不可用。图片须通过解码校验。用 `index`（从 1 开始）、`code`、`next_action` 定位首个失败项。结果未知时只查原投递，不自动重发。重放核对附件内容和文件名。参见[消息与附件](../../../../../docs/agent/15-AGENT-COLLABORATION.md#智能体间传递附件)。

子 Agent 的列表和历史通过 model.id 提供每轮已持久化的模型绑定标识，model.selection 为 inherited。历史条目以 run_id 对应执行，缺失旧记录时省略模型字段。该标识用于核对继承，不能作为模型名称或切换参数。
