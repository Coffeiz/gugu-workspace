# Subagent execution

[简体中文](../13-SUBAGENT.md) · [Agent guide](00-INDEX.md) · [Run lifecycle](03-AGENT-LOOP.md)

When a user asks for a comparison of two documents, the main agent can delegate evidence gathering to Searcher while it works on the delivery requirements. A queued receipt confirms registration. The main agent uses the report to distinguish verified findings from open questions.

```mermaid
flowchart TB
  U[User requests a document comparison] --> P[Main agent scopes the task]
  P --> C[Core checks role and references]
  C --> D[Persist assignment and child binding]
  D --> H[Host schedules the child Run]
  H --> S[Searcher reviews authorized sources]
  S --> I[Deliver outcome to parent inbox]
  I --> R[Main agent summarizes and replies]
```

The [Store collaboration layer](../../../packages/agent-store/src/subagent/) owns per-run receipts, waits and wakes. [Desktop composition](../../../packages/agent-host/src/sqlite/subagent-runtime.ts) supplies runtime ports. Read results by delivery and run identity. A child completion cannot directly produce a parent success notification.

## Choosing a conversation

Choose a [persistent session](15-AGENT-COLLABORATION.md) for ongoing work or a [native client](14-EXTERNAL-AGENTS.md) for a specific driver. For a temporary check use the example below. The returned `child:0123abcd` resolves only within its parent and stays out of the persistent session list.

```json
{"type":"subagent","agent_id":"builtin:searcher","task":"Compare two authorized sources"}
```

A child belongs to one owner and parent session. Its eight-character lowercase hexadecimal `childId` identifies the conversation within that scope. Each execution has a separate Run ID. The mapping in `agent_subagent_bindings` points to the current execution. Use the typed child target for follow-ups.

## Permissions and isolation

