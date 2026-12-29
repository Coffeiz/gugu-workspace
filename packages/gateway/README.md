# @gugu/gateway · IM Gateway

Desktop 和 Web Host 共用这里的平台连接、收发和事件契约。各宿主装配凭据、绑定、持久化与 Agent 调度。

本包处理 IM 消息交付。模型网络策略和请求转发见[模型网关架构](../model-gateway/README.md)。

## 当前公开入口与消费方

| 入口 | 公开能力 | 消费方 |
|---|---|---|
| `@gugu/gateway` | `createGatewaySupervisor` 管理连接生命周期。消息 IR、`imAdmissionKeys`、入站预检和交互契约用于消息解析、去重与控制分流 | Web Host 和 Desktop 网关 |
| `@gugu/gateway/qq`、`/feishu`、`/wechat`、`/telegram` | 各平台连接、授权、解析、发送与平台回执处理 | 两端的平台适配器 |
| `@gugu/gateway/media` | 共享入站媒体处理能力 | 两端的附件和媒体接线 |

Core 决定消息是否触发 Agent、绑定哪个会话、使用哪些场景权限，并管理 Run 生命周期。Host 提供可信身份、连接凭据、存储和进程装配。Database 提供表结构、事务和原子持久化能力。当前 Web 在可信准入后封装消息并写入 PostgreSQL inbox，Desktop 经 IPC 写入 SQLite inbox。两端已复用平台 sender，入站交接和部分投递编排仍由宿主分别实现。

## 平台实现

| 平台 | 连接与发送 | 授权与消息解析 |
|---|---|---|
| 微信 | [轮询](src/platforms/wechat/polling.ts)、[iLink 客户端](src/platforms/wechat/client.ts) | [扫码授权](src/platforms/wechat/pairing.ts)、[消息解析](src/platforms/wechat/message.ts) |
| 飞书 | [长连接](src/platforms/feishu/connection.ts)、[发送](src/platforms/feishu/sender.ts) | [设备授权](src/platforms/feishu/pairing.ts)、[消息解析](src/platforms/feishu/message.ts) |
| QQ | [长连接](src/platforms/qq/connection.ts)、[发送](src/platforms/qq/sender.ts) | [扫码授权](src/platforms/qq/pairing.ts)、[消息解析](src/platforms/qq/message.ts) |
| Telegram | [轮询](src/platforms/telegram/polling.ts)、[对话回复](src/platforms/telegram/sender.ts)、[定时投递](src/platforms/telegram/delivery.ts) | [Token 与 Webhook 校验](src/platforms/telegram/pairing.ts)、[消息解析](src/platforms/telegram/message.ts) |

- [IR](src/ir/) 定义消息、交互回调和回复。平台载荷中的身份需与宿主提供的连接对照。
- [连接监督](src/runtime.ts) 管理连接生命周期。[入站预检](src/runtime/inbound/preflight.ts) 处理交互、绑定与控制消息。宿主在发起 Agent 或发送回复前复核当前绑定。
- **统一传输与媒体下载策略**：四个平台（QQ / 飞书 / 微信 / Telegram）的 API 与媒体下载请求统一经由 [`gatewayRequest(platform, input)`](src/runtime/latency.ts) 包装，默认开启 `reuseProxyTunnel: true` 并接入进程内延迟观测；代理与 DNS 安全校验由 `transport` 单点负责。若平台适配器在发请求前仍需独立调用 `resolvePinnedTarget`（如 QQ 附件下载和各平台 WS 建连），必须同时传入 `proxyResolved`（按当前 URL 是否命中代理判定），HTTPS 签名媒体直链还须传入 `signedWebGet: true`，避免在 TUN Fake-IP 或未授予本地网络权限时误拒公网 CDN。
- Desktop 的[连接设置](../../apps/desktop/src/main/modules/im/connect/)与[网关](../../apps/desktop/src/main/modules/im/gateway/)使用本机加密凭据和 SQLite。Web Host 的[连接设置](../../apps/web-host/src/modules/im/connect/)与[网关](../../apps/web-host/src/modules/im/gateway/)装配账户、PostgreSQL 和 Redis。
- 微信的桌面入口可从[扫码绑定](../../apps/desktop/src/main/modules/im/connect/platforms/wechat/index.ts)追到[轮询和回复](../../apps/desktop/src/main/modules/im/gateway/platforms/wechat/index.ts)，再查看[扫码测试](../../apps/desktop/tests/wechat-pairing.test.ts)和 [Web Host 平台测试](../../apps/web-host/tests/im/gateway/wechat/)。

