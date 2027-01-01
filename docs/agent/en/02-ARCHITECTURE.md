# Agent architecture

[Index](00-INDEX.md) · [简体中文](../02-ARCHITECTURE.md)

The shared Harness owns the execution loop, final commit and live reply decision. `@gugu/agent-store` owns SQLite and PostgreSQL checkpoint transactions. `@gugu/agent-host` assembles the desktop runtime and both Worker entry points. Core supplies business operations through transaction-bound ports. Import the owning package directly. The former `@gugu/core/agent` export has been removed.

For a message sent from Web or Desktop, the host validates identity and stores data. Agent coordinates model and tool calls. Follow this boundary when host behavior differs.
Web Host and Desktop share the built-in runtime and collaboration contracts. Desktop also loads native clients. Choose a guide by the boundary you are changing.

[Subagents](13-SUBAGENT.md) · [External agents](14-EXTERNAL-AGENTS.md) · [Collaboration](15-AGENT-COLLABORATION.md)

## Locate the write owner

| Change | Start here | Invariant |
| --- | --- | --- |
| Model turns, tools and completion | [execution](../../../packages/agent/src/harness/execution/) → [lifecycle](../../../packages/agent/src/harness/lifecycle/) → [persistence](../../../packages/agent/src/harness/persistence/) | Pure decisions have no database, IPC or UI dependencies. Wait for commit before publishing |
| Runs, continuation, interactions and delegation | [agent-store](../../../packages/agent-store/src/) under run, interaction, subagent, sessions and effects | Verify owner, session, version and lease. Only the current transaction can confirm a write |
| Messages, history, attachments and indexes | [Core sessions](../../../packages/core/src/sessions/) and the relevant domain | Use the supplied transaction and verified user anchor. Core imports neither Store nor Host |
| Desktop processes, Web dispatch and shutdown | [agent-host](../../../packages/agent-host/src/) under desktop, sqlite, postgres and worker | The host supplies account, model, file and channel capabilities. Serialize per session and bound concurrency across sessions |
| Visible and audible feedback | [Policy](../../../packages/agent/src/harness/notifications/policy.ts) → [presentation](../../../apps/ui/src/shared/utils/chatReplySound.ts) | The server determines eligibility. Desktop picks a window. Recheck account, focus and preferences at presentation time |

Desktop development and production load `@gugu/agent-host/desktop/stdio` and `desktop/worker`. Web [reconstruction](../../../apps/web-host/src/modules/agent/run/reconstruct.ts) supplies PostgreSQL, Redis, identity and channel capabilities. Build Agent, Store and Core before Host. Core receives session and collaboration operations through [agent-ports.ts](../../../packages/core/src/sessions/agent-ports.ts).

## Sessions and runs

A Session owns messages, pins, and a pending queue. Each Run can span multiple turns and user interactions. Reconnecting to its event stream preserves session identity. Context compaction leaves persisted history available.

In GuguChat, [useChatSession](../../../apps/ui/src/shared/components/common/chat/sessions/useChatSession.ts) coordinates the active session, [useChatSessions](../../../apps/ui/src/shared/components/common/chat/sessions/useChatSessions.ts) manages the list and switching, and [run](../../../apps/ui/src/shared/components/common/chat/run/useChatStream.ts) handles streaming and recovery. Presentation and actions live in [messages](../../../apps/ui/src/shared/components/common/chat/messages/).

Agent separates [session directory and delivery](../../../packages/agent/src/tools/sessions/directory.ts) from [cross-session search](../../../packages/agent/src/tools/sessions/index.ts). IM Conversation identifies an external chat that maps to a Session. Migration 0080 renames the session tables and maps `agent_messages.message_seq` to `messageSeq`. The public `agent_read` tool pages through one known target. Cross-session search stays internal. Retrieval source types and export formats remain stable.

## Request boundaries