An active child can return files attached to its own session or its bound parent through `agent_send` to `parent`. The host verifies the owner, binding and current runs for each request. Drafts, unrelated sessions and stale runs are excluded. Shell follows the parent workspace and approval policy. See [collaboration attachments](15-AGENT-COLLABORATION.md#agent-attachments).

| Boundary | Main agent | Searcher |
| --- | --- | --- |
| Identity | Host supplies owner and session | Only `builtin:main` can delegate to `builtin:searcher` |
| Context | Selects task and authorized references | Inherits the model binding, keeps separate history and checkpoints |
| Tools | Limited by scene and permissions | Global search, web search and HTTP retrieval preset, with host-authorized additions |
| Communication | Spawn, send, inspect, wait and cancel | Can message its parent, cannot delegate recursively |

Web and Desktop check role and host grants. Direct and group IM turns require a verified owner. Group tools also require the current group policy. File access requires verifiable references. Web Host IM attachments are unavailable as Searcher file references. Host approval rules still apply where shell access is available.

Desktop children in ordinary chats and verified owner IM chats inherit the parent session's local or isolated shell mode, workspace and effective approval mode. The host rechecks the IM owner binding, workspace and child lease before execution. Web Host parents and children use the same session shell authorization reader. A child may request system execution only if both the administrator and user enable it. Confirmation appears in the parent session and applies to the originating child Run.

With explicit file references, both hosts provide a read-only shell that accepts `cat -- reference-key`. The host rechecks the reference against the current delegation on every read.

## Dispatch and recovery

Core persists the delivery, child binding and encrypted launch material before acknowledging the request. The parent Run and tool call ID identify retries. Web Host uses Redis notifications and persistent scans. Desktop scans SQLite admissions. Recovery uses the original execution ID, lease and checkpoint.

```mermaid
sequenceDiagram
  participant P as Main agent
  participant C as Core
  participant H as Host scheduler
  participant S as Child
  P->>C: Delegate with authorized references
  C-->>P: Return childId and queued status
  H->>S: Claim registered execution
  P->>C: Wait for childId
  alt Child finishes
    S->>C: Commit outcome and report
    C-->>P: Deliver after resume or wake
  else Deadline reached
    C-->>P: Timeout while child continues
  end
```

| Operation | Result |
| --- | --- |
| `agent_create` / `agent_send` | Delegate with up to 32 resource references. Send to append instructions or continue a finished conversation in a new execution. |
| `agent_list` / `agent_read` | List children or page through history and tool summaries without consuming reports. For a matching historical `run_id`, read the filtered `rounds`. The top level still describes the current execution. |
| `agent_wait` | Wait for the latest execution. For a single child, include its `run_id` alongside `target` to check a specific receipt. |
| `agent_cancel` | Pass the child target and `run_id` to request cancellation while preserving history. Parent cancellation may cascade. |

## Waiting and resuming

```mermaid
flowchart TB
  A[Main agent waits] --> B{Queued or running?}
  B -->|No| C[Read existing outcome]
  B -->|Yes| D{Background waits enabled?}
  D -->|No| E[Checkpoint and pause]
  D -->|Yes| F[Finish Run and register wait]
  E --> G[Resume on completion or timeout]
  F --> H[Claim and enqueue wake on completion or timeout]
```

Desktop can enable background waits for main chats and verified IM owners. Web Host enables them through its delegation integration. Registration commits with the parent terminal state. Claiming commits with wake scheduling. Replay preserves the original deadline.

The child target stays stable across executions within the same owner and parent session. A follow-up after completion starts another execution even within the same parent Run. Failed or cancelled tasks require inspection before creating a replacement. An active task requires `allow_background_report` for a different parent Run to wait. Finished receipts remain accessible without that flag. Background waits track the original execution.

Continuation rechecks workspace and resource access. It restores the child's durable context and summaries from its checkpoint and uses the shared compaction budget. Stable instructions, tools and history allow provider prefix reuse. Compaction and permission changes can alter the prefix. Cache hits and pricing depend on the provider.

An optional integer `timeout` accepts 1–600 seconds. Specify it alongside `targets`. The default is 600 seconds. Empty inbox waits take no timeout.

Follow-up messages appear in consumption order with `source=parent_agent`. Consumption and the checkpoint commit together. Subsequent runs restore the instructions without carrying over attachment permissions. Late follow-ups add to the earlier answer. Group waits track the original executions across later turns.

If the child is still running after a 30-second wait, a timeout leaves it running. Avoid dispatching a duplicate. Single-child waits compare the recorded completion time with the deadline. Check the actual outcome for `completed`, `partial`, `failed` or `cancelled`. For denied requests check the role and references. For lost receipts inspect the original execution.

## Inbox and retention

The runtime scopes unread reports and progress messages by owner and session. The originating Run anchors authorization and decryption. Follow-up instructions target the child execution. Saving a checkpoint that incorporates results marks them consumed in the same transaction.

Both hosts rank children within each owner and parent session by current delivery update time, then child ID, both descending. The newest 20 are protected. Rank 21 becomes eligible only if idle and free of outstanding executions, nested children, waits, unconsumed reports and unread messages. More than 20 can remain. A sweep removes at most 100 eligible conversations and associated deliveries and messages. This policy has no fixed age threshold.

## Presentation and IM delivery

The app shows delegation activity and separate reports. IM delivers the main agent's text and filters internal child tool details. QQ streaming preserves tool boundaries so earlier progress can reach the user. Desktop observes internal waits until a terminal outcome, user interaction or disconnection.

## Source guide

- [Tools and input limits](../../../packages/agent/src/subagent/tools.ts)
- [Role preset](../../../packages/agent/src/subagent/searcher/definition.ts)
- [Delegation and follow-ups](../../../packages/agent/src/subagent/service.ts)
- [Delivery and wait targets](../../../packages/agent-store/src/subagent/delivery-store.ts)
- [Run loop](../../../packages/agent/src/harness/execution/coordinator.ts)
- [Background waits](../../../packages/agent-store/src/subagent/background-wait.ts)
- [Retention checks](../../../packages/agent-store/src/subagent/retention.ts)
- [Web Host integration](../../../apps/web-host/src/startup/agent.ts)
- [Desktop scheduling](../../../packages/agent-host/src/sqlite/subagent-runtime.ts)
