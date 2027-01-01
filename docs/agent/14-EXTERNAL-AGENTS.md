# 桌面外部智能体架构

[English](en/14-EXTERNAL-AGENTS.md) · [专题索引](00-INDEX.md) · [多智能体协作](15-AGENT-COLLABORATION.md)

用户在桌面选择客户端、工作区和模型，发送任务，随后可重新打开同一段原生历史。咕咕保存当前账号有权使用的会话绑定，客户端负责模型执行和登录。Web Host 不启动这些本机进程。想让咕咕委派一次临时研究，见[子 Agent](13-SUBAGENT.md)。

```mermaid
flowchart TD
  U[用户选择客户端并发送] --> D[桌面宿主核对账号和工作区]
  D --> M[外部智能体服务查绑定和队列]
  M --> C[Codex App Server]
  M --> A[ACP]
  A --> P[Antigravity / WorkBuddy / DSH / MiniMax Code]
  C --> I[统一消息与交互事件]
  P --> I
  I --> V[桌面时间线与确认界面]
```

五种驱动共用 [useExternalAgents](../../apps/ui/src/desktop/external-agents/composables/useExternalAgents.ts)。全量列表只校准状态。增量刷新需看到相同 `deliveryId` 从运行态转为完成，待答还要有独立 `interactionId`。草稿、标识缺失和迟到快照不触发声音。未读状态独立维护。

## 驱动能力矩阵

下表按[驱动声明](../../packages/external-agents/src/shared/ui.ts)、[连接探测](../../packages/external-agents/src/server/connection-manager.ts)和[原生适配器](../../packages/external-agents/src/server/drivers/native.ts)整理。它描述仓库支持的路径。现场还要核对当前版本握手、登录身份、模型目录和会话授权。

| 能力 | Codex | Antigravity | WorkBuddy | DeepSeek Harness | MiniMax Code |
| --- | --- | --- | --- | --- | --- |
| 协议与命令 | App Server · `codex` | ACP · `agy` | ACP · `WorkBuddy` | ACP · `dsh` | ACP · `mcode` |
| 激活 | 自动检测原生登录 | 主动登录 Google | 主动微信登录 | 自动检测原生配置 | 独立 profile（`mcode login --profile gugu`） |
| 隔离范围 | 独立 Codex Home，复用原生凭据 | 独立 Home 和登录 | 专用配置，按工作区启动 | 仅隔离会话存储 | 独立 profile（`~/.minimax-gugu`） |
| 审批模式（三档 IR） | `confirm` / `smart`（`auto_review`） / `full` | `confirm` / `smart`（`session/set_mode('auto')`） / `full` | `confirm` / `smart`（`--permission-mode auto`） | `confirm` / `full`（`allow_once`） | `confirm` / `smart` / `full`（`permissionMode` 配置项） |
| 历史与恢复 | 原生线程 | ACP 加载回放 | ACP 加载回放 | 原生历史，支持 ACP 恢复 | ACP 加载回放（待实机确认 `session/load`） |
| 定期核对原生目录 | 支持 | 支持 | 未启用 | 未启用 | 未启用 |
| 已建会话换工作区 | 支持 | 支持 | 不支持 | 不支持 | 暂不支持（草稿可切） |
| 推理设置 | 每轮传入 | 模型变体 | 模型变体 | 配置项 | 配置项 |
| 持续计时 | 选中 persistent 的运行 | 无 | 无 | 无 | 无 |
| 原生问答能力声明 | 有 | 单选及自填 | 多题及多选 | 当前 ACP 不支持 | 原生问卷 |
| 用量类型与默认刷新间隔 | 额度 120 秒 | 额度 300 秒 | 不轮询 | 余额 180 秒 | 不轮询 |

五者均有模型选择、停止、审批模式和可选咕咕 MCP 接入（Codex、Antigravity、WorkBuddy 和 DSH 支持原生删除，MiniMax Code 暂不启用）。问答与权限请求分开处理。删除前仍需核对原生身份和操作结果。草稿选目录与迁移已建会话是两种操作。图片和音频按当前连接与模型判断，ACP 读握手中的 `promptCapabilities`，不可从厂商名推断。

## 额度查询

[驱动采集](../../packages/external-agents/src/server/drivers/usage.ts) → [连接级缓存](../../packages/external-agents/src/server/usage-cache.ts) → 侧栏、个人设置和内置 `agent_usage`。各入口复用[额度契约和时间拆分](../../packages/model-gateway/src/providers/usage-quota.ts)。切换账号时丢弃旧快照。刷新失败保留最近成功值并标记失败，15 分钟后标记过期。

Codex 将已用百分比转为剩余百分比，额外积分和重置券分别取自 `rateLimits.credits` 和 `rateLimitResetCredits.availableCount`。同一连接在刷新周期内收到缺少积分或券的窗口推送时沿用已有读数，不延后完整查询。Antigravity 按模型组转换剩余比例，停用窗口不参与侧栏圆环计算。DSH 展示分币种钱包。