```mermaid
flowchart TD
  W[Browser] --> H[Web Host]
  D[Desktop renderer] --> E[Electron main and local host]
  G[IM adapters] --> H
  G --> E
  H --> R[Agent chat service and runtime]
  E --> R
  R --> S[Scene and context preparation]
  S --> L[Canonical runner]
  L --> P[Provider adapter]
  L --> T[Authorized tool ports]
  L --> C[Checkpoint and event store]
  C --> A[Web PostgreSQL]
  C --> B[Desktop SQLite]
```

Each host supplies one store. Web queue notifications and desktop scans schedule work. Client subscriptions track display progress separately. Locate a checkpoint by account, session and Run, then compare committed sequence numbers with the client cursor.

Both clients use [Harness](../../../packages/agent/src/harness/). `runtime.ts` connects the provider and context. `create-harness.ts` composes execution and `execution/coordinator.ts` drives each round. [Agent Store](../../../packages/agent-store/src/) owns leases, checkpoints, the outbox, continuations, interactions and delegated work. [Agent Host](../../../packages/agent-host/src/) connects the worker transports, tools, observations and scheduling. [Core](../../../packages/core/src/) owns session messages and business authorization. Its history writer joins the store transaction on the same connection.

| Boundary | Responsibility |
| --- | --- |
| [Web Host](../../../apps/web-host/src/) | Fastify, authentication, PostgreSQL transactions, Redis coordination, process lifecycle and delivery. |
| [Desktop](../../../apps/desktop/src/main/) | Electron main process and local Core host, trusted account selection, SQLite, native files and OS permissions. |
| [Gateway](../../../packages/gateway/) | Platform transport and message adaptation. The host binds identity before the [IM scene](../../../packages/agent/src/scenes) runs. |
| [UI](../../../apps/ui/) | Shared views consume host results through the appropriate transport. |

Keep common invariants, validation and lifecycle rules in Agent. Inject storage, credentials and platform I/O through host ports. A [scene](../../../packages/agent/src/scenes/) can narrow access. Model text and client-supplied IDs cannot grant access. Use the [migration contract](../../../packages/database/README.md) for cross-host changes. Observation is optional and cannot block delivery.

## Cross-session transaction boundaries

[Shared tools](../../../packages/agent/src/tools/agents/directory.ts) validate input. The [reader](../../../packages/agent-store/src/sessions/session-tools.ts) scopes access by owner. [Web Host](../../../apps/web-host/src/modules/agent/tools/session-delivery.ts) writes the message, registers and queues the Run, and records the receipt in one transaction before notifying listeners. Desktop [persists delivery](../../../apps/desktop/src/main/modules/agent/sessions/session-delivery.ts) first. Its [scheduler](../../../packages/agent-host/src/sqlite/session-runs.ts) checks that the target is idle before starting a Run. Inspect the receipt and target Run before retrying.

## Example: a shared project with an inaccessible file

Check project ownership and the current account, then resolve the workspace on each host. Desktop reads authorized local folders. Web Host reads directories available to the instance. A synced project record can still point to files missing on the server. Verify existence on the target host before checking grants and tool ports. A client path cannot grant server access.

## Source guide

Check the chat use case and the ports supplied by the host.

[`chat-service.ts`](../../../packages/agent/src/chat-service.ts) → [`runtime.ts`](../../../packages/agent/src/runtime.ts) → [`harness/execution/tool-ports.ts`](../../../packages/agent/src/harness/execution/tool-ports.ts)

## Host lifecycle

Both hosts keep run adapters under `modules/agent/run`. Web workers acknowledge a durable lease before requesting maintenance. Desktop uses the active account and waits for in-flight jobs on shutdown. An interaction resumes from its bound receipt. IM, scheduled deliveries and child agents keep their own receipt and recovery paths.

[History maintenance](../../../packages/core/src/sessions/retention.ts) checks the owner, source, pending messages and summary coverage inside the transaction. A failed maintenance pass leaves the committed answer intact. Periodic sweeps apply the same rules. [Shared retrieval sources](../../../packages/core/src/rag/host-sources.ts) cover relational data. Hosts supply storage for memory and knowledge.