## 入站 API

Gateway 拥有消息 IR 和入站、投递的状态语义。Web 的 PostgreSQL 仓储位于 Web Host IM 模块，Desktop 的 SQLite 仓储位于 Core IM 模块。Database 提供两端共用的结构与事务基础设施。见 [数据库迁移](../database/README.md#数据库迁移)。

`receiveMessage(connection, event, store)` 接收平台适配器产出的 `ImReceivedMessage`，核对可信连接后，通过 `ImInboundStore.recordInbound` 写入。回执为 `queued`、`recorded`、`duplicate` 或 `ignored`。写入失败或提交结果未知时由适配器抛出错误。

Web Host 将 QQ、飞书、微信写入 PostgreSQL 收件表。Telegram 在同一个事务中写入收件并推进长轮询游标，已有 Redis 游标用于首次切换。新消息的去重键与待处理状态一起提交。Web 仍消费切换前遗留的 Node Redis Stream 消息，新连接写入 PostgreSQL。群注意力从 PostgreSQL 收件和已持久化的会话历史读取短期消息。

| 消费端口 | Web Host | Desktop |
|---|---|---|
| `claimInbound` | 设置 PostgreSQL 租约。租约到期后可以重新领取原收件 | 从 SQLite 读取当前连接的待准入收件，通过稳定客户端消息 ID 找回已登记的 Run。已关联的收件由投递恢复路径读取 |
| `settleInbound` | 会话与 Run 调度事务提交后，用仍有效的租约确认 | 发现对应的 Run 已持久登记后，将收件关联到该 Run。最终投递通过独立回执确认 |

Web 定期扫描数据库补领，未确认的收件须等原租约到期（默认 120 秒）。完成的收件保留去重键，后台清理超过 30 分钟的密封载荷。Desktop 的收件与附件元数据原子提交，发送中的回复继续使用已有的投递收据。两端使用独立数据库，去重作用域限于各自数据库。

## 后续 API

| API | 调用方 | 结果与保证 |
|---|---|---|
| `sendMessage(command)` | Agent 回复、IM 主动发送工具和宿主通知 | 按幂等键登记投递，返回 `deliveryId`。平台已受理由投递结果单独表示 |
| `getDeliveryStatus(scope, deliveryId)` | Agent 工具和诊断界面 | 在可信作用域内查询排队、已受理、失败或结果未知 |

首阶段保留群聊只记录、控制命令和交互回执分流。消费前复核绑定、会话、发送者与附件归属。出站迁移时保留 QQ 主动发送、被动回复和平台序号约束。平台可能已受理而回执丢失时保留未知状态，按平台能力核对后再决定是否重试。

## IM 确认投递

桌面端、Web Host 和所有平台适配器统一调用 [formatImChoiceText](src/runtime/delivery/prompt.ts)。确认门和普通单选共用排版，宿主不得再拼接选项或追加另一套回复提示。原生按钮仍由平台渲染。

1. 标题和操作摘要各占一行。群内只显示可信工具名称和客户端核对提示。无可信名称时省略名称，不展示参数、内部编号、令牌或凭据。
2. 空一行后按原卡顺序逐行列出选项，格式为 `序号. 文案`。再空一行，只给一条回复提示。纯文本无需 Markdown。
3. 普通确认仅在同时签发确认和取消动作、当前作用域只有一张待答卡时接受数字。群聊由发起任务的已验证主人 @ 机器人，私聊无需 @。支持引用回复，只解析新输入。普通问答保留原有交互规则。
4. 多卡时转原生按钮或客户端处理，禁止默认选最新卡。请求 ID 只用于内部定位，不接受带井号的文本审批指令。
5. 群聊和私聊的数字决定首次提交成功后，在原会话反馈「已确认，咕咕会继续处理。」或「已取消本次操作。」仅表示决定已接收，不代表工具已执行成功。重放不再次提交或反馈，回执结果不明不自动补发。

### 消费与反馈入口

- `handleImTextChoice` 固定作用域并处理反馈。只有未命中才继续普通入站。QQ、飞书、Telegram 的私聊和群聊以及微信私聊均使用此入口。
- `createImTextChoiceConsumer` 对接宿主查询及提交端口。`matchImTextChoice` 复用投递时的 `supportsImConfirmationText`，检查有效动作及原始顺序。PostgreSQL 必须在锁内完成匹配再投影，SQLite 只返回候选标识与可用选项，在兑换时复核。
- `submitImChoice` 供数字和原生动作共用。原生按钮先校验平台消息证明，再提交动作，使用 `imNativeChoiceFeedback` 生成原生提示。QQ 协议 ACK 只代表收到事件。
- 宿主按平台、连接、发起人及事件查重，保留自身事务和授权校验。反馈前再次核验发送资格。平台可能已经收到回执时，禁止回退重发或将数字转成新任务。
- 新平台接入需覆盖 [确认生命周期测试](tests/confirmation-lifecycle.test.ts)，使用模拟发送器验证重放、撤权和失败路径。

群聊示例

```text
请确认操作
智能体设置，请在咕咕客户端核对详情。

1. 确认
2. 取消

请发起人 @机器人 回复序号。
```

- QQ 使用当前会话的消息格式。兼容模式直接发纯文字，Markdown 模式优先发按钮。飞书与 Telegram 优先原生交互，微信使用文字。平台明确拒绝原生消息后才可复核授权并转文字。送达未知时停止，避免发出重复确认。
- 桌面端以 `text:` 前缀区分文字投递记录与原生按钮消息，文字记录不能用作按钮回调凭证。Web Host 以投递类型区分。两端按原会话和发起人查找有效动作，复用原交互服务消费，不从聊天正文接收动作令牌。
- 回归时分别检查原群主人与其他成员、跨群回复、撤权、过期和重复作答。群聊未提及机器人时不能用数字审批，也不接收密钥。

## 验收

QQ 入站共享链路需覆盖重复事件、提交后未唤醒、领取后重启、同一会话的消息顺序，以及群聊只记录。PG 与 SQLite 运行相同的契约用例。Core 已登记 Run 后重领同一事件，应返回原 Run。

修改平台后，先运行 [Gateway IR 测试](tests/)，再运行对应的[桌面测试](../../apps/desktop/tests/)和 [Web Host 测试](../../apps/web-host/tests/im/gateway/)。真实平台验收覆盖授权、绑定、私聊收发和桌面重启。支持平台按钮时，同时验证有效回调、重复回调和撤权后拒绝。

### 桌面 QQ 群最终回复

入站处理完成、Agent 运行终态和平台发送回执分别核对。内部回报、确认提示和最终回复各有独立记录。运行因存储不足或桌面中断而失败或结果未知时，普通回复出口只发送固定提示，不转发中间正文或原始异常。取消不补发。提示发送成功仅表示通知已送达，不改变任务终态。

最终回复先持久登记，再发送一次。短暂写入争用只重试回执写入。工作区退出时停止登记新的最终回复，最多等待已有投递和回执写入 5 秒。重启发现已登记但缺少终态时按未知结算，不自动重发。

诊断按阶段核对。QQ 文字失败记录鉴权、请求、本地异常或中断分类及可用的 HTTP 状态和平台码。最终回复区分发送时结果未知、恢复时发现未结算占位、退出等待超时和未发送或遭拒。诊断不得包含消息正文、会话身份、凭据或原始错误。
