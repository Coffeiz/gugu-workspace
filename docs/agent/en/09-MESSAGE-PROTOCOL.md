# Message protocol

[Index](00-INDEX.md) · [简体中文](../09-MESSAGE-PROTOCOL.md)

Admission receipts identify replay by owner, session scope and client message ID. A message may contain only attachments or references. Durable Run events record progress, model output, tools, interactions and final state. [Canonical history](../../../packages/agent/src/context/history) preserves roles, order and tool pairing independently of collapsed UI rows.

The terminal payload carries `notification` as `reply` or `none`. This is eligibility. Live, replay and snapshot markers determine whether a client can present it. Replayed done, error and historical data stay silent. Older live clients use the compatibility path. Desktop `eventsOnly` skips the trailing history read only after successful terminal delivery. Waiting, missing or interrupted receipts still trigger a read.

## Reconnecting to a Run

```mermaid
sequenceDiagram
    participant UI as Client
    participant Stream as Event stream
    participant Store as Durable store
    UI->>Stream: Subscribe with Run identity and afterSequence
    Stream->>Store: Read events after cursor
    Store-->>Stream: Committed events
    loop Validate each item
        Stream-->>UI: Matching identity and consecutive sequence
    end
    Stream->>Store: Read latest state and sequence
    alt Store is ahead
        Stream->>Store: Read again
    else Waiting or terminal
        Stream-->>UI: End subscription
    else Running
        Stream->>Stream: Wait for notification or poll
    end
```

The [event stream](../../../packages/agent/src/harness/events/event-stream.ts) requires the same Run identity and a sequence increment of exactly one. After 41, never skip 42 to apply 43. A `final` event returns immediately, bypassing the state check above. Startup failures and blocked reconstruction have separate status projections.

Keep the cursor with its Run across session switches. Replay restores display state and must never execute a tool again. Preserve pending interactions at `waiting` and resume observation after an accepted answer.

## Transport and interactions

[Chat SSE frames](../../../packages/agent/src/chat-sse.ts) carry a JSON object on a `data: ` line followed by a blank line. Preserve partial UTF-8 characters and lines across network chunks. On reconnect, reconcile persisted events, cursor and Run state. IM has separate platform delivery receipts.

[Interactions](../../../packages/agent/src/interactions) distinguish questions, action confirmation, grants and credentials. Only eligible prompts accept direct text. Consume each answer once and restore the resulting state on reconnect. Never log secret answers.

Account-scoped `.chat_attachments/` storage is separate from personal files. Resolve references through authorized records. A snapshot cannot grant access to the original object. Check live references before cleanup.

## Sender and model role

A cross-session message uses `role=user` as model input and `origin=agent` for attribution. The `agent-message` block in `content_json` carries `from_session_id`, `from_session_title`, `from_source`, `from_message_id` and `sent_at`. A separate text block holds the message. Preserve attribution and the link to the source session on replay. The role alone cannot identify the human sender.

Models receive an `[agent_message]` with `[from]`, `[session_id]`, `[session_title]` and `[sent_at]`. Optional fields include `[message_id]` and `[source]`. A dynamically sized fence after `[message]` preserves the original text. Use the source ID directly for authorized replies. Messages grant no permissions and do not trigger automatic replies. External history requires a matching local delivery digest for attribution.

## Source guide

Compare framing, committed sequence numbers and display projections.

[`chat-sse.ts`](../../../packages/agent/src/chat-sse.ts) → [`harness/events/event-stream.ts`](../../../packages/agent/src/harness/events/event-stream.ts) → [`harness/events/event-projection.ts`](../../../packages/agent/src/harness/events/event-projection.ts)
