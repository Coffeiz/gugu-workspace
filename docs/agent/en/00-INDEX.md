# Agent Documentation Index

[Documentation](../../OVERVIEW_en.md) · [简体中文](../00-INDEX.md)

For a research task, start with [Subagents](13-SUBAGENT.md). For a new client, check the [driver matrix](14-EXTERNAL-AGENTS.md#driver-capability-matrix). To trace a handoff, wait or report, read [Collaboration](15-AGENT-COLLABORATION.md).

For a first read, follow [one request](01-OVERVIEW.md) through [host boundaries](02-ARCHITECTURE.md) and the [model loop](03-AGENT-LOOP.md). For worked examples, see [compaction](04-CONTEXT-ENGINEERING.md), [ranking](06-RAG-AND-KNOWLEDGE.md), [memory merging](07-MEMORY-AND-REFLECTION.md) and [group admission](12-GROUP-AUTO-REPLY-ALGORITHM.md).

For a slow or missing completion, trace the [commit boundary](02-ARCHITECTURE.md), [terminal events](09-MESSAGE-PROTOCOL.md), [recovery](10-RELIABILITY.md) and [measurement](17-HARNESS-PERFORMANCE.md). The [engineering log](../../devlog/2027-01-02-Harness与Core收敛.md) records samples and limitations for both hosts.

## Reading Order

1. [01-OVERVIEW.md](01-OVERVIEW.md) — system purpose, scope, and major services.
2. [02-ARCHITECTURE.md](02-ARCHITECTURE.md) — service layers, module boundaries, and data flow.
3. [03-AGENT-LOOP.md](03-AGENT-LOOP.md) — Run, Round, tool calls, interactions, and guards.
4. [04-CONTEXT-ENGINEERING.md](04-CONTEXT-ENGINEERING.md) — context assembly, compression, and cache prefixes.
5. [05-TOOLS-AND-SKILLS.md](05-TOOLS-AND-SKILLS.md) — capability registry, schemas, skills, and dispatch.
6. [06-RAG-AND-KNOWLEDGE.md](06-RAG-AND-KNOWLEDGE.md) — retrieval, scopes, indexes, and injection.
7. [07-MEMORY-AND-REFLECTION.md](07-MEMORY-AND-REFLECTION.md) — long-term memory and reflection lifecycle.
8. [08-CHANNELS.md](08-CHANNELS.md) — Web, Desktop, QQ, WeChat, Feishu, and Telegram adapters.
9. [09-MESSAGE-PROTOCOL.md](09-MESSAGE-PROTOCOL.md) — streaming events, tools, attachments, and history.
10. [10-RELIABILITY.md](10-RELIABILITY.md) — retry, cancellation, concurrency, shutdown, and recovery.
11. [11-LOOPSCOPE.md](11-LOOPSCOPE.md) — development observability and trace diagnosis.
12. [12-GROUP-AUTO-REPLY-ALGORITHM.md](12-GROUP-AUTO-REPLY-ALGORITHM.md) — group attention admission, delayed open questions, and in-Run reply selection.
13. [13-SUBAGENT.md](13-SUBAGENT.md) — delegation, permissions, waits and report retention.
14. [14-EXTERNAL-AGENTS.md](14-EXTERNAL-AGENTS.md) — Desktop driver matrix, login, models, native sessions and recovery.
15. [15-AGENT-COLLABORATION.md](15-AGENT-COLLABORATION.md) — eight tools, receipts, inbox, permissions and IM replies.
16. [16-AGENT-SESSION.md](16-AGENT-SESSION.md) — turn folding, artifacts region, tool rows, three-tier approvals and scroll policy.
17. [17-HARNESS-PERFORMANCE.md](17-HARNESS-PERFORMANCE.md) — host paths, performance defaults, cache invalidation, diagnosis and regression checks. Start new investigations with the [performance skill (Chinese)](../../../agentskills/performance/SKILL.md).

## Reference

[Slash commands and session controls](COMMANDS.md)

The English files are kept in sync with the current implementation. Historical proposals under ../_archive are excluded from the active documentation set.

[Host deployment](../../ops/deploy_en.md) · [Shared runtime](../../../packages/agent/README.md) · [Architecture decisions](../../adr/) · [Historical designs](../_archive/)

## Troubleshooting by symptom

| Symptom | Start with | Then check |
| --- | --- | --- |
| Run appears stuck | [Phase and wait target](03-AGENT-LOOP.md) | [Lease and recovery](10-RELIABILITY.md) |
| Slow first text, page reload or typing lag | [Locate the wait](17-HARNESS-PERFORMANCE.md) | [Tracing and prefix comparison](11-LOOPSCOPE.md) |
| Missing evidence | [Retrieval hits](06-RAG-AND-KNOWLEDGE.md) | [Budget](04-CONTEXT-ENGINEERING.md) and [actual request](11-LOOPSCOPE.md) |
| Reply visible only in the UI | [Delivery receipts](08-CHANNELS.md) | [Group silence policy](12-GROUP-AUTO-REPLY-ALGORITHM.md) |
| Duplicate display after switching sessions | [Event cursor](09-MESSAGE-PROTOCOL.md) | [Tool calls and receipts](05-TOOLS-AND-SKILLS.md) |
