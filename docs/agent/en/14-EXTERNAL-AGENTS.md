# External agents on Desktop

[简体中文](../14-EXTERNAL-AGENTS.md) · [Agent guide](00-INDEX.md) · [Collaboration](15-AGENT-COLLABORATION.md)

A Desktop user picks a client, workspace and model, sends a task and later reopens the same native history. Gugu keeps session bindings scoped to the signed-in account. The client owns login and model execution. Web Host does not launch these local processes. For a temporary research task, see [Subagents](13-SUBAGENT.md).

```mermaid
flowchart TD
  U[User selects a client and sends] --> D[Desktop checks account and workspace]
  D --> M[External agent service checks bindings and queue]
  M --> C[Codex App Server]
  M --> A[ACP]
  A --> P[Antigravity / WorkBuddy / DSH / MiniMax Code]
  C --> I[Shared message and interaction events]
  P --> I
  I --> V[Desktop timeline and approval UI]
```

All five drivers use [useExternalAgents](../../../apps/ui/src/desktop/external-agents/composables/useExternalAgents.ts). Full lists establish a baseline. A delta needs an active-to-completed transition with matching `deliveryId`. Attention requires an `interactionId`. Drafts, missing identities and stale snapshots stay silent. Unread state is maintained separately.

## Driver capability matrix

The matrix describes the paths implemented by the [driver registry](../../../packages/external-agents/src/shared/ui.ts), [connection probes](../../../packages/external-agents/src/server/connection-manager.ts) and [native adapter](../../../packages/external-agents/src/server/drivers/native.ts). Check the installed version’s handshake, active identity, model catalog and session grants before relying on a feature.

| Capability | Codex | Antigravity | WorkBuddy | DeepSeek Harness | MiniMax Code |
| --- | --- | --- | --- | --- | --- |
| Protocol and command | App Server · `codex` | ACP · `agy` | ACP · `WorkBuddy` | ACP · `dsh` | ACP · `mcode` |
| Activation | Detect native login | User starts Google login | User starts WeChat login | Detect native config | Dedicated profile (`mcode login --profile gugu`) |
| Isolation | Separate Codex Home, native credentials | Separate Home and login | Dedicated profile, process per workspace | Separate session store only | Dedicated profile (`~/.minimax-gugu`) |
| Approval modes (3-tier IR) | `confirm` / `smart` (`auto_review`) / `full` | `confirm` / `smart` (`session/set_mode('auto')`) / `full` | `confirm` / `smart` (`--permission-mode auto`) | `confirm` / `full` (`allow_once`) | `confirm` / `smart` / `full` (`permissionMode` config option) |
| History and resume | Native thread | ACP load with replay | ACP load with replay | Native history and ACP resume | ACP load with replay |
| Native catalog sync | Yes | Yes | Disabled | Disabled | Disabled |
| Switch an existing workspace | Yes | Yes | No | No | Draft only |
| Reasoning selection | Per turn | Model variant | Model variant | Config option | Config option |
| Persistent timer | Runs with persistent effort | No | No | No | No |
| Native question capability | Yes | Single choice or text | Multiple questions and selections | Unavailable over ACP | Native questionnaires |
| Usage and default refresh interval | Quota, 120 s | Quota, 300 s | No polling | Balance, 180 s | No polling (session-only `usage_update`) |

All five implement model selection, cancellation, approval modes and optional Gugu MCP access (Codex, Antigravity, WorkBuddy and DSH support native deletion; MiniMax Code does not yet). Questions and permission requests are separate. Verify native identity and outcome when deleting. Choosing a draft folder differs from moving an existing session. Check media support against the connection and model. ACP reads `promptCapabilities` during the handshake.

## Usage snapshots

[Native readers](../../../packages/external-agents/src/server/drivers/usage.ts) feed a [per-connection cache](../../../packages/external-agents/src/server/usage-cache.ts). The sidebar, personal settings and built-in `agent_usage` tool share the [quota contract and time units](../../../packages/model-gateway/src/providers/usage-quota.ts). Switching accounts clears the snapshot. Failed refreshes retain the last successful reading with a failure flag. Snapshots expire after 15 minutes.

Codex reports the percentage used. Gugu displays the remaining percentage and keeps extra credits separate from available resets. Partial window notifications can reuse missing credit fields within the same refresh interval without postponing the next full read. Antigravity groups windows by model and excludes disabled windows from the sidebar ring. DSH keeps paid and bonus balances by currency.

