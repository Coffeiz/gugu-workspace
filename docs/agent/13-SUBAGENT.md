# 子 Agent 运行架构

[English](en/13-SUBAGENT.md) · [专题索引](00-INDEX.md) · [运行循环](03-AGENT-LOOP.md)

主 Agent 将任务委派给同一用户、同一主会话下的内部子会话。子会话有自己的历史和 checkpoint。Web Host 与 Desktop 共用 Core 的委派服务和 Canonical Runner，各自负责调度、模型绑定和权限校验。目前内置角色为 Searcher。

用户要求比对两份文档时，主 Agent 可以把证据核对交给 Searcher，自己整理交付要求。派单回执只表示任务已登记，最终答复要区分已验证结论与未确认事项。

```mermaid
flowchart TB
  U[用户要求比对两份文档] --> P[主 Agent 确定核对范围]
  P --> C[Core 校验角色和授权引用]
  C --> D[持久化派单与子会话绑定]
  D --> H[宿主调度子运行]
  H --> S[Searcher 读取授权资料]
  S --> I[提交结果到父会话收件箱]
  I --> R[主 Agent 汇总结论并回复用户]
```

子会话的每轮回执、等待和唤醒归 [Store 协作模块](../../packages/agent-store/src/subagent/)。[桌面装配](../../packages/agent-host/src/sqlite/subagent-runtime.ts)持有运行端口。回报按投递与 run 标识取回，禁止将子轮完成直接投影为父会话的成功提醒。

## 如何选择协作方式

需要独立长期历史或原生客户端时，选[持久会话](15-AGENT-COLLABORATION.md)或[外部智能体](14-EXTERNAL-AGENTS.md)。临时核对资料可用下例。返回的 `child:0123abcd` 只在父会话内解析，不进入持久会话侧栏。投递、等待和 IM 权限见[多智能体协作](15-AGENT-COLLABORATION.md)。

```json
{"type":"subagent","agent_id":"builtin:searcher","task":"核对两份已授权资料"}
```

## 身份与授权

