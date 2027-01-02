# Reliability

[Index](00-INDEX.md) · [简体中文](../10-RELIABILITY.md)

Identify the last durable step before retrying.

## Recovery after commit

Desktop stages required delivery intents in the history transaction using the existing `agent_session_notifications` table. The shared [worker](../../../packages/agent/src/harness/effects/worker.ts) bounds claims. The [SQLite queue](../../../packages/agent-store/src/effects/sqlite.ts) orders work by session and kind. Pre-send failures back off. Lost acknowledgement after sending produces an unknown outcome that needs reconciliation. Recovery rereads committed results and verifies the destination without regenerating. Private reflection jobs and Web reflection intervals commit with history. Publication, sound or wake errors cannot undo a committed reply.

Run the [SQLite recovery tests](../../../packages/core/tests/agent/run/sqlite-run-store.test.ts) and [PostgreSQL run tests](../../../apps/web-host/tests/agent/run/). Check integrity, idempotency, identity, cursor ordering and outstanding deliveries independently.

## Execution recovery and UI reconnection

```mermaid
flowchart TD
  A["Interruption"] --> B["Client disconnect"] --> C["Read after cursor"] --> D["Restore UI"]
  A["Interruption"] --> E["Worker interruption"] --> F["Reacquire lease"] --> G["Reconstruct and validate"] --> H["Reconcile pending calls"] --> I["Continue or report blockage"]
```

[Reconstruction](../../../packages/agent/src/harness/lifecycle/reconstruct.ts) checks durable snapshots, authorization versions and provider scope. If the original request prefix cannot be rebuilt, inspect the blockage. Switching accounts or models mid-recovery changes the original authority or input.

| Isolated test | Expected outcome |
| --- | --- |
| Lose a committed response and resubmit the same request | Reuse the receipt with one business record. |
| A former worker commits after takeover | The stale lease cannot advance the checkpoint. |
| The process dies after an external write | Reconcile receipts and target state. Preserve uncertainty if unresolved. |
| Close and reopen a pending confirmation | Restore the prompt without running the unapproved action. |

## Finding the last durable step

| Symptom | Evidence |
| --- | --- |
| Connection lost after sending | Client message ID, admission receipt and registered Run. |
| Task waiting | Dispatch, current lease, session state and pending interactions. |
| Model failure | Provider code, retry history, context budget and partial output. |
| Interrupted tool | Call ID, checkpoint, receipt and target state. Verify uncertain writes before retrying. |
| Missing IM reply | Inbound receipt, Run outcome, delivery cursor and channel response. |

[Run lifecycle](../../../packages/agent/src/harness) coordinates dispatch, cancellation, checkpoints, reconstruction and finalization. A stale execution lease cannot commit new results. Recovery must match the owner, session, Run and durable state. Check outstanding work and references before deletion.

Test duplicate admission, lease changes, cancellation races, uncertain commits, restart and platform redelivery in isolation. Assert business results, call counts, history, authorization and safe errors. See [testing](../../testing/README.md) and [LoopScope](11-LOOPSCOPE.md).

## Retrying a handoff

`replayed` refers to an existing delivery. It does not establish that the destination replied. Inspect the [target message and Run](02-ARCHITECTURE.md) before the [channel receipt](08-CHANNELS.md). Test busy targets, disconnects after commit, duplicate requests and cross-account denial.

## Source guide

Find the last successful commit across dispatch, reconstruction and finalization.

[`harness/scheduling/dispatch-worker.ts`](../../../packages/agent/src/harness/scheduling/dispatch-worker.ts) → [`harness/lifecycle/reconstruct.ts`](../../../packages/agent/src/harness/lifecycle/reconstruct.ts) → [`harness/lifecycle/finalization.ts`](../../../packages/agent/src/harness/lifecycle/finalization.ts)
