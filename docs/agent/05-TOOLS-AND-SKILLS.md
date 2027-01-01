# 工具与技能

[目录](00-INDEX.md) · [English](en/05-TOOLS-AND-SKILLS.md)

模型需要知道哪些工具可用、参数怎么填，以及操作何时真正生效。技能提供操作说明，宿主和共享注册表决定执行权限。

## 从模型声明到执行回执

```mermaid
flowchart TD
  A["已授权定义"] --> B["目录与工具声明"] --> C["模型调用"] --> D["参数校验"] --> E["执行时授权"] --> F["执行与回执"]
  E["执行时授权"] --> G["待确认"] --> H["确认后复核"] --> F["执行与回执"]
```

图中只画通过校验的路径。排查时对照原始参数、归一化记录与执行参数。例如 `session_id` 从数字字符串转换为整数时，目标解析与摘要必须使用一致的规范值。无法解析、越权或目标变化时停止执行。

[调用计划](../../packages/agent/src/harness/execution/tool-plan.ts)负责同轮的串并行分组。[持久投影](../../packages/agent/src/harness/execution/tool-projection.ts)决定哪些参数与结果可以保存。模型输入、用户看到的摘要及业务回执可能不同，核对副作用时以业务记录为准。

## 从注册到执行

1. 在 [tools/](../../packages/agent/src/tools) 的领域组定义工具、参数、执行端口和副作用分类。宿主提供当前平台可以执行的端口，场景再依据可信身份、配置和授权限制可见范围。
2. [capabilities/](../../packages/agent/src/capabilities) 从本轮可用定义生成工具声明和可检索目录。`search_tools` 可以按名称或关键字发现工具。精确名称被拒绝时，先核对该 Run 的目录和权限，再看模型绑定及宿主端口。
3. 工具简介用于发现。需要完整参数时按返回的 Schema 调用。执行器会重新校验能力、参数、取消状态和执行权。需要确认的操作必须绑定具体目标和可信确认。预授权工具仍需通过实时授权。
4. 返回结果时保留调用关联。写入结果未知时查询回执和目标状态，避免重复写入。原始异常和凭据不得进入可见错误。

## 按用途发现工具

