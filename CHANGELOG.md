# Gugu · Changelog / 更新日志

[Gugu v1.x.x](CHANGELOG-v1.md) · [Gugu v0.x.x](CHANGELOG-v0.md)

Gugu 2.0 is in release candidate testing.

咕咕 2.0 已进入候选版本测试。

## [Unreleased]

## [2.0.0-rc.1] - 2027-01-02

### What's New

#### New Features

- [Desktop] **External agent workspace.** Manage Codex, Antigravity, WorkBuddy, DeepSeek Harness and MiniMax Code alongside Gugu. Browse their sessions, assign work and follow progress from one window.
- [Desktop] **External chats.** Browse native history, copy or quote messages, and use @ references and slash commands where supported. References stay with drafts and sent messages.
- [Desktop] **Gugu MCP for external agents.** Connect each agent from its settings. Authorized agents can exchange session messages and work with projects, calendar events, notes, canvases and standalone reminders. Deletions still require confirmation.
- [Desktop] **Delegate from messaging apps.** Message Gugu in IM, let it work with other agents, and get the result back in the originating conversation. External agents use their own memory capabilities.
- Delegate to reusable subagent sessions, send files and messages across authorized sessions, and answer questions from the originating chat.
- [Desktop] Review selected Shell commands in a terminal before running them, and choose an approval mode for each agent.
- [Desktop] Use the command line to list agent sessions, send tasks and inspect delivery receipts.

#### Improvements

- Start and finish long conversations faster, with bounded concurrency across sessions and fewer duplicate reads on Desktop and Web Host.
- Keep your reading position when switching sessions or returning to Agents. Streaming replies and tool drawers stay steadier while you type or scroll.
- Smart views support rich text, charts and timelines. Explicit two-column layouts fill available space and stack on narrow screens, with errors shown beside the affected content.
- Open and copy source links from individual previews. Web fetch accepts up to ten URLs per call.
- Answer single-choice, multiple-choice and multi-question cards in chat. Delivery receipts show when an answer is still unconfirmed.
- [Desktop] Browse external agent connection and tool details with clearer MCP diagnostics, approval status and quota information.
- Find files by workspace name, keep your place as results arrive, and jump to matching source lines in previews.
- [Desktop] Protect active tasks during runtime reloads, reclaim idle chat windows and make file dragging smoother.
- [Desktop] Use desktop authorization, model selection and connection controls for supported external agents. Available options follow each agent's capabilities.
- Child agents inherit the parent session’s Shell approval mode. Continue a child session across turns and let the parent resume when background work reports back.
- Review per-item receipts for files sent in a batch. Recovery skips items already delivered for the same call.
- Reuse conversation context across turns on supported Responses models, and improve prompt cache reuse for long chats.
- [Desktop] Reuse recent conversation snapshots when reopening external chats, and recover drafts and queued messages when switching sessions.

#### Fixes

- Preserve rich incoming mail layouts, follow the theme for plain text, and allow recipient and subject edits before sending template or HTML mail.
- Keep preview controls and floating Markdown table headers aligned. Unsupported files open in the system app or download on the web.
- [Desktop] Keep the file preview title bar and close button in place during loading, and align image and tool drawers during collapse.
- Avoid duplicate completion sounds and keep desktop reminders available when a messaging channel fails to load.
- Remove deleted personal memories from automatic recall and keep recalled private context scoped to the current request.
- Preserve valid project undo snapshots during startup cleanup and require confirmation before deleting notes.

### 更新内容

#### 新功能

- [Desktop] **外部智能体工作台。** 在同一个窗口管理咕咕、Codex、Antigravity、WorkBuddy、DeepSeek Harness 和 MiniMax Code，浏览会话、分配任务和跟踪进度。
- [Desktop] **外部会话。** 查看原生历史、复制或引用消息。在支持的会话中使用 @ 引用和斜杠命令，草稿及已发送消息保留引用。
- [Desktop] **外部智能体接入咕咕 MCP。** 可按智能体开启连接。授权后可跨会话通信，并操作项目、日程、笔记、画布和独立定时任务。删除仍需确认。
- [Desktop] **从即时通讯交办任务。** 在 IM 中联系咕咕，由咕咕协调其他智能体并把结果发回原会话。外部智能体使用各自的记忆能力。
- 向可续聊的子智能体交办任务，在授权会话间投递消息和文件，并从原会话回答提问。
- [Desktop] 从聊天选择 Shell 命令，在终端审阅后运行，并为智能体选择审批模式。
- [Desktop] 可从命令行查看智能体会话、发送任务和核对投递回执。