可见面板本地更新倒计时，不增加网络请求。工具按查询时刻固定倒计时，重放历史时保持不变。字段和示例见[工具规范](../../packages/agent/src/tools/README.md#agent_usage-额度快照)。

## 跟踪一次发送

1. [桌面入口](../../apps/desktop/src/main/modules/external-agents/index.ts)从可信账号建立服务。[连接管理](../../packages/external-agents/src/server/connection-manager.ts)区分未安装、版本不兼容、待登录、可用和探测失败。切换账号后重新核对实例，保留旧绑定。
2. [注册表](../../packages/external-agents/src/server/store.ts)关联咕咕会话和原生身份。[服务](../../packages/external-agents/src/server/index.ts)检查工作区、排队和当轮权限。WorkBuddy 和 DSH 可延迟创建原生会话，空建成功不代表模型已启动。
3. 以 DSH 为例，同名模型用账号和模型组成的完整目录 ID 选择，如 `["account-a","flash"]`。切换后重读可用档位。名称重复时请用户选择准确 ID，禁止猜测付费变体。
4. [驱动](../../packages/external-agents/src/server/drivers/)把原生事件映射到[共享消息结构](../../packages/external-agents/src/shared/ir.ts)。[桌面界面](../../apps/ui/src/desktop/external-agents/)展示消息、工具、引用和交互。持续计时取活动轮次的开始时间，切换下一轮模型不会改写正在执行的轮次。

## 外部智能体提问

MiniMax 选答后立即显示摘要，多选在后续步骤合并。Antigravity 的待答单题可点选或自填。WorkBuddy 支持一次提交多题、多选或跳过。跨会话用 `agent_read` 加 `view: "interaction"` 只查待答卡，即使会话仍在运行或已空闲。MiniMax 每步只选一项，按回执或重新读取的新题确认已选项和提交按钮。每步使用新请求及对应编号。仅在 `can_respond=true` 时用 `agent_respond` 提交当前请求，多选传 `option_ids`，多题按原顺序传 `answers`。敏感问题需回原会话处理。重复点击不会再次提交。刷新或重启后，已答内容以原生历史为准，缺少题目或结果时保留原消息。DSH 当前 ACP 通道仅提供授权，普通文字问题请直接回复。

`agent_set` 的 `interaction_kinds` 说明可答题型，`question_initiation` 表示发起能力。用 `interaction_status` 和 `pending_interaction` 判断是否待答。运行结束后仍可能有待答题。提交后用 `delivery_status` 核对原生接收状态，未知时勿重发。

### Codex 提问

Codex 原生选择题和自由回答复用聊天交互卡，多题逐项填写后统一提交。普通 Markdown 列表保持只读。同步审批和原生表单依赖原连接。普通动态 `ask_user` 在原轮结束前仍未答复时，可在原线程续接，刷新或重启后重新核对授权。异步问题不阻塞当前任务，可从原生历史恢复，已答只显示摘要。运行中追加到当前轮次，空闲时续接原线程。投递结果未知时不会自动重发。详见[共享提问协议](../../packages/external-agents/README.md#原生问答)。

## 进程生命周期

桌面启动装配注册表、收件箱和唤醒调度。管理连接按驱动请求建立。四个驱动共用[执行进程池](../../packages/external-agents/src/server/session-pool.ts)，最多 1 个未绑定预热和 3 个已绑定空闲进程。空闲满 10 分钟回收，超容量先回收最早归还的进程。唤醒后在原宿主中复核到期条目。执行中和等待交互的进程由运行持有。完整实施状态见 [PERF-2](../prds/PRD-PERF-2-桌面内存与资源生命周期优化.md)。

目录仅查看现有连接状态。没有快照时显示未检测，手动检测针对所选驱动。管理连接空闲 10 分钟后检查在途操作和运行依赖，自动额度读取不延长期限。可重建的空闲历史按归还顺序淘汰，四驱动合计最多 3 份、估算序列化体积 64 MiB。目录保留摘要，草稿、交互中和结果不明的详情受保护。

## 权限与恢复

每个客户端默认关闭咕咕 MCP。启用后，[MCP 入口](../../packages/external-agents/src/server/mcp.ts)提供工具发现和调用，[目录](../../packages/external-agents/src/server/directory.ts)复核当轮授权和绑定版本。客户端执行本地工具与调用咕咕工具各自检查权限。撤销授权后旧连接失效。跨会话任务按[协作规则](15-AGENT-COLLABORATION.md)处理。

```mermaid
flowchart TD
  R[用户重新打开会话] --> B{账号和绑定仍匹配}
  B -->|是| H[加载已绑定历史]
  B -->|否| L[恢复原身份再核对]
  H --> Q{上轮结果可核实}
  Q -->|是| V[显示原结果]
  Q -->|否| T[检查原投递与原生历史，暂停重发]
```

[目录核对](../../packages/external-agents/src/server/catalog.ts)按驱动合并并发扫描。上次成功后 59 秒的普通请求跳过扫描，满 60 秒可重扫，强制刷新绕过时间限制。列表缺项或查询失败不能证明会话已删除。升级时先看 [Codex Home](../../packages/external-agents/src/server/codex-home.ts) 或 [ACP 目录](../../packages/external-agents/src/server/drivers/acp/profile.ts)，[迁移器](../../packages/external-agents/src/server/drivers/acp/migration.ts)只迁移匹配的绑定，保留原件。

新增驱动时先声明能力，再接入[协议适配](../../packages/external-agents/src/server/drivers/acp/providers.ts)。按[包内指南](../../packages/external-agents/README.md)补齐身份、历史、撤权和断线恢复[测试](../../packages/external-agents/tests/)，最后同步两版矩阵。

### 短暂断联与会话恢复

- Antigravity 登录状态探测超时或连接中断时，沿用连接管理器的退避重试。CLI 明确报告未登录时才要求 Google 授权。
- Codex 在应用启动时遇到账号探测异常，或运行中管理连接短暂断开时，使用同一套退避重试。账号探测明确返回无登录账号时才提示登录。
- 连接恢复后，应用核对账号绑定并重新读取当前原生会话，刷新可用的用量信息。对投递结果未知的消息查询原轮次或回执，避免重复投递。