Visible panels update locally. The tool fixes the countdown at query time for stable history replay. See the [tool conventions](../../../packages/agent/src/tools/README.md#agent_usage-额度快照).

## Trace a turn

1. The [Desktop entry point](../../../apps/desktop/src/main/modules/external-agents/index.ts) opens the service for a trusted account. [Connection management](../../../packages/external-agents/src/server/connection-manager.ts) distinguishes missing, incompatible, signed out, available and failed probes. Switching accounts revalidates the instance and preserves old bindings.
2. The [registry](../../../packages/external-agents/src/server/store.ts) maps Gugu sessions to native identities. The [service](../../../packages/external-agents/src/server/index.ts) checks workspace, queue and turn permissions. WorkBuddy and DSH can defer native creation. A saved draft does not prove model execution.
3. With DSH, select the full catalog ID for a model shared across accounts, for example `["account-a","flash"]`. Read effort options again after switching. Ask for the exact ID on a label collision to avoid selecting a paid variant.
4. [Drivers](../../../packages/external-agents/src/server/drivers/) map native events to the [shared message model](../../../packages/external-agents/src/shared/ir.ts). The [Desktop UI](../../../apps/ui/src/desktop/external-agents/) presents messages, tools, references and interactions. The persistent timer uses the active turn’s start time. Changing the next model leaves that turn intact.


## Native questions

MiniMax shows answers immediately and combines successive selections. Antigravity supports choosing an option or replying in text. WorkBuddy supports multi-question forms, multiple selections and skipping. Use `agent_read` with `view: "interaction"` to check pending questions without history, even while a session is running or idle. MiniMax accepts one selection per step. Use the next request from the receipt or read it again. Check the current selection and submit control. Option IDs start at "1" and apply only to that question. Only use `agent_respond` when `can_respond=true`. Send `option_ids` for multiple selections or `answers` in question order for a form. Answer sensitive questions locally. Duplicate submissions are blocked. After restart, summaries depend on the original client's recorded history. DSH exposes approvals over ACP. Reply to plain text questions in chat.

`interaction_kinds` describes supported replies. Check `question_initiation` separately. A completed turn may still have a question. Read `interaction_status` and `pending_interaction` to find it. Check `delivery_status` after submitting. Never resend an unconfirmed reply.

### Codex questions

Codex uses the shared chat card for choices and free text. Multi-question forms submit all answers together. Markdown lists stay read-only. Synchronous approvals and native forms require their original connection. Unanswered ordinary dynamic `ask_user` questions can resume in the same thread after the turn ends. Reloading or restarting checks the binding again. Asynchronous questions do not block a turn and can be restored from thread history. Answered questions appear as summaries. Replies steer the active turn or start another turn in the same thread. An uncertain delivery is never automatically retried.

## Process lifecycle

Desktop startup initializes the registry, inbox and wake scheduler. Driver requests establish management connections on demand. The four drivers share an [execution pool](../../../packages/external-agents/src/server/session-pool.ts) with one unbound standby and three bound idle processes. Idle entries expire after 10 minutes. When the bound pool exceeds capacity, the earliest returned process is reclaimed first. The existing host checks expired entries on system wake. Active runs retain their processes while working or waiting for input. See [PERF-2](../../prds/PRD-PERF-2-桌面内存与资源生命周期优化.md) for rollout status.

The directory reads cached state and shows unchecked when a snapshot is missing. Manual checks target one driver. After ten idle minutes a management connection closes if no operation or run depends on it. Automatic quota reads do not renew the lease. All drivers share a limit of three idle, restorable histories and 64 MiB of estimated serialized data. The oldest returned history goes first. Summaries survive eviction. Drafts, pending interactions and uncertain outcomes stay protected.

## Permissions and recovery

Gugu MCP starts disabled per client. Once enabled, the [MCP endpoint](../../../packages/external-agents/src/server/mcp.ts) handles discovery and calls. The [directory](../../../packages/external-agents/src/server/directory.ts) rechecks turn grants and binding revisions. Native tools and Gugu tools have separate checks. Revocation invalidates old connections. Cross-session work follows the [collaboration rules](15-AGENT-COLLABORATION.md).

```mermaid
flowchart TD
  R[User reopens a session] --> B{Account and binding still match}
  B -->|Yes| H[Load bound history]
  B -->|No| L[Restore identity and recheck]
  H --> Q{Previous outcome known}
  Q -->|Yes| V[Show recorded outcome]
  Q -->|No| T[Check delivery and history before resending]
```

[Catalog checks](../../../packages/external-agents/src/server/catalog.ts) coalesce concurrent scans per driver. An ordinary request 59 seconds after success skips scanning. At 60 seconds it can scan again. Forced refresh bypasses that interval. A missing list entry or failed scan cannot establish deletion. For upgrades inspect [Codex Home](../../../packages/external-agents/src/server/codex-home.ts) or [ACP profiles](../../../packages/external-agents/src/server/drivers/acp/profile.ts). The [migrator](../../../packages/external-agents/src/server/drivers/acp/migration.ts) copies matching bound history and keeps originals.

To add a driver, declare capabilities first, then implement the [protocol adapter](../../../packages/external-agents/src/server/drivers/acp/providers.ts) where applicable. Follow the [package guide](../../../packages/external-agents/README.md), add [tests](../../../packages/external-agents/tests/) for identity, history, revocation and disconnects, then update both matrices.
