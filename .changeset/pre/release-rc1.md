---
"@gugu/desktop": patch
"@gugu/web-host": patch
"@gugu/ui": patch
---

- New Features | [Desktop] Manage Codex, Antigravity, WorkBuddy, DeepSeek Harness and MiniMax Code from one workspace. External chats support references, slash commands and scoped access to workspace tools. | [Desktop] 在同一工作台管理 Codex、Antigravity、WorkBuddy、DeepSeek Harness 和 MiniMax Code。外部会话支持引用、斜杠命令和授权后的工作区工具。
- New Features | Delegate to reusable subagent sessions, send files and messages across authorized sessions, and answer questions from the originating chat. | 向可续聊的子智能体交办任务，在授权会话间投递消息和文件，并从原会话回答提问。
- New Features | [Desktop] Review selected Shell commands in a terminal before running them, and choose an approval mode for each agent. | [Desktop] 从聊天选择 Shell 命令，在终端审阅后运行，并为智能体选择审批模式。
- Improvements | Start and finish long conversations faster, with bounded concurrency across sessions and fewer duplicate reads on Desktop and Web Host. | 缩短长会话启动与收尾等待。桌面和 Web 统一并发调度，减少重复读取。
- Improvements | Keep your reading position when switching sessions or returning to Agents. Streaming replies and tool drawers stay steadier while you type or scroll. | 切换会话或返回智能体页面时保留阅读位置。输入和滚动时，流式回复与工具抽屉更稳定。
- Improvements | Smart views support richer layouts and clearer field errors. Sources display as separate previews, and web fetch accepts up to ten URLs per call. | 智能视图支持更丰富的布局和更清晰的字段诊断。来源逐条预览，网页抓取每次最多支持十个地址。
- Improvements | Find files by workspace name, keep your place as results arrive, and jump to matching source lines in previews. | 按工作区名称查找文件，引用搜索增量加载时保留阅读位置，并可从预览跳到匹配的源码行。
- Improvements | [Desktop] Show clearer agent connection and MCP diagnostics, protect active tasks during runtime reloads, and reclaim idle windows. | [Desktop] 细化外部智能体连接和 MCP 诊断，重载运行时时保护在途任务，并回收空闲窗口。
- Fixes | Preserve rich incoming mail layouts, follow the theme for plain text, and allow recipient and subject edits before sending template or HTML mail. | 保留来信的富文本排版，纯文本跟随主题，模板及 HTML 邮件可在发送前编辑收件人和主题。
- Fixes | Keep preview controls and floating Markdown table headers aligned. Unsupported files open in the system app or download on the web. | 修复预览控件和 Markdown 浮动表头错位。不支持预览的文件交给系统应用打开，Web 端直接下载。
- Fixes | Avoid duplicate completion sounds and keep desktop reminders available when a messaging channel fails to load. | 避免重复播放完成音，单个 IM 渠道加载失败时仍可创建桌面提醒。