### Smart views and object references

The shared prompt prioritizes key objects and places secondary material behind named disclosures. Streaming and completed views use the same layout. IM skips these instructions.

Six containers share heading validation in `smartValidation.ts`. The renderer in `smartPresentation.ts` escapes text and selects a heading, caption, figure caption or disclosure summary. Table columns are named explicitly. Table, list and chart rows are validated individually. A rejected row keeps its source line in a compact diagnostic available on hover, click or keyboard activation after streaming. Actions, conditions and references retain strict validation.

The shared layout engine lives in `apps/ui/src/shared/components/common/chat/messages/smart/layout/`. Depth, limits, authorization, registration order and bindings are validated against the source tree. Streaming preserves its structure. Once complete, `semantics.ts` recognizes independent cards, resources, bound controls and sequential text. Plain column wrappers around independent cards can flatten. Headings stay with their first group. Conditions, panels, explicit styling and interactive boundaries stay intact. Adjacent detail cards in a section can form an implicit grid. Only `@grid(2)` requests explicit columns. Missing or invalid column counts remain sequential.

`plan.ts` takes width preferences, measured heights and spans. Each grid uses its own width and stacks below 720 CSS pixels. Minimum widths and `span: 2` constrain the candidates. It compares aligned rows, shorter-column packing, mixed spans, a wide trailing group and a single column. Cost includes total height, unused space, imbalance, compression and changes from the previous plan. Waiting for both columns before a span incurs an extra cost. A detail card and its adjacent compact list of the same kind form a soft group. The planner favors adjacent placement but can stagger the pair to reduce gaps. Scoring and final positioning use the same rules. Bound controls, conditional containers and explicit spans stay intact. Nested grids can regain two columns when their parent spans both lanes.

`GuguChatCitations.vue` attaches `layout/observe.ts`. Resize notifications are coalesced per frame for affected grids and ancestors. Unchanged measurements reuse the current plan. Child measurements estimate both nested heights, then final positions use actual heights at the chosen width. Loading, filtering and disclosure update CSS placement without changing DOM order, focus or input values. Cleanup disconnects observers and cancels queued frames.

Web and desktop Gugu and external agents use one `smart_view.md` prompt and a shared compiler and renderer for parenthesized DSL inside `gugu-ui` fences. External MCP clients discover the guide during initialization and read it on demand. The compiler groups consecutive plain items at the top level or in a section or stack into ordinary list nodes in memory. They retain source lines, validation, action restrictions and list limits. An invalid implicit item gets its own diagnostic. Explicit lists and specialized components keep their semantics. The client rejects JSON payloads and treats other fences as code. Streaming renders newline-terminated calls once their arguments are complete and checks the final line at closure. Multiline calls retain their starting line. Only single-string display components may recover a missing closing parenthesis as plain text. The client reports errors by line within each fence. Invalid colors produce warnings and keep the component visible. Validation runs locally without an agent tool call. Invalid headings preserve their children. Invalid conditions never reveal their content. Bindings resolve unique IDs within each view. Cards resolve under the active account. Navigation uses structured actions. Chat strips custom app links. Direct and group IM prompts omit smart views. Fixed templates and historical card snapshots are unsupported. File cards share the artifact surface and do not indicate delivery.

For an unknown container, `smartRecovery.ts` selects static prose, sections, lists, tables, charts and simple measurements. The compiler validates them normally and displays them in source order in one column. Recovery ignores layout parameters and never registers list IDs, follows links, loads objects or traverses conditions, options and controls. Minor styling corrections can be silent. A corner indicator identifies recovered layouts. Omitted content gets an expandable summary with safe line diagnostics.

Adjacent short static metrics wrap within their container. Explicit grids, bindings, conditions and styled items keep their layout. The `/design` examples cover recovery and partial loss. Desktop development builds copy the shared guide to the runtime directory. In an IM-linked session, local turns use the default prompt while IM-originated turns omit the guide.
