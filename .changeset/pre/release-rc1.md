---
"@gugu/desktop": patch
"@gugu/web-host": patch
"@gugu/ui": patch
---

- New Features | [Desktop] **External agent workspace.** Manage Codex, Antigravity, WorkBuddy, DeepSeek Harness and MiniMax Code alongside Gugu. Browse their sessions, assign work and follow progress from one window. | [Desktop] **外部智能体工作台。** 在同一个窗口管理咕咕、Codex、Antigravity、WorkBuddy、DeepSeek Harness 和 MiniMax Code，浏览会话、分配任务和跟踪进度。
- New Features | [Desktop] **External chats.** Browse native history, copy or quote messages, and use @ references and slash commands where supported. References stay with drafts and sent messages. | [Desktop] **外部会话。** 查看原生历史、复制或引用消息。在支持的会话中使用 @ 引用和斜杠命令，草稿及已发送消息保留引用。
- New Features | [Desktop] **Gugu MCP for external agents.** Connect each agent from its settings. Authorized agents can exchange session messages and work with projects, calendar events, notes, canvases and standalone reminders. Deletions still require confirmation. | [Desktop] **外部智能体接入咕咕 MCP。** 可按智能体开启连接。授权后可跨会话通信，并操作项目、日程、笔记、画布和独立定时任务。删除仍需确认。
- New Features | [Desktop] **Delegate from messaging apps.** Message Gugu in IM, let it work with other agents, and get the result back in the originating conversation. External agents use their own memory capabilities. | [Desktop] **从即时通讯交办任务。** 在 IM 中联系咕咕，由咕咕协调其他智能体并把结果发回原会话。外部智能体使用各自的记忆能力。
- New Features | Delegate to reusable subagent sessions, send files and messages across authorized sessions, and answer questions from the originating chat. | 向可续聊的子智能体交办任务，在授权会话间投递消息和文件，并从原会话回答提问。
- New Features | [Desktop] Review selected Shell commands in a terminal before running them, and choose an approval mode for each agent. | [Desktop] 从聊天选择 Shell 命令，在终端审阅后运行，并为智能体选择审批模式。
- New Features | [Desktop] Use the command line to list agent sessions, send tasks and inspect delivery receipts. | [Desktop] 可从命令行查看智能体会话、发送任务和核对投递回执。
- Improvements | Start and finish long conversations faster, with bounded concurrency across sessions and fewer duplicate reads on Desktop and Web Host. | 缩短长会话启动与收尾等待。桌面和 Web 统一并发调度，减少重复读取。
- Improvements | Keep your reading position when switching sessions or returning to Agents. Streaming replies and tool drawers stay steadier while you type or scroll. | 切换会话或返回智能体页面时保留阅读位置。输入和滚动时，流式回复与工具抽屉更稳定。
- Improvements | Smart views support rich text, charts and timelines. Explicit two-column layouts fill available space and stack on narrow screens, with errors shown beside the affected content. | 智能视图支持富文本、图表和时间线。显式双列按可用空间排布，窄屏恢复单列，错误显示在对应内容旁。
- Improvements | Open and copy source links from individual previews. Web fetch accepts up to ten URLs per call. | 来源胶囊逐条预览，支持打开和复制链接。网页抓取每次最多支持十个地址。
- Improvements | Answer single-choice, multiple-choice and multi-question cards in chat. Delivery receipts show when an answer is still unconfirmed. | 在聊天中回答单选、多选和多题卡片，回执会标明尚未确认送达的答案。
- Improvements | [Desktop] Browse external agent connection and tool details with clearer MCP diagnostics, approval status and quota information. | [Desktop] 查看更清晰的外部智能体连接阶段、MCP 调用详情、审批状态和模型额度。
- Improvements | Find files by workspace name, keep your place as results arrive, and jump to matching source lines in previews. | 按工作区名称查找文件，引用搜索增量加载时保留阅读位置，并可从预览跳到匹配的源码行。
- Improvements | [Desktop] Protect active tasks during runtime reloads, reclaim idle chat windows and make file dragging smoother. | [Desktop] 重载运行时时保护在途任务，回收空闲聊天窗口，并改善文件拖拽手感。
- Improvements | [Desktop] Use desktop authorization, model selection and connection controls for supported external agents. Available options follow each agent's capabilities. | [Desktop] 为受支持的外部智能体提供桌面端授权、模型选择和连接管理，具体选项随智能体能力显示。
- Improvements | Child agents inherit the parent session’s Shell approval mode. Continue a child session across turns and let the parent resume when background work reports back. | 子智能体继承父会话的 Shell 审批模式，可跨轮续聊，后台任务回报后可唤醒父会话继续处理。
- Improvements | Review per-item receipts for files sent in a batch. Recovery skips items already delivered for the same call. | 批量发送文件可逐项核对回执，同次调用恢复时跳过已送达的文件。
- Improvements | Reuse conversation context across turns on supported Responses models, and improve prompt cache reuse for long chats. | 支持的 Responses 模型可跨轮续接上下文，长会话也能更好地复用提示词缓存。
- Improvements | [Desktop] Reuse recent conversation snapshots when reopening external chats, and recover drafts and queued messages when switching sessions. | [Desktop] 重开外部会话时复用近期快照，切换会话时恢复草稿和排队消息。
- Fixes | Preserve rich incoming mail layouts, follow the theme for plain text, and allow recipient and subject edits before sending template or HTML mail. | 保留来信的富文本排版，纯文本跟随主题，模板及 HTML 邮件可在发送前编辑收件人和主题。
- Fixes | Keep preview controls and floating Markdown table headers aligned. Unsupported files open in the system app or download on the web. | 修复预览控件和 Markdown 浮动表头错位。不支持预览的文件交给系统应用打开，Web 端直接下载。
- Fixes | [Desktop] Keep the file preview title bar and close button in place during loading, and align image and tool drawers during collapse. | [Desktop] 加载文件预览时保持标题栏和关闭按钮位置，修复已查看图片与工具抽屉不对齐及收起跳动。
- Fixes | Avoid duplicate completion sounds and keep desktop reminders available when a messaging channel fails to load. | 避免重复播放完成音，单个 IM 渠道加载失败时仍可创建桌面提醒。
- Fixes | Remove deleted personal memories from automatic recall and keep recalled private context scoped to the current request. | 删除的个人记忆会从自动召回中移除，自动召回的个人记忆仅用于当前请求。
- Fixes | Preserve valid project undo snapshots during startup cleanup and require confirmation before deleting notes. | 启动清理时保留仍有效的项目撤销快照，删除笔记前须确认。