#### 改进

- 缩短长会话启动与收尾等待。桌面和 Web 统一并发调度，减少重复读取。
- 切换会话或返回智能体页面时保留阅读位置。输入和滚动时，流式回复与工具抽屉更稳定。
- 智能视图支持富文本、图表和时间线。显式双列按可用空间排布，窄屏恢复单列，错误显示在对应内容旁。
- 来源胶囊逐条预览，支持打开和复制链接。网页抓取每次最多支持十个地址。
- 在聊天中回答单选、多选和多题卡片，回执会标明尚未确认送达的答案。
- [Desktop] 查看更清晰的外部智能体连接阶段、MCP 调用详情、审批状态和模型额度。
- 按工作区名称查找文件，引用搜索增量加载时保留阅读位置，并可从预览跳到匹配的源码行。
- [Desktop] 重载运行时时保护在途任务，回收空闲聊天窗口，并改善文件拖拽手感。
- [Desktop] 为受支持的外部智能体提供桌面端授权、模型选择和连接管理，具体选项随智能体能力显示。
- 子智能体继承父会话的 Shell 审批模式，可跨轮续聊，后台任务回报后可唤醒父会话继续处理。
- 批量发送文件可逐项核对回执，同次调用恢复时跳过已送达的文件。
- 支持的 Responses 模型可跨轮续接上下文，长会话也能更好地复用提示词缓存。
- [Desktop] 重开外部会话时复用近期快照，切换会话时恢复草稿和排队消息。

#### 修复

- 保留来信的富文本排版，纯文本跟随主题，模板及 HTML 邮件可在发送前编辑收件人和主题。
- 修复预览控件和 Markdown 浮动表头错位。不支持预览的文件交给系统应用打开，Web 端直接下载。
- [Desktop] 加载文件预览时保持标题栏和关闭按钮位置，修复已查看图片与工具抽屉不对齐及收起跳动。
- 避免重复播放完成音，单个 IM 渠道加载失败时仍可创建桌面提醒。
- 删除的个人记忆会从自动召回中移除，自动召回的个人记忆仅用于当前请求。
- 启动清理时保留仍有效的项目撤销快照，删除笔记前须确认。

## [2.0.0-beta.3] - 2026-12-26

### What's New

#### New Features

- Ask Gugu to delete files, folders or projects after you review and confirm the selection.
- [Desktop] Undo or redo a project deletion from the board. Undo restores the project folder and calendar events together.
- Run long Shell commands in the background. Check progress, read logs or stop a task without leaving the chat.
- Browse your sent messages with ↑ and ↓. Press Alt + Enter or ⌘ + Enter to steer the current task, interrupting only the foreground Shell command.
- [Web Host] Connect Gmail or Outlook with account authorization.
- Ask Gugu to find and read mail. Listing or searching mail may mark results as read without asking. Gugu asks before archiving, moving mail to the trash or explicitly marking it read or unread.
- [Desktop] Manage update email subscriptions for your signed-in account in notification settings.
- Reference existing notes on the canvas and jump back to the original.
- Connect OpenCode as a model provider and use web search on supported models.
- [Desktop] Right-click a local file in chat to open its containing folder.

#### Improvements