Desktop、Web 和 IM 使用同一套[中英文检索规则](../../packages/agent/src/tools/README.md#中英文检索设计)。例如 `{"query":"列出通讯录"}` 和 `{"query":"list contacts"}` 可检索联系人。查询含明确对象时，只有动作相同不足以命中。结果按相关性排序，允许空结果，不使用向量服务。

`{"query":"列出仓库分支","mcp_server":"github"}` 只在已授权的该服务内检索，不用其他目录补足数量。普通用途查询无匹配时，`results` 仍为空；若存在可读的相关技能，额外返回 `related_skills`（仅 id、name、description）和 `next_action`，再按需调用 `use_skill`。精确查询用 `names`。外部智能体通过 `gugu_search_tools` 使用自己的授权目录和可选 `module`，不能借此遍历宿主服务或技能。

当用途查询返回 `status: "no_match"` 时，当前授权范围没有匹配项。按 `next_action` 停止同义改写和扩大上限重试。若有新线索、服务或授权变化，可以重新检索。空结果不代表全局不存在该能力。此提示不改变技能建议、按名查询和执行权限。

已授权业务回执按[自适应列表规则](../../packages/agent/src/tools/README.md#自适应列表)自动选择紧凑表格或逐字段文本。部分成功时按原序号关联状态和错误详情，保留重复项与未知项。模型展示不会修改持久化回执、授权或重试策略。

## 自动批准与删除

桌面和 Web Host 在共享确认门内判断可恢复的删除。自动模式允许移入回收站、恢复文件或目录、软删日历事件和删除可撤销的用户技能。联系人、画布及其便签和关系、知识条目、永久删除仍需确认。切换模式不会批准已弹出的请求，也不会扩大工具可用范围。详见[删除操作的确认门](../../packages/agent/src/tools#删除操作的确认门)。

## 同轮调用如何排队

[注册表](../../packages/agent/src/tools/registry.ts)逐项判断调用能否并行。并发上限默认 5，配置值必须是 1 到 128 之间的整数。这个上限约束同一计划中的并发执行数。

| 输入 | 调度决定 |
| --- | --- |
| 未知或停用工具、解析失败、参数不是对象 | 放入串行集合，派发时再返回具体错误 |
| 声明为破坏性、需要交互、或调用 `ask_user`、`agent_wait`、`manage_mcp_servers` | 放入串行集合 |
| 其余调用 | 可并行，仍需逐项核验权限和参数 |

例如同一轮包含 6 个符合并行条件的查询和 1 个 `ask_user`。默认配置下最多同时执行 5 个查询，第六个等待空位，提问留在串行集合。只有串行项时整轮采用串行计划。若后一个调用依赖前一次读取结果，应先取得该结果再发起下一轮。

## 提问后模型看到什么

`ask_user` 等待用户提交后，桌面端、WebHost 和 IM 通过共享模型投影读取答案。单选与多选统一使用 `[option_ids]` 和 `[text]`，补充说明单独放在 `[custom_answer]`。自由回答只需正文。多题一次回传，示例如下。

```text
[tool_result]ask_user · success
[answers]
  [1]
    [question_id]color
    [option_ids]blue
    [text]蓝色
  [2]
    [question_id]note
    [text]请附说明
```

模型无需处理内部交互 ID 或重复状态。原始回执仍用于恢复交互。详见[工具规范](../../packages/agent/src/tools/README.md#ask_user-答案投影)。

## 技能来源与目录

[技能规范](../../packages/core/resources/skills/README.md)约定内置技能随 Core 发布。文件技能以 `SKILL.md` 为入口，通过 frontmatter 声明 `name`、`description` 等信息。`use_skill` 按需读取已授权正文；`related_tools` 提供提示，不能授权工具。

| 来源 | 用户数据根目录下的位置 | Web Shell 只读视图 |
| --- | --- | --- |
| 自建 | `.agent/skills/user/<slug>/` | `/skills/user/<slug>/` |
| ClawHub | `.agent/skills/clawhub/<slug>/` | `/skills/clawhub/<slug>/` |

桌面使用当前账号的实际目录。加载前后核对来源、启用状态和 owner；群聊不能借用主人的私有文件技能。创建、更新和删除走共享文件技能服务，保留文件事务及撤销记录。

## 媒体工具

读取已有媒体用 `view_media`，语音转写依赖宿主的转写配置。生成图片用 `generate_image`，需要配置可用的生图模型。排查工具缺失时，先检查当前账号启用的模型、宿主注入的能力和会话权限。参考图仍需校验附件或文件访问权。

### 远程 Markdown 图片

桌面和 WebHost 共用 `http_get`。成功读取 Markdown MIME 或以纯文本、二进制通用类型返回的 Markdown 文件时，工具按每份原文 URL 展开可见窗口内的行内图片和引用式图片。普通链接、代码示例、原文件和历史消息保持原样。工具不下载图片，不转发请求头。模型应保留完整 HTTPS 直链。

聊天仅加载符合地址规则的 HTTPS 图片，不发送页面来源。相对地址、IP 字面量、本地域名、带用户信息或常见凭据参数的地址只显示说明。地址检查不做 DNS 探测，也不替代宿主出站校验。已允许的图片加载失败时可手动重试。旧消息缺少来源时，请重新读取原文。文件预览仍使用独立的本地资源解析规则。

### 批量发送文件

用户明确要求交付多份文件时，用一次 `send_item`，例如 `{"items":[{"attach_id":"att_1"},{"path":"/personal/report.pdf"},{"url":"https://example.com/chart.png"}]}`。每批 1–10 项，按顺序处理。仅使用当前 Schema 开放的来源，每项三选一，顶层不混用旧参数。普通聊天传文件或文件夹路径，IM 可按权限混发，定时任务仅在提供附件端口时准备文件。一次调用可能对应多条平台消息。桌面端本机文件沿用单发权限，需确认时整批发送前确认一次。桌面 IM 不接受草稿附件。

Desktop 和 Web 的 IM 按调用投递。同批次仅对成功或结果未知的项去重，失败项逐项报告原因。同一次调用的并发重放和重启恢复不重复投递。独立调用会重新授权并发送，即便在同一 Run 内发送相同的文件、附件或 URL。`count` 只统计该调用获平台接受的项，恢复时沿用原结果。汇总时分开统计调用次数、条目数和平台接受数，用明细核对 `count`，避免重复累加。空文件、超限和不可访问的文件不占位。超时或回执丢失时保留 `unknown`，不要自动重发。

附件按会话保存，来源运行结束后，仍获授权的后续运行可复用。`latest` 只查询当前会话，已授权主人按精确 ID 的跨会话保存能力不授予外部智能体。批量保存允许部分成功，查看 `saved_count`、`failed_count` 与 `failed[].index`（从 1 开始）。`attachment_unavailable` 不透露附件是否存在，`source_unavailable` 表示当前运行授权不可用。参见[附件回执规范](../../packages/agent/src/tools/README.md#附件工具回执)。

桌面 `save_attachment` 支持逐级创建目标子目录。个人文件回执中的 `path` 是相对路径，发送优先用 `send_path`。桌面和 Web 的 IM、桌面卡片接受 `下载/`、`download/` 简称，两个目录下有同名不同文件时须传完整路径。已授权的本机绝对路径与逻辑路径指向同一文件时，同批仅发一次。批量中格式错误的路径字符串逐项失败，未授权的来源字段或错误的批次结构仍会拒绝整批。按 `results[].index` 对照原列表，重复项指向首个成功或结果未知的位置，明确失败不占位。部分成功时检查每项，已准备、已接受和结果未知的项均不要重发。详见[工具规范](../../packages/agent/src/tools/README.md)。

## 跨会话工具

> [智能体协作工具](../../packages/agent/src/tools/sessions/README.md)由内置会话和桌面 MCP 按授权共享。桌面端默认关闭[咕咕 MCP](../../packages/external-agents/README.md#为客户端启用咕咕-mcp)。在当前账号下分别为 Codex、Antigravity、DSH 和 WorkBuddy 启用后，对应客户端的所有新旧会话从下一轮起可用。只有 `gugu_search_tools` 和 `gugu_call_tool` 两个入口，发现和调用时使用 `agent_list` 等业务原名。

对外结果和内置 Agent 共用 `[tool_result]` 文本格式，工具发现另附结构化 Schema。对外查询遵循[字段白名单](../../packages/external-agents/README.md#对外工具的参数和结果)，例如笔记仅按标题匹配。CLI 命令保留 JSON 输出。

列表按表头对齐，裸 `~` 表示缺字段，复杂项可与表格分段混排。工具发现成功时读取原生 JSON。多项候选按 `names` 继续精确查询，唯一命中或按名查询直接读取完整定义中的 `parameters`，不从描述猜测参数类型，按 `issues` 和 `next_action` 纠正参数。详见[自适应列表规范](../../packages/agent/src/tools/README.md#自适应列表)。

内置笔记搜索默认提供摘要。传入 `include_content=true` 后，每条命中提供 `node_id`、`version` 和与 `note_get` 使用相同行号格式的 `content`。标题和空行都计入物理行。调用 `note_update` 时可直接用该版本和原文定位，`expected` 与 `find` 去掉每行首个行号前缀。

[五类详情](../../packages/external-agents/README.md#按会话权限读取详情)沿用发起会话本轮的权限模式。自动批准时直接读取，请求确认时逐次显示权限卡。项目、普通笔记、画布和定时任务按编号读取。图片只接受当前会话工作区相对路径，使用原生图片块，不向正文写入编码数据。
[协作目录](../../packages/agent/src/tools/agents/directory.ts)按宿主端口、可信身份与授权生成 Schema。先用 `agent_list` 找到可用的 `target`，再调用具体动作。内置入口区分持久会话和子任务，外部 MCP 只提供持久目标。已知持久目标可传 `{"target":"session:42","message":"核对待办"}` 调用 `agent_send`。

内部派单与关联回报通过校验后直接提交。读取其他会话历史、登记外部后台续跑或修改设置按对应权限执行。MCP 不可修改审批模式。查看[参数与错误码](../../packages/agent/src/tools/sessions/README.md)和[协作时序](15-AGENT-COLLABORATION.md)。

## 验证

分别验证 Web、桌面、已验证主人的 IM 私聊与群聊，以及普通成员。新增能力时同时检查发现、完整 Schema、实际调用和撤权。涉及付费或外部写入的测试使用受控替身。检查 [LoopScope](11-LOOPSCOPE.md) 中的工具目录与实际请求即可验证发现链路。

## 源码入口

从注册表的 plan 与 dispatch 跟到单次调用。

[`tools/registry.ts`](../../packages/agent/src/tools/registry.ts) → [`harness/execution/tool-plan.ts`](../../packages/agent/src/harness/execution/tool-plan.ts) → [`harness/execution/tool-execution.ts`](../../packages/agent/src/harness/execution/tool-execution.ts)

### 业务对象展示

咕咕和外部智能体 在应用内统一使用 `gugu-ui` 围栏中的括号式 DSL。JSON 和旧围栏均不能生成智能视图。组件树仅在客户端内部使用。专用数据行必须放在对应组件下，例如 `@point`、`@series` 属于 `@chart`，`@option` 属于 `@switch`，`@step` 属于 `@wizard`，带 `values` 的 `@row` 属于 `@table`。面板用 `@header` 和 `@footer`。

文字用 `@title("交付进度")`、`@text("正文")`、`@hint("今日更新")`，替代原来的文字 `variant` 写法。引用用 `@quote("保留暖光", source: "策展人", color: teal)`，署名可省略。文字字符串内可用 `**粗体**`、`*斜体*`、`~~删除线~~`、反引号代码、`[说明](https://example.org)` 和 `==重点==`。独立高亮用 `@highlight("已确认", color: teal)`。仅显式书写且不含账号密码的 HTTP(S) 链接可点击。HTML 和 Markdown 图片按原文显示。

行内格式也适用于列表和时间线的标题与说明、表头、单元格及引文署名。按钮、徽标、指标名、清单和已有操作的条目只保留链接文字。数值、标识符与绑定不解析富文本。在说明末尾写「。来源：[报道](https://example.test/news)、[数据](https://example.test/data)」可显示来源胶囊。普通链接保持文字样式，悬停或聚焦可预览并复制网址。展示文字直接换行并保留全文，不按字数警告或折叠。链接地址上限为 4096 个字符，整块围栏仍受容量限制。

列表默认使用标准间距。`@list("摘要", density: compact)` 收紧行距，`density: detail` 加大行距。无效密度回到默认值并提示。不要给每条 `@item` 单独配置密度。可在参考页「文字测试台」对照三档行距与行内格式。

**普通列表**　在围栏顶层、`@section` 或 `@stack` 直接连续写 `@item`，每段自动形成一个列表。其他组件会结束当前列表。说明文字用 `detail`，不需要填充数值。网格单元中直接放列表时用 `@list("标题")`。筛选和计数用显式 `@list(id: rows)`，筛选项提供数值 `value`。`checked` 属于 `@checklist`，`when`、`status` 属于 `@timeline`，`scores` 属于 `@ranking`。

```gugu-ui
@section("检查结果") {
  @item("排版", detail: "宽窗和窄窗均已检查")
  @item("交互", detail: "待验证")
}
```

**容器参数**　`@panel`、`@section`、`@collapse`、`@table`、`@list`、`@chart` 共用可选的首参数标题或 `label`，不要重复传入。用 `detail` 补充说明，`icon` 选择内置图标。表格用 `@table("抽检", columns: ["项目","数量"])`。按主题写分区，直接连续放入独立详情卡即可自动排版。也可用 `@grid(2)` 表达分栏意图。容器达到 720px 后按实际空间选择对齐、短列补位或跨列，窄窗恢复单列。悬停或展开警告可定位被忽略的字段和数据行。

**时间线与控件组合**　`@timeline("里程碑")` 默认 `orientation: auto`。容器宽度达到 720px，且有 2–5 个短节点时等距横排，间距不表示时长。日期、标题各不超过 16 个字符，说明不超过 28 个字符。`orientation: horizontal` 可放宽文字长度限制，窄窗或节点数超出范围仍纵排。`orientation: vertical` 始终纵排。

双列内的普通卡片栈可以拆分补位。同类详情卡后紧跟紧凑列表时优先相邻，双列可错开补位，窄窗恢复原顺序，连续文件与文件夹可以整行展示。带条件、外观或阅读顺序要求的内容应保留在各自分区或面板内。环形进度和图表按实际高度补位，短时间线、视图切换和换算组可跨列。相邻的两个数字输入和绑定它们的 `@metric`（`bind: ratio(done,total)`）自动组合。滑块、绑定阈值、筛选列表和列表计数按此顺序连续写，宽窗下两项指标并排。缩放、切换与筛选只改变布局，保留输入。参考页的「项目看板」可验证自动排版，「交互控件」和「完整工作台」分别演示横排和纵排。

**按需增强**　基础与增强写法共用 [智能视图提示词](../../packages/core/resources/prompts/smart_view.md)。先给摘要，常用信息直接展示，低频明细放在默认关闭的 `@collapse("交付明细")` 中。折叠只改变展示，不能用来隐藏敏感数据。普通回答无需围栏。IM 私聊和群聊不注入这份提示词。

- 样式只接受令牌名。背景 `surface: none/soft/card/accent`，描边 `border: none/subtle/strong`，圆角 `radius: none/xs/sm/md/lg/full`。`padding`、`gap` 使用 `none/xs/sm/md/lg`，`align: start/center/end`，`size: xs/sm/md/lg/xl/2xl`，`weight: normal/medium/bold`。`@grid(2)` 的直接子项可用 `span: 2` 占整行。业务引用的展示字段不参与对象读取。
- `hero` 默认使用卡片底色、细描边和中等圆角。首项 `image` 或 `svg` 作居中裁切的横幅，宽屏建议 4:1。连续的直接子项 `badge` 自动横排换行。无框展示用 `surface: none, border: none`。分区默认用间距，显式分隔用 `divider`。`row` 横排并自动换行，`divider` 分隔。`badge`、`avatar` 使用 `label`，头像取首字符。`@icon("clock")` 与 `@callout(icon: clock)` 使用内置图标，提示内容放在 callout 块内。常用名称有 clock、calendar-blank、map-pin、trend-up、info、check、warning 和 user。
- `@image(src: "/personal/封面.png", alt: "海岸")` 只读授权文件库缩略图，支持 PNG、JPEG、GIF、WebP、AVIF、SVG。图片与业务引用共用 30 项上限。不可用时显示替代文本。禁止外链、HTML、脚本及自定义 CSS。
- 趋势概览用 `@chart("累计交付", kind: line, compact: true)`，子项写 `@point("周一", 2)`。折线和柱状图都支持紧凑模式，展示首尾标签和每个系列最后一个可见的非空值。保留悬停读数与配色，需要完整坐标轴和数据明细时省略 `compact`。多系列仍用 `labels` 与 `@series`，筛选仅用于单系列 `@point`。饼图不支持紧凑模式。
- 在 UI 开发服务打开[智能视图参考页](../../apps/ui/references/smart-compare.html)，所有场景在同一页居中连续排列，顶部目录只做页内定位。每个样板可查看并复制完整 DSL。窄窗切换作用于整页，保留已输入的值和筛选状态。
- `@ring("进度", 3, max: 4)` 与 progress 共用范围检查。`@table(columns: ["步骤","数量"])` 下写 `@row(values: ["打样",2])`，最多 8 列、24 行，每行须与列数相同，只能填文本或数字。表内 row 是数据行，表外 row 是布局容器。

**图标与排版**　`@callout(icon: check, color: success)` 分别指定图标和颜色。`success`、`error` 用作图标时分别映射为 `check`、`warning`。未知装饰图标仅省略图标，保留正文和操作，并按行提示可用名称。独立 `@icon` 缺少有效图标时仍报错。`@row` 横排短标签和按钮。汇总与样本分开统计，阶段进度和对应项目放在同一 `@stack`。建议与事实分开，缺少计划和截止日时不凭完成率断言延期。

**即时插画**　需要原创示意图或封面时用 `@svg(alt: "图意")`，在花括号中放一个完整的静态 SVG，带正宽高的 `viewBox`。XML 内部不占 DSL 层级，不再套围栏。可放在 hero 首项或 collapse 内。单独出图仍可用 svg 围栏。

```gugu-ui
@hero {
  @svg("日落") {
    <svg viewBox="0 0 800 200">
      <rect width="800" height="200" fill="token:sky"/>
      <circle cx="480" cy="112" r="56" fill="#ffe5aa"/>
      <path d="M0 60L360 180L800 80V200H0Z" fill="token:indigo"/>
    </svg>
  }
  @title("沿海采风", size: lg, weight: bold)
}
```

图片只随消息保存，不写文件、不占业务对象引用。使用共享静态 SVG 白名单，仅允许图内 `url(#id)` 引用，不允许脚本、事件、动画、样式表、外部资源和 foreignObject。`fill`、`stroke`、`color`、`stop-color` 支持 `token:` 加项目色或语义色，另有 primary、secondary、card、soft。预览及导出使用解析后的颜色。错误只替换该插画。参见[共享提示词](../../packages/core/resources/prompts/smart_view.md)。

**诊断与修正**　行号从每个围栏内的第一行开始，空行和注释也计行。客户端在围栏闭合后显示诊断。错误只替换受影响的组件，非法颜色产生警告并保留默认配色。不要把诊断当成工具回执，模型不会自动收到界面提示。

- 只写组件支持的字段。slider 要求 min 小于 max，初值在范围内，步长为正且不大于跨度。progress 的 max 默认为 100，value 介于 0 和 max 之间。
- 筛选列表的每个 item 都需要数值 value。缺失时检查提示对应的数据行。缺少筛选源时检查控件 id。引用允许前向声明，不能跨围栏。
- 多系列图在 chart 行声明 labels，每行 series 的 values 与其等长。饼图用 point，负数无效。数据项错误定位到对应行。

分区写 `@section("标题")`。位置参数在前，命名参数用逗号分隔。文本用双引号。画布和便签用 `@canvases([1,2])`、`@stickies([3,4])`。在顶层声明 `@state(more: false)`，用 `@button("更多", toggle: more)` 切换 `@stack(when: "more:true")` 块。列表说明用 `detail`，`value` 仅接受数值。

`@metric("数量", bind: count(rows))` 可前向引用同视图的 `@list(id: rows, filter: lte(x))`，其中 x 是滑块 id，每个 item 提供数值 value。统计的是当前通过筛选的行数。checklist 的 count 和 sum 统计已勾选项。比例 `bind: ratio(x,y)` 支持滑块与数字输入，分母为零时显示破折号。缺失引用会提示修正，不按邻近关系推断。

先写摘要，随后用 `gugu-ui` 围栏。每个组件另起一行，圆括号内的参数、数组和绑定可跨行，允许尾逗号和右圆括号单独成行。双引号字符串本身不可跨行。流式按完整调用显示，错误定位到调用起始行。终稿仅为单字符串展示文字补缺失的右括号，恢复为纯文本，动作、条件和引用不补全。列表或时间线的无效外链禁用并提示。花括号包裹子项，右花括号独占一行，缩进只影响阅读。多根纵排，主对象用 `@project(11)`，同类列表用 `@projects([11,12])`，可加 `density: detail`。步骤、长文和宽表保持单列。将独立分区直接放入双列网格，避免手动分组为左右两栏。`switch` 使用 2–6 个短标题选项。文件用 `@file("/personal/评审/清单.pdf")`，文件夹列表用 `@folders(["/personal/评审"])`。跳转用 `@button("查看", open: "project:11")`，扫码用 `bind-im: qq`。禁止拼接应用协议链接。`open_item` 的 `kind` 和 `referenceId` 供宿主打开文件，不能替代智能视图的逻辑路径。实际发送仍调用 `send_item`，避免重复展示。IM 使用渠道支持的正文和附件。

`color` 可选项目色 `amber / sage / teal / sky / indigo / lavender / rose` 或主题语义色 `accent / info / success / warning / danger`。文本、指标、进度条、滑块及单系列折线图或柱图直接设置。多系列图逐个写 `@series("计划", [2,3], color: indigo)`，饼图逐个写 `@point("已完成", 6, color: teal)`。同类跨图可显式复用同色。省略或未知颜色按默认规则处理，筛选不改变扇区与图例的对应关系。详见[组件和示例](../../packages/core/resources/prompts/smart_view.md)。

可在顶层先定义常量 `#let tone = teal` 或模板 `#let stat(name, n) = {`，下一行写 `@metric(name, n)`，再单独一行写 `}`。用 `#stat("完成", 3)` 传入标量。仅在当前围栏内按值展开，不能调用其他模板或执行代码，展开后照常计入组件与引用预算。旧缩进式语法不再解析。

`agent_send.items` 可向协作目标传递文件和图片，支持本会话附件 ID 与授权路径。详见[附件规范](15-AGENT-COLLABORATION.md#智能体间传递附件)。
