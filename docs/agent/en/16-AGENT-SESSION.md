# Session timeline and interaction architecture

[简体中文](../16-AGENT-SESSION.md) · [Agent guide](00-INDEX.md) · [Message protocol](09-MESSAGE-PROTOCOL.md) · [External agents](14-EXTERNAL-AGENTS.md)

This document describes the **shared session rendering architecture and interaction rules** used by Gugu main sessions and Desktop external agents (Codex, Antigravity, MiniMax Code, WorkBuddy, DSH): the regions inside a turn, what gets folded away, and where to look when changing behavior.

For wire events and persisted history, see [Message protocol](09-MESSAGE-PROTOCOL.md). For client drivers and process lifecycle, see [External agents](14-EXTERNAL-AGENTS.md).

[Core](../../../packages/core/src/sessions/) owns messages and user anchors. [Store](../../../packages/agent-store/src/run/) owns run versions, event sequences, continuation and deduplication. Restore reading position on remount, reconcile snapshots and advance live events by cursor. Recovery cannot create another success notification.

## Turn rendering structure

```mermaid
flowchart TD
  R[Raw message rows] --> P[projectChatRows projection]
  P --> S[Work Summary planTurnWorkSummaries]
  P --> A[Artifacts extractTurnArtifacts]
  P --> F[Final Replies trailing confirmed text]
  S --> L[ChatMessageList rendering]
  A --> L
  F --> L
```

A completed turn renders three regions top-to-bottom: **Work Summary** (labeled `Worked xx`), **Artifacts**, and **Final Replies**.

## 1. Work Summary and allowlist

To prevent long tool runs from flooding the chat, intermediate steps fold into a single **`Worked xx`** row (falling back to a neutral label when timestamps are missing). Click it to expand all steps.

Folding uses a **keep-visible allowlist**: only explicitly listed rows remain outside; everything else folds into the Work Summary so future internal steps will not clutter the timeline.

**Allowlist (always visible):**
- `user` (trigger message): marks the turn start and provides the stable summary key.
- **Final Replies (consecutive trailing confirmed `assistant` text)**: scanning backward from the end of the turn, every completed assistant reply stays visible (1..N). A short follow-up after a background task—or multi-message replies—never hides the main answer.
- `member` / `interaction`: inter-agent messages and confirmation cards stay visible and split adjacent segments.
- `keepVisible` preserves fenced code (including `gugu-ui` and Mermaid), reports with more than two non-empty lines, rendered smart views, tables and preformatted blocks, and explicit HTTP(S) Markdown links. Inline code and bare URLs alone do not qualify.
- These rules apply to every segment, including before and after an `ask_user` card or a steering message. The card stays at its original position. A steering message closes the preceding turn and begins a new one.
- `send_link_buttons` keeps its navigation buttons inline even without body text. The tool call can fold. Artifacts continues to collect images and files without duplicating the buttons.

**Folded into Work Summary by default:**
- Regular tool calls (file read/edit, commands, search)
- Short transition notes between tool calls (1–2 lines, even when containing inline code)
- Context compaction notices (`context_compacted`) and system progress rows (`system`)

**No-fold guards**: active/streaming turns, rows that are `waiting` or interrupted, or turns whose last row is not a confirmed `assistant` text reply.

**Steering and collapse anchor**:
- A mid-run steering message (`isSteer`) closes the prior steps into their own Work Summary.
- When multiple trailing replies stay visible, `finalIndex` points to the **first** visible reply to anchor the collapse animation, while total duration runs to the last reply.

## 2. Artifacts area

Media/file outputs and in-progress image generation live together in **Artifacts** (`TurnArtifacts`):
- Generated images
- **In-progress image-generation cards (`generated_status`)**: stay in Artifacts from start to finish instead of jumping from the tool list after completion
- Images viewed by the agent
- Sent file attachments

Items placed in Artifacts are hidden from the regular tool list so they are never duplicated. Gugu and external agents share this pipeline.

## 3. Tool activity rows

- **Category icons**: tools map to fixed icons (terminal, file, search, MCP, etc.) with a fallback icon.
- **Running state**: active tool icons pulse in neutral primary color; danger red is reserved for real failures.
- **Spacing**: rows, expanded details, and drawers use `--space-xs`.

## 4. Composer, approvals, and scrolling

- **Three-tier approvals (`ApprovalMode`)**:
  - `confirm` (default): ask before each operation;
  - `smart`: native smart review approves low-risk actions and still asks on risky ones (Codex, Antigravity, MiniMax Code, WorkBuddy);
  - `full`: runs automatically within each driver's native sandbox/policy boundary.
  - Drivers declare supported tiers via `nativeProviders[driver].approvals`, and `ChatComposer` renders 2 or 3 options dynamically with no driver-name branches in the UI.
  - Switching workspaces, accounts, or reconnecting resets back to `confirm`; destructive Gugu MCP actions always require user confirmation. Legacy `'auto'` maps via `normalizeApprovalMode()` (`smart` for WorkBuddy, `full` for the others).
- **Draft attachment restore**: restoring saved attachments on session switch keeps sending disabled without rendering an extra `Processing…` chip. Uploading a new attachment shows a dashed-border chip (`34px` high) with a spinner icon.
- **Scroll behavior**: sending a message while scrolled up reading history never forces scroll-to-bottom. Turn collapse reuses the same pinned state (`!bottom.isPinned()`) to detect active reading instead of a raw `> 2px` gap, avoiding locked-expanded summaries when a final reply temporarily expands the list.

## Where to look

| Area | Source | Tests |
| --- | --- | --- |
| Work Summary, allowlist & trailing replies | [turnSummary.ts](../../../apps/ui/src/shared/components/common/chat/messages/tools/turnSummary.ts) | [turn-summary.test.ts](../../../apps/ui/tests/chat/turn-summary.test.ts) |
| Collapse animation & reading anchor | [useTurnCollapse.ts](../../../apps/ui/src/shared/components/common/chat/messages/tools/useTurnCollapse.ts) | [turn-summary.test.ts](../../../apps/ui/tests/chat/turn-summary.test.ts) |
| Timeline container & rendering | [ChatMessageList.vue](../../../apps/ui/src/shared/components/common/chat/messages/ChatMessageList.vue) | — |
| Artifacts & image-gen placeholder | [turnArtifacts.ts](../../../apps/ui/src/shared/components/common/chat/messages/tools/turnArtifacts.ts) | — |
| Composer, attachments & approval menu | [ChatComposer.vue](../../../apps/ui/src/shared/components/common/chat/composer/ChatComposer.vue) | [approval-mode.test.ts](../../../packages/external-agents/tests/approval-mode.test.ts) |
| Approval IR & driver declarations | [ir.ts](../../../packages/external-agents/src/shared/ir.ts) / [ui.ts](../../../packages/external-agents/src/shared/ui.ts) | [approval-mode.test.ts](../../../packages/external-agents/tests/approval-mode.test.ts) |
