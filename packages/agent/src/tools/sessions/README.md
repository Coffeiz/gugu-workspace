# Session 工具

从会话列表定位目标，用历史搜索找线索，读取原文后再决定是否投递。配置变更和消息投递各自遵循对应的审批规则。工具使用当前账号下的本地 `session_id`，调用方不能指定账号、驱动连接、原生线程 ID 或凭据。

## 当前可用

| 工具 | 输入与结果 | 边界 |
| --- | --- | --- |
| `session_list` | 用 `platform`（默认 `all`）、标题 `query`、来源或状态筛选会话，查看 `execution_phase` | 默认 20 条，最多 50 条 |
| `session_search` | `query`、`keyword`、`queries` 三选一，多个词支持 `OR` 或 `AND` | 默认 6 条，最多 20 条。命中当前指令不代表找到了目标 |
| `session_read` | 指定 `session_id`，用 `before_seq` 翻页或用 `around_message_id` 定位 | 默认 20 条，最多 50 条。历史内容不授予操作权限 |
| `session_send` | 指定目标和 `message`，去除首尾空白后长度为 1–4000 | 向本人其他普通会话、桌面已核验的 IM 私聊或已绑定的外部会话投递。拒绝自发自收、群聊和内部子会话 |

内置会话中，同一来源、目标和正文在十分钟内重复投递会复用回执。投递成功只表明消息已被接收，目标 Run 的执行结果需另行读取。结果未知时先核对目标历史和收据，避免重复发送。

实现从 [搜索与 IM 绑定](index.ts)、[会话目录与投递](directory.ts) 开始看。工具发现与调用见 [元工具](../meta/tools.ts)。IM 专用的 `bind_web_session` 不参与模型配置。

桌面端可以用 `session_list` 查找已绑定的 Codex、Antigravity、DeepSeek Harness 和 WorkBuddy 会话，用 `session_read` 的 `query` 检索该会话。`session_search` 只搜索内置历史。外部投递按调用标识去重，重放不会启动第二轮。MCP 只提供 `gugu_search_tools` 与 `gugu_call_tool`，发现和调用均使用原始业务工具名。

收到跨会话消息时，可直接使用 `[agent_message]` 中的 `[session_id]` 定位来源，标题取发送时的快照。消息本身不授予权限，不自动回执。没有来源编号时，用 `session_list` 查询本地会话编号。通过 MCP 调用时，为 `session_read` 和 `session_send` 显式指定 `session_id`。MCP 不开放 `session_search`，也不允许访问 IM 会话。上表中向已核验 IM 私聊投递的能力仅适用于内置调用。

DeepSeek Harness 使用平台 ID `dsh`。`session_read` 与桌面端共用 DSH 原生历史，展示用户和助手文本及工具卡。`session_set` 查询返回 `change_workspace: false`，自身和其他会话均不能修改 DSH 绑定目录。可通过模型选项查询当前模型可用的推理档位。

## session_set

> [PRD-AGENT-11 §3.9](../../../../../docs/prds/PRD-AGENT-11-Agent解耦与桌面智能体接入.md) 的配置工具。下列示例均为合成数据。仅新增这一个公开工具，仍通过 `search_tools` 和 `call_tool` 使用。

### 输入

| 字段 | 类型 | 规则 |
| --- | --- | --- |
| `action` | `get` 或 `set` | 必填。先校验操作，再分别按读、写调度和授权 |
| `session_id` | 正整数 | 省略时使用可信上下文绑定的当前会话。无绑定时必填，禁止猜测最近会话 |
| `workspace_id` | 正整数或字符串 | 仅用于 set。使用 `list_workspaces` 的工作区 ID 或 `personal`，与模型及档位分开修改。禁止传路径。 |
| `include_models` | 布尔值 | 仅用于 get，默认 false。开启后列出目标平台授权范围内的可选模型和各自档位 |
| `model_id` | 非空字符串 | 仅用于 set，使用目标目录返回的准确 ID。不得用显示名或其他平台 ID 替代 |
| `reasoning_effort` | 非空字符串 | 仅用于 set，使用目标模型支持的档位，`default` 清除覆盖并恢复继承 |

set 至少提供一个修改字段。拒绝未知字段、混用读写参数和空值。只改档位时保留当前模型。只换模型时读取目标模型在该会话的已存偏好，没有偏好则继承默认值。两者同时修改时先校验目标组合，不把旧模型的档位带到新模型。能力变化导致偏好失效时要求重新选择，不静默降档。

### 在原会话切换工作区

先查 `list_workspaces`，跨会话时再用 `session_list` 核对目标。`get` 返回 `workspace_id` 和 `capabilities.change_workspace`。桌面端使用完整的 `desktop:<UUID>`，WebHost 使用工作区数字 ID。切回个人文件时传 `personal`。

- 自身切回个人文件用 `{"action":"set","workspace_id":"personal"}`。MCP 省略编号同样指向发起调用的外部会话。
- WebHost 将另一空闲会话切到工作区 7 用 `{"action":"set","session_id":525,"workspace_id":7}`。桌面端按相同格式传入已授权目录 ID。

桌面端 DSH 草稿可以修改工作区，绑定原生会话后只允许在原目录恢复。WorkBuddy 可使用同一原生会话切换目录。调用前检查 `capabilities.change_workspace`。

变更须确认。自身本轮继续使用原目录，正常进入终态后才提交新绑定，每轮最多安排一次。其他会话必须空闲。回执中的 `previous` 与 `current` 描述原绑定和目标绑定，`effective_from=next_run` 表示从下一轮使用。切换不新建会话、不搬动文件、不发送消息，也不扩大文件访问权限。外部会话切换后恢复请求确认。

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

2. 确认目标支持该组合后，调用同一工具。跨会话修改需要用户确认。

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
- 外部调用默认关闭，当前咕咕账号按客户端授权。消息投递遵守发起会话审批模式，配置变更仍须确认。禁止通过本工具修改自动批准、Shell 权限、沙盒、工作区访问授权或 MCP 授权。详见[外部智能体包](../../../../external-agents/README.md)。

WorkBuddy 使用平台 ID `workbuddy`。仅可访问当前账号下已经绑定的会话，使用 ACP 加载原会话。可通过 `session_list`、`session_read` 和 `session_send` 协作。`session_set` 不支持更换其工作区。微信登录由用户在桌面智能体页主动发起，工具不触发授权。