- `childId` 是父会话内唯一的短 ID。它首次生成于子执行 UUID，之后沿用。每次启动或续聊都有自己的执行 ID，父会话通过 `agent_subagent_bindings` 找到该短 ID 对应的子会话和最新执行。
- 运行中的子任务可通过 `agent_send` 向 `parent` 回传自己或绑定父会话已附加的文件。仅凭 `attach_id` 不能读取无关会话或草稿。宿主逐次验证账号、父子绑定与本轮运行，续聊后旧轮不能继续借用父会话权限。详见[协作附件](15-AGENT-COLLABORATION.md#智能体间传递附件)。
- 子 Agent 继承父 Run 的模型绑定。可使用的工具由角色预设和宿主运行时共同决定。Searcher 使用只读研究工具，文件读取依赖可验证的授权引用，Shell 可用时遵循宿主的确认规则。Web Host 的 IM 附件目前未接入 Searcher 文件引用。
- Web 与桌面按角色和宿主授权开放委派。IM 私聊和群聊均须核验本轮主人身份，群内还要复核工具策略。子任务只收到委派输入、授权引用及自己的历史。

### Shell 执行范围

- 桌面普通会话和已验证主人 IM 会话的子运行读取父会话的本机或隔离模式、工作区和实际批准模式。执行前复核 IM 主人绑定、工作区和子 Run 租约。上下文刷新和压缩保留用户选择的 Shell 模式。
- Web Host 主运行和子运行使用同一个会话 Shell 授权读取入口。子运行按父会话当前的工作区、沙盒和批准模式执行。仅管理员和用户都允许 system Shell 时，子运行才能请求 system 执行。需要确认时，卡片显示在父会话，回执只应用于发起请求的子 Run。
- 显式委派文件引用时，两端都装配只读的引用 Shell，仅接受 `cat -- 引用键`。宿主逐次复核该键是否属于本轮已授权的引用。

| 边界 | 主 Agent | Searcher |
| --- | --- | --- |
| 身份 | 宿主提供 owner 和父会话 | 仅允许 `builtin:main` 委派，独立执行 ID |
| 上下文 | 选择任务与材料 | 使用自己的历史，不能凭短 ID 读取父会话 |
| 工具 | 受当前场景和授权限制 | 预设检索、网页搜索与抓取，其他能力由宿主按授权装配 |
| 通信 | 派单、追加、等待、检查和取消 | 通过 `agent_send(target="parent")` 向父级发消息，不能递归派单 |

## 派单与恢复

`agent_create({type:"subagent", …})` 先持久化交付记录、子会话绑定和加密执行材料，再返回已排队状态。派单以父 Run 和工具调用 ID 防重，调度器按已登记执行领取。互不依赖的任务可并行派出。

Web Host 用 Redis 唤醒调度器，并由持久扫描处理漏掉的通知和重启恢复。Desktop 使用 SQLite 准入记录扫描新任务和恢复任务。两个宿主都以原执行 ID、checkpoint 和租约接续，子任务恢复时不会重新派单。

| 操作 | 行为 |
| --- | --- |
| `agent_send` | 通过短 ID 向活动执行追加消息。完成后可在同一或后续父 Run 发起新执行，保留子会话和短 ID。失败或取消后先检查原因，确需重做时另建任务。 |
| `agent_wait` | 按 `targets:[{target:"child:0123abcd"}]` 等待状态变化。单个子任务可在目标内加 `run_id` 回查指定执行。按回执编号核对结果，收件箱由运行时管理。 |
| `agent_cancel` | 传子目标和 `run_id` 请求取消当前子执行，保留子会话与历史。父 Run 的取消也可级联。 |
| `agent_read` | 列表用 `agent_list`，详情用 `agent_read` 查看执行状态和统一历史。查看摘要不会消费报告。 |

## 等待与会话收件箱

```mermaid
sequenceDiagram
  participant P as 主 Agent
  participant C as Core
  participant H as 宿主调度器
  participant S as 子 Agent
  P->>C: 派单并附授权引用
  C-->>P: 返回 childId 和排队状态
  H->>S: 领取已登记的执行
  P->>C: 等待指定 childId
  alt 子运行完成
    S->>C: 提交终态和报告
    C-->>P: 恢复或唤醒后交付报告
  else 等待到期
    C-->>P: 返回超时，子运行继续
  end
```

### 等待与恢复路径

```mermaid
flowchart TB
  A[主 Agent 等待子任务] --> B{任务仍在排队或运行吗}
  B -->|否| C[读取已有状态]
  B -->|是| D{宿主启用后台等待吗}
  D -->|否| E[保存检查点并暂停原 Run]
  D -->|是| F[结束当前 Run 并登记等待]
  E --> G[完成或到期后续跑原 Run]
  F --> H[完成或到期后领取记录并调度唤醒]
```

- 桌面主会话和已验证的 IM 主人会话可启用后台等待。Web Host 按委派端口装配。后台等待和父 Run 终态同事务保存，领取和唤醒入队也在同一事务内完成。重放不会延长原期限。
- 短 ID 默认指向最新执行。同一账号和父会话可跨父 Run 查已结束的执行。仍在运行时，跨父 Run 等待要求原派单启用 `allow_background_report`。后台等待绑定登记时的执行，宿主是否支持后台等待另行检查。
- 续聊复核工作区和资源授权，沿用子会话检查点中可持久化的历史及压缩摘要。按当前授权重建工具目录，复用共享上下文预算和摘要服务。相同条件下保持系统指令、工具和历史前缀稳定，压缩或授权变化可能改变前缀。实际命中和计费由模型服务决定。
- `childId` 为 8 位小写十六进制。每次派单最多附 32 个资源引用。`agent_read` 可用 `limit` 和 `cursor` 分页查看消息与已结束工具摘要，用 `run_id` 筛选轮次。查旧执行时以 `rounds` 内的编号为准，顶层仍描述当前执行。`timeout` 为 1–600 的整数秒，放在 targets 同级，省略时默认 600 秒。空对象等待收件箱不带超时。
- 新运行中父会话追加的指令与收件箱消费标记在同一检查点事务提交。`agent_read` 按顺序返回标记为 `source=parent_agent` 的消息，时间为消费时间。后续执行恢复指令文本，不继承临时提醒或附件授权。已完成答复后再追加时，保留前段答复并交付增补。
- 批量等待按登记时的运行编号观察子任务，续聊不会替换目标。读取终态可以重复，唤醒领取和加密回执入箱同事务提交。
- 例如等待 30 秒，到期时仍在运行就返回超时，不能据此重新派单。单目标子任务按持久化完成时间与截止时间比较，按时完成才按终态处理，再区分 `completed`、`partial`、`failed` 和 `cancelled`。授权被拒时检查角色与资源引用，回执丢失时先检查原执行。

子任务终态和加密报告随持久化提交。未读报告和子 Agent 发给父会话的进度消息按 owner 和会话读取，来源 Run 仍用于授权、追溯和解密。发给子 Agent 的追加指令仍绑定目标执行。父 Agent 保存已吸收结果的 checkpoint 时，同事务登记已读，已读条目自动退出未读索引，加密报告和防重记录继续保留。

### 历史清理

Web Host 和桌面按账号、父会话分别排序，以当前交付更新时间倒序排列，同时间按短 ID 倒序。最近 20 个子会话保留，第 21 个起才检查是否可清理。仍有活动执行、嵌套子会话、等待、未消费报告或未读消息的记录会跳过。因此实际数量可以超过 20。每次最多清理 100 个符合条件的子会话及相关交付、消息。这是按数量清理，没有固定天数的 TTL。

## 消息展示和 IM 投递

应用内可查看委派工具活动和独立的子 Agent 报告。IM 投递使用主 Agent 的正文，过滤内部子 Agent 工具详情和结果。QQ 流式投递仍保留无正文的工具调用边界，用它结束上一轮正文，让用户在子任务尚未返回时就能收到进度说明。

Desktop 继续观察处于内部等待的 Run，直到终态、需要用户处理的交互或连接断开。内部等待可以由子任务交付继续推进。

## 源码入口

- [工具与输入限制](../../packages/agent/src/subagent/tools.ts)
- [角色预设](../../packages/agent/src/subagent/searcher/definition.ts)
- [委派与续聊](../../packages/agent/src/subagent/service.ts)
- [交付与等待目标](../../packages/agent-store/src/subagent/delivery-store.ts)
- [运行循环](../../packages/agent/src/harness/execution/coordinator.ts)
- [后台等待](../../packages/agent-store/src/subagent/background-wait.ts)
- [清理条件](../../packages/agent-store/src/subagent/retention.ts)
- [服务端装配](../../apps/web-host/src/startup/agent.ts)
- [桌面调度](../../packages/agent-host/src/sqlite/subagent-runtime.ts)