- Use a single time limit for a Shell command. Foreground commands can run for up to 30 minutes and background tasks for up to 2 hours.
- Double-click a chat title to rename it. Switch between pinned messages and background tasks without losing your place.
- Watch the live waveform while recording a voice message.
- When older chat history is trimmed, pinned messages stay available and unused attachments are cleaned up.
- [Web Host] Use a passphrase or an encoded key to protect model credentials. Check the [upgrade notes](https://github.com/Coffeiz/gugu-workspace/blob/v2.0.0-beta.3/docs/ops/deploy_en.md) if your key starts or ends with whitespace.
- Keep chatting on text-only models. A notice explains when switching models may share earlier images.
- Global search, @ mentions and canvas search now group and sort results consistently.
- [Desktop] Before upgrading, finish pending IM replies and [back up your data](https://github.com/Coffeiz/gugu-workspace/blob/v2.0.0-beta.3/apps/desktop/README.md). Some accounts may need to reconnect.
- Gugu can read long notes and files in sections and use line numbers to pinpoint edits.
- [Desktop] Check macOS privacy permissions in settings. Connection errors now distinguish blocked local network access from an unreachable server.
- [Desktop] Copy all displayed logs at once when troubleshooting.
- Calendar cells and tables keep their original colors under hover and selection highlights.
- Gugu now groups tool results by field and leaves out internal details so it has less to read in long tasks.
- Desktop and Web Host now use the same connection rules for chat, transcription and image generation.

#### Fixes

- When several actions need approval, Gugu now asks in order and clears the pending state after a refusal.
- [Desktop] Fix stalled IM conversations after a message with an attachment but no text.
- [Desktop] Subagents can use the connected server’s models with the same authorization as the main chat.
- [Desktop] Find mail by Chinese subject lines and retry failed inbox loads.
- [Desktop] Fix mailbox connections on networks that use a DNS proxy.
- Improve the Gugu floating button icon contrast in dark mode.
- Prevent duplicate notifications after reconnecting.
- [Web Host] Fix an upgrade error after restoring a PostgreSQL backup with `pg_restore`.
- Keep selected table cells visible across dark and light rows in Markdown notes.
- Fix occasional freezes when placing files on the canvas and stale search results in large chat histories.
- Gugu skips built-in skills when none of their tools are available in the current environment.
- Follow links to projects, calendar events and canvases from notes, including read-only previews.
- [Desktop] Files dropped onto the canvas now respect your preview window preference. The preview no longer flashes white in dark mode.
- [Desktop] If an old sign-in session cannot be decrypted, Gugu backs it up and returns to the sign-in screen.

### 更新内容

#### 新功能

- 可以让咕咕删除文件、文件夹和项目，核对清单并确认后再执行。
- [Desktop] 在项目看板用快捷键撤销或重做删除。撤销时一并恢复项目目录和关联日程。
- 耗时的 Shell 命令可以放到后台运行。在聊天中就能查看进度、翻阅日志或停止任务。
- 用 ↑ 和 ↓ 找回之前发过的消息。按 Alt + Enter 或 ⌘ + Enter 引导当前任务，只打断前台 Shell 命令。
- [Web Host] 支持通过账号授权连接 Gmail 和 Outlook。
- 可以让咕咕查找邮件、阅读正文。列出或搜索邮件时，咕咕会尝试将结果标为已读，不另行询问。主动要求归档、移到垃圾箱或切换已读状态时，咕咕会先请你确认。
- [Desktop] 登录后，可在通知设置中订阅或退订更新邮件。
- 在画布上引用已有笔记，点击即可回到原文。
- 模型提供商新增 OpenCode，支持的模型可使用联网搜索。
- [Desktop] 在聊天中右键点击本机文件，可打开所在文件夹。

#### 改进

- Shell 命令只需设置一个超时时间。前台最长运行 30 分钟，后台最长 2 小时。
- 双击会话标题即可改名。切换置顶消息和后台任务时保留阅读位置。
- 录制语音消息时，可以通过实时波形查看收音情况。
- 清理较早的聊天记录时，保留置顶消息，并回收不再引用的附件。
- [Web Host] 支持用口令或编码密钥保护模型凭据。原密钥首尾含空白时，请先查看[升级说明](https://github.com/Coffeiz/gugu-workspace/blob/v2.0.0-beta.3/docs/ops/deploy.md)。
- 切换到纯文本模型后可继续聊天。切换模型可能发送历史图片时会显示提示。
- 全局搜索、@ 引用和画布搜索采用一致的结果分组和排序。
- [Desktop] 升级前请处理待回复的 IM 消息并[备份数据](https://github.com/Coffeiz/gugu-workspace/blob/v2.0.0-beta.3/apps/desktop/README.md)，部分账号可能需要重新连接。
- 咕咕可以分段读取长笔记和文件，按行号定位需要修改的内容。
- [Desktop] 在设置中查看 macOS 隐私权限。连接失败时可区分本地网络权限受限和服务器无法访问。
- [Desktop] 排查问题时，可以一键复制当前显示的全部日志。
- 日历和表格在悬停或选中时保留原来的底色，更容易辨认日期和行列。
- 咕咕按字段读取工具结果，省去内部记录信息，减少长任务占用的对话空间。
- 桌面端和 Web Host 统一了对话、语音转写和生图的模型连接规则。

#### 修复

- 同一轮有多项操作需要确认时，咕咕会依次询问。拒绝后不再残留等待确认的提示。
- [Desktop] 修复聊天软件收到只有附件的消息后，后续消息可能无法处理的问题。
- [Desktop] 修复主会话可用的服务器模型在子智能体中可能无法调用的问题。
- [Desktop] 修复中文邮件标题搜不到的问题，收件箱加载失败后可以直接重试。
- [Desktop] 修复部分代理环境下无法连接邮箱的问题。
- 改善咕咕球在暗色模式下的图标辨识度。
- 修复重新连接后通知重复弹出的问题。
- [Web Host] 修复用 `pg_restore` 恢复 PostgreSQL 备份后，升级可能被误拒的问题。
- 修复 Markdown 表格深色行看不清选区的问题，跨行拖选时高亮保持连贯。
- 修复拖入文件时画布偶发卡住，以及会话记录较多时检索结果未及时更新的问题。
- 修复当前环境缺少所需工具时，咕咕仍可能选用对应内置技能的问题。
- 修复笔记里的项目、日程和画布链接在编辑或只读预览时无法跳转的问题。
- [Desktop] 拖到画布的文件会按偏好打开预览，深色模式下独立预览窗口顶部不再闪白。
- [Desktop] 旧登录会话无法解密时，咕咕会先备份，再返回登录页。

## [2.0.0-beta.2] - 2026-12-21

### What's New

#### New Features

- **A shared foundation for desktop and web.** Gugu 2.0 moves the application backend from Python to Node.js and TypeScript. Both apps use the same Vue interface and share project logic, Agent tools, and permission checks. Each host handles its own storage and system integrations.
- **[Desktop] Work locally or sync with your own Web Host.** The Electron app uses SQLite so you can manage projects, files, and notes without a server. To sync across devices, enter your Web Host address and sign in with the same account you use in the browser. Enable automatic sync for projects, contacts, calendar events, regular notes, canvases, and scheduled task notifications. A separate setting controls whether personal memory and conversations sync.
- **[Web Host] Self-host in one container.** The Docker image bundles the Fastify server, admin console, PostgreSQL 19, and Redis. Choose an AMD64 or ARM64 image, including tar packages for NAS imports. Keep /data and /config across container replacements and check the [deployment guide](docs/ops/deploy.md) before migrating an existing database.
- **A working folder for every project.** Open a project to see its files alongside stages, tasks, and deadlines. Browse across projects in the file library or work in the current folder without leaving the project. Open a terminal in the project directory when you need command-line tools.
- **An Agent that works in your workspace.** Ask Gugu to organize files, write documents, turn notes into tasks, or update your calendar. Open the resulting items from cards in GuguChat to inspect the changes and keep editing.
- **Read, select, and revise.** Select a passage in the Markdown preview and ask Gugu for a revision with the source reference attached. Link notes to projects, files, and events with @ mentions, or arrange related ideas and images on the canvas.
- **Image generation.** Connect MiniMax-H3-Image or Seedream through Volcengine Ark. Ask Gugu to create images from text or edit reference images from chat attachments or files in your workspace. Preview the results in chat or find them in your personal Downloads folder.
- **Hand work across conversations.** Gugu can find your other sessions, read selected messages, and send a request to an eligible conversation. The receiving chat identifies the Agent message and links back to its source. Repeated sends of the same text between the same sessions are deduplicated for ten minutes.
- **Choose your own models.** Set separate models for chat, speech recognition and image generation, from your own settings or from Web Host admin presets, including on a connected desktop. Adjust reasoning effort on supported chat models.

#### Improvements

- **File browsing and previews.** Switch between grid and list views, move through images in a folder or chat, and scroll wide tables horizontally without shifting the rest of a document. On macOS and Windows, drag multiple selected files directly into other apps.
- **Messaging and extensions.** Connect QQ, WeChat, Feishu, or Telegram. Verified owners share the main workspace tool policy across private and group chats. Extend the Agent with skills and MCP tools, or schedule recurring tasks.
- **[Desktop] Importing from 1.7.13.** Archives exported with or without files retain messages and drafts. The importer skips unsupported attachments, legacy file library records, and skill records. Keep the original archive and files until you verify the import.
- [Web Host] Registration emails now highlight the verification code and use the updated Gugu logo.
- Onboarding now shows smoother project, calendar and chat demos with layouts tailored to each platform.
- [Web Host] Admin model credentials are encrypted at rest. Self-hosted users no longer have six-hour or weekly model quotas.

#### Fixes

- [Desktop] Appearance preferences are saved locally when cloud sync is unavailable on your plan.
- Retry the latest failed chat message without losing your draft.

### 更新内容

#### 新功能

- **桌面端与 Web 端共用一套架构。** 2.0 将应用后端从 Python 迁移到 Node.js 和 TypeScript。两端共用 Vue 界面、项目管理逻辑、Agent 工具和权限校验，由各端分别负责数据存储和系统集成。
- **[Desktop] 本地工作与跨端同步。** Electron 桌面端使用 SQLite 在本机保存工作空间记录，无需搭建服务器就能管理项目、文件和笔记。如需连接自建 WebHost，选择「自定义服务器」，填入服务器地址，用与网页端相同的账号登录。开启自动同步后，项目、联系人、日历活动、普通笔记、画布和定时任务通知会在两端同步。个人记忆与对话可单独开启同步。
- **[Web Host] 单容器自部署。** Docker 镜像集成 Fastify 服务、管理后台、PostgreSQL 19 和 Redis，提供 AMD64 和 ARM64 版本，支持在 NAS 上导入 tar 包。重建容器时请保留 /data 和 /config，迁移已有数据库前请先阅读[部署手册](docs/ops/deploy.md)。
- **每个项目都有自己的工作目录。** 打开项目就能同时查看工作文件、制作阶段、待办和截止日期。可以在文件库跨项目整理素材，也可以留在项目编辑卡里操作当前目录。需要命令行时，终端可以直接在项目目录启动。
- **让 Agent 直接参与工作。** 咕咕可以整理文件、编写文档、把笔记拆成待办，或更新日程。从 GuguChat 的对象卡片打开对应内容，就能检查结果并接着编辑。
- **从阅读到修改。** 在 Markdown 预览中选中一段文字，即可带着原文引用向咕咕提出修改。笔记支持用 @ 关联项目、文件和日程，也可以在画布上用便签、图片和连线梳理思路。
- **生图模型支持。** 新增 MiniMax-H3-Image 和火山引擎方舟 Seedream 支持。可以直接描述想要的画面，也可以用会话附件或工作空间中的图片作为参考，让咕咕按要求修改。生成的图片可在对话中预览，并自动保存到个人文件的「下载」目录。
- **跨会话协作。** 咕咕可以查找你的其他会话、读取指定消息，并向可接收消息的会话发送请求。接收方会标明咕咕消息的来源，点击即可返回原会话。同一来源向同一目标重复发送相同内容，十分钟内只投递一次。
- **选择自己的模型。** 对话、语音转写和生图可分别配置模型，可选个人设置或 Web Host 管理员预设，连接 Web Host 的桌面端同样适用。支持的对话模型还可以调节思考强度。

#### 改进

- **文件浏览与预览。** 文件库支持网格与列表切换，图片可在同一目录或会话内连续翻看。宽表格可单独横向滚动，正文保持原位。macOS 和 Windows 支持多选文件后直接拖到其他应用。
- **消息接入与扩展。** 支持 QQ、微信、飞书和 Telegram。已验证的主人在私聊、群聊和工作空间主会话中共用工具权限策略。可以通过技能和 MCP 扩展咕咕的能力，也可以用定时任务安排周期性工作。
- **[Desktop] 从 1.7.13 导入数据。** 无论导出时是否包含文件，导入时都会保留消息和草稿，跳过不支持的附件、旧版文件库和技能记录。请保留原始归档和文件，直到确认导入结果。
- [Web Host] 注册邮件突出显示验证码，并使用新版咕咕标识。
- 新手引导更新项目、日历和聊天演示，画面适配桌面端与网页版。
- [Web Host] 管理员配置的模型凭据加密保存。自部署用户不再受六小时和每周模型额度限制。

#### 修复

- [Desktop] 账号没有云同步权益时，配色等通用设置仍可保存在本机。
- 重试最近一条发送失败的消息时，输入框里的草稿会保留。
