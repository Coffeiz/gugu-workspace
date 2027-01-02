# Tools and skills

[Index](00-INDEX.md) · [简体中文](../05-TOOLS-AND-SKILLS.md)

[Domain tool groups](../../../packages/agent/src/tools) define schemas, effects and handlers. Hosts supply platform ports. Scenes apply trusted identity, configuration and session grants. [Capabilities](../../../packages/agent/src/capabilities) projects the resulting definitions into model declarations and a searchable catalog.

## From declaration to receipt

```mermaid
flowchart TD
  A["Authorized definitions"] --> B["Catalog and schemas"] --> C["Model call"] --> D["Input validation"] --> E["Live authorization"] --> F["Execution and receipt"]
  E["Live authorization"] --> G["Pending approval"] --> H["Revalidate approval"] --> F["Execution and receipt"]
```

The chart shows accepted paths. Compare raw input, recorded adaptations and executed values. For example, when a numeric string becomes an integer `session_id`, target lookup and any summary must use the same canonical value. Stop on invalid input, revoked access or a changed target.

[Planning](../../../packages/agent/src/harness/execution/tool-plan.ts) groups calls for serial or parallel work. [Projection](../../../packages/agent/src/harness/execution/tool-projection.ts) controls persisted input and output. Model input, displayed summaries and business receipts serve different purposes. Verify side effects against business records.

## Discovery and dispatch

If `search_tools` rejects a name, inspect the Run catalog, grants, provider binding and host ports. Retrieve the full schema when required. Dispatch checks arguments, cancellation and execution ownership again. Check the registered authorization path. Confirmation-gated operations require a matching target and approval. For uncertain writes, look up the receipt before retrying.

Desktop, Web, IM and external agents share lexical ranking for Chinese and English. For example, `列出通讯录` and `list contacts` can find the same authorized tool. Keep aliases in the [shared vocabulary](../../../packages/agent/src/tools/meta/search-keywords.ts). No tool-level keywords are required.

With `mcp_server`, only authorized tools from that service can match. Only an unscoped `query` with empty `results` and access to `use_skill` may include `related_skills` (id, name and description only, up to three within the limit) and `next_action`. Exact `names` lookups return native definitions. External `gugu_search_tools` stays within its grants and optional module filter and never returns host skills.

A successful query with no matching tools or skill suggestions returns `results: []`, `status: "no_match"` and `next_action`. Stop rephrasing the same request or increasing the limit. Search again when new information, scope or grants warrant it. Every lookup checks current access.

Authorized business receipts can use compact tables for successful and partially successful operations. Match error details to their original row indices and retain duplicate references and unknown outcomes. The text projection leaves stored results, permissions and retry rules unchanged.

## Scheduling calls in one round

The [registry](../../../packages/agent/src/tools/registry.ts) classifies each call. The default concurrency cap is 5 per plan. Overrides must be integers from 1 through 128.

| Input | Scheduling decision |
| --- | --- |
| Unknown or disabled tool, parse failure or non-object input | Serialize and report the specific error at dispatch. |
| Destructive or interactive definition, or `ask_user`, `agent_wait`, `manage_mcp_servers` | Serialize. |
| Other calls | Eligible for parallel work, subject to individual access and input checks. |

For six eligible lookups and one `ask_user`, at most five lookups run concurrently by default. The sixth waits for a slot and the question stays in the serial set. An entirely serial set produces a serial plan. If an action depends on a lookup, obtain its result before requesting the action in another round.

## Answers to ask_user

Desktop, WebHost and IM share the same model projection. Single and multiple selections use `[option_ids]` and `[text]`. Additional input appears once under `[custom_answer]`. Free text uses `[text]`. A single submission can include several questions.

```text
[tool_result]ask_user · success
[answers]
  [1]
    [question_id]color
    [option_ids]blue
    [text]Blue
  [2]
    [question_id]note
    [text]Include a description
```

The model receives answers without internal interaction IDs or redundant status fields. Interaction recovery still uses the original receipt. See the [tool conventions](../../../packages/agent/src/tools/README.md#ask_user-答案投影).

## File skills

[Skills](../../../packages/core/resources/skills/README.md) use `SKILL.md` frontmatter for discovery and `use_skill` to load authorized instructions. `related_tools` grants no permissions. Under the account data root, user packages live in `.agent/skills/user/<slug>/` and market packages in `.agent/skills/clawhub/<slug>/`. Web Shell sees a read-only `/skills/user/` or `/skills/clawhub/` path. Desktop uses the actual account directory. Group chat must not load private owner file skills.

Verify discovery, schema, execution and revocation across hosts and IM identities. Use controlled substitutes for external writes.

## Media tools

Use `view_media` for existing media. Transcription depends on host configuration. Image generation uses `generate_image` and requires an available image model. If the tool is missing, check the account’s active model, host capabilities and session permissions. Reference images require access to the attachment or file.

### Remote Markdown images

Desktop and WebHost share `http_get`. For successful Markdown responses and Markdown files served as plain text or generic binary data, the tool resolves inline and reference images within the visible excerpt against each source URL. Links, code examples, source files and stored replies stay intact. The tool neither downloads images nor forwards request headers. The model should preserve full HTTPS image URLs.

Chat loads eligible HTTPS images without a referrer. Relative paths, IP literals, local domain suffixes, user info and common credential parameters yield a text placeholder. URL checks do not perform DNS lookups or replace host egress controls. Users can retry failed loads manually. Read the original document again for older replies without provenance. File previews keep their own local resource rules.

### Batch file delivery

For an explicit delivery request, call `send_item` with `{"items":[{"attach_id":"att_1"},{"path":"/personal/report.pdf"},{"url":"https://example.com/chart.png"}]}`. Use 1–10 ordered items, one allowed source per item, with no other top-level arguments. Existing single calls remain valid. App chats use paths for cards. IM can mix sources according to the session schema. Scheduled tasks with an attachment port prepare files for later delivery. One call can produce several messages. Desktop uses the same local file permissions as single sends and requests one approval before delivery when needed. Desktop IM rejects draft attachments.

Desktop and Web IM mark a batch item as a duplicate only if an earlier matching item succeeded or had an unknown outcome. Each failure retains its own error. Replaying or recovering the same tool call does not send files again. A new call checks permissions again and sends independently, even for the same file, attachment or URL in one run. `count` reports items accepted by the platform for that call. Recovery returns the original result. Count calls, input items and platform acceptances separately. Use the item statuses to verify `count` without adding the same successes twice. Empty, oversized or inaccessible files reserve no delivery. Never automatically retry an `unknown` outcome.

Attachments remain available to authorized later runs in the same session. Only an authorized owner can save across sessions by exact ID. The latest selector stays within the current session. For partial saves, check `saved_count`, `failed_count` and one-based `failed[].index`. An unavailable attachment does not reveal whether it exists. The code `source_unavailable` refers to current execution authority.

Desktop `save_attachment` creates missing subfolders. For personal files, reuse `send_path` for delivery and retain `path` as a relative path. Desktop and Web IM and desktop cards resolve either shorthand (`下载/` or `download/`) in both personal download folders. Use a full path if different files match. Authorized absolute and logical paths to the same file share one batch entry after success or uncertain delivery. A definite failure does not reserve the entry. Invalid path strings fail individually in `items`. Disallowed source fields or malformed batch structures reject the entire batch. Check the one-based `results[].index` and `duplicate_of`. After partial success, never resend the batch or retry prepared, accepted or uncertain items. See the [tool contract](../../../packages/agent/src/tools/README.md).

## Cross-session tools

> Built-in sessions and Desktop MCP share the [collaboration tools](../../../packages/agent/src/tools/sessions/README.md) allowed by their grants. [Gugu MCP](../../../packages/external-agents/README.md#为客户端启用咕咕-mcp) is off by default on Desktop. Each Gugu account can enable Codex, Antigravity, DSH and WorkBuddy independently. Access starts on the next turn for all existing and new sessions of the enabled client. MCP exposes only `gugu_search_tools` and `gugu_call_tool`. Use the original tool names, such as `agent_list`, for discovery and calls.

External results use the same `[tool_result]` text formatter as the built-in agent. Discovery also includes machine-readable schemas. The [field reference](../../../packages/external-agents/README.md#对外工具的参数和结果) lists the permitted fields. Note search matches titles only. CLI commands retain their JSON output.

Read columns by header. A bare `~` marks a missing field. Mixed lists can contain table segments and individual records. Successful discovery returns native JSON. For multiple candidates, request `names` to get full definitions. A unique match already includes the full schema. Read `parameters` on standard functions and use `issues` and `next_action` to correct arguments. See [table rules](../../../packages/agent/src/tools/README.md#自适应列表).

Built-in note search returns previews by default. With `include_content=true`, each match includes `node_id`, `version`, and `content` with the same line numbering as `note_get`. Headings and blank lines count. Use the returned version and text for `note_update`, stripping each line’s first line-number prefix from `expected` and `find`.

[Detail reads](../../../packages/external-agents/README.md#按会话权限读取详情) use the originating session’s approval mode for the current turn. Automatic mode allows reads without a Gugu prompt. Confirmation mode prompts for each read. Projects, regular notes, canvases and scheduled tasks are read by ID. Images must use a path relative to the current workspace and are returned as native MCP image blocks.
The [directory](../../../packages/agent/src/tools/agents/directory.ts) builds schemas from available ports, trusted identity and grants. Start with `agent_list` and reuse its `target`. Built-in callers can address sessions and children. External MCP supports persistent targets only. For example, call `agent_send` with `{"target":"session:42","message":"Check open tasks"}`.

Authorized internal assignments and linked reports commit directly. External history reads, background wake requests and settings changes have separate permission checks. MCP cannot change approval mode. See [parameters and error codes](../../../packages/agent/src/tools/sessions/README.md) and [collaboration flow](15-AGENT-COLLABORATION.md).

## Source guide

Follow plan and dispatch from the registry to one invocation.

[`tools/registry.ts`](../../../packages/agent/src/tools/registry.ts) → [`harness/execution/tool-plan.ts`](../../../packages/agent/src/harness/execution/tool-plan.ts) → [`harness/execution/tool-execution.ts`](../../../packages/agent/src/harness/execution/tool-execution.ts)

### Object presentation

Gugu and external agents all use the parenthesized DSL inside a `gugu-ui` fence in the app. JSON and legacy fences cannot create smart views. The component tree stays internal to the client. Nest `@point` and `@series` under `@chart`, `@option` under `@switch`, `@step` under `@wizard` and data rows with `values` under `@table`. Use `@header` and `@footer` for panels.

Use `@title("Delivery")`, `@text("Body")` and `@hint("Updated today")` for text. Replace old text variants with these components. Use `@quote("Keep the light", source: "Curator", color: teal)` for a quote with optional attribution. Within these strings use `**bold**`, `*italic*`, `~~deleted~~`, backtick code, `[label](https://example.org)` or `==highlight==`. Use `@highlight("Ready", color: teal)` for a separate highlight. Only explicit HTTP(S) links without credentials are clickable. HTML and Markdown images stay literal.

List and timeline labels and descriptions, table headers and cells, and quote attributions support inline formatting. Buttons, badges, metric names, checklists and rows with actions display link labels without activating them. Values, identifiers and bindings remain plain. Link destinations have a separate 4096-character limit. End a description with “Sources: [Report](https://example.test/news), [Data](https://example.test/data)” to display citation pills. Ordinary links stay inline. Hover or focus to preview and copy the URL. Display text wraps in full without length warnings or automatic folding. The existing fence size limit applies.

Use `@list("Summary", density: compact)` for tighter spacing or `density: detail` for more space. Omit density for standard spacing. Invalid density uses the default with a diagnostic. Set density on the list. The typography lab shows all three spacings.

**Plain lists** — Consecutive `@item` lines at the top level or directly in `@section` or `@stack` form one list. Other components break the group. Use `detail` for text and omit placeholder values. Wrap items directly in a grid cell with `@list("Title")`. Use an explicit `@list(id: rows)` for filtering or counting and provide numeric `value` on filtered items. Use `@checklist` for `checked`, `@timeline` for `when` or `status` and `@ranking` for `scores`.

```gugu-ui
@section("Review") {
  @item("Layout", detail: "Checked both widths")
  @item("Interaction", detail: "Pending")
}
```

**Container arguments** — For `@panel`, `@section`, `@collapse`, `@table`, `@list` and `@chart`, provide an optional title as the first argument or as `label`, once only. Add `detail` and `icon` as needed. Use `@table("Samples", columns: ["Item","Count"])`. Place independent detail cards directly in a section for automatic layout. Use `@grid(2)` to request columns. At 720px of available width, the renderer evaluates aligned rows, shorter-column packing and full-width groups. Narrow views stack. Hover or expand a warning to inspect omitted fields and rows.

**Timelines and control groups** — `@timeline("Milestones")` defaults to `orientation: auto`. At least 720px of local width and 2–5 short entries produce evenly spaced milestones. Spacing does not represent elapsed time. Dates and titles may each contain up to 16 characters and details up to 28. Use `orientation: horizontal` to relax the text limits or `orientation: vertical` to keep a vertical list. Narrow timelines and other entry counts always stack.

Plain card stacks in a grid can split into independent units. A detail card followed by a compact list of the same kind favors adjacent placement. Two columns can stagger the pair to fill gaps. Narrow layouts restore source order. Consecutive files and folders can span the grid. Keep ordered content together in a section or panel. Short timelines, switches and ratio groups can span both columns. Keep two numeric inputs adjacent to their `@metric` with `bind: ratio(done,total)`. A slider, its bound metric, filtered list and count metric form a group in that order. Resizing keeps input values and selections.

**Progressive disclosure** — Start with a self-contained summary. Use the [shared prompt](../../../packages/core/resources/prompts/smart_view.md) for in-app views only. Put secondary information under `@collapse("Details")`. Folding is a local display preference and provides no access control. IM conversations omit the view prompt.

- Use token names only. Choose `surface: none/soft/card/accent`, `border: none/subtle/strong`, `radius: none/xs/sm/md/lg/full`, `gap` and `padding` from `none/xs/sm/md/lg`, `align: start/center/end`, `size: xs/sm/md/lg/xl/2xl` and `weight: normal/medium/bold`. Use `span: 2` on a direct child of `@grid(2)` for a full row.
- A `hero` has a card surface, subtle border and medium corners by default. A leading `image` or `svg` is center-cropped as a banner (4:1 on wide screens). Adjacent direct `badge` children wrap horizontally. Use `surface: none, border: none` for a flat layout and `divider` for an explicit section rule. Combine a wrapping `row`, `divider`, `@badge("Review")`, `@avatar("Alex")`, `@icon("clock")` and `@callout(icon: info)` with nested content. Supported names include clock, calendar-blank, map-pin, trend-up, info, check, warning and user.
- `@image(src: "/personal/cover.png", alt: "Coast")` uses an authorized library thumbnail and counts toward the 30-reference limit. Use PNG, JPEG, GIF, WebP, AVIF or SVG. External URLs, HTML, scripts and custom CSS are excluded.
- Use `@chart("Deliveries", kind: line, compact: true)` with `@point("Mon", 2)` children for summaries. Line and bar charts share the same point, series, color and hover behavior in both modes. Compact charts show endpoint labels and the last non-null visible value per series. Use the default mode for axes and data details. Only single-series points support filtering. Pie charts do not accept compact mode.
- Open [the smart view reference](../../../apps/ui/references/smart-compare.html) through the UI dev server. Scroll through the centered examples on one page or use the in-page navigation. Inspect and copy the full DSL for each example. Switching the theme or preview width preserves inputs and filters.
- `@ring("Done", 3, max: 4)` follows progress bounds. Under `@table(columns: ["Step","Count"])` use `@row(values: ["Print",2])` with exactly one string or number per column. Limit tables to 8 columns and 24 rows.

**Icons and wrapping** — Use `@callout(icon: check, color: success)`. Icon aliases `success` and `error` resolve to `check` and `warning`. An unknown decorative icon produces a line warning while preserving content and actions. An invalid standalone `@icon` still produces an error. Use `@row` for short badges and buttons. Keep sample counts separate from totals and group stage progress with its project in one `@stack`. Distinguish recommendations from facts. A completion percentage alone cannot establish a delay.

**Inline illustrations** — For an original cover or diagram, put `@svg(alt: "Sunset")` under a hero, a collapse or another layout. Wrap a single complete static `<svg viewBox="0 0 800 200">…</svg>` in braces. Do not nest fences. XML nesting does not consume DSL levels. Standalone SVG fences remain available. See the [shared example](../../../packages/core/resources/prompts/smart_view.md).

The illustration stays in the message without creating a file or consuming an object reference. The shared static SVG parser allows local `url(#id)` references and rejects scripts, events, stylesheets, animation, external resources and foreignObject. In fill, stroke, color or stop-color, prefix a palette or semantic color with `token:`. Extra names are primary, secondary, card and soft. Preview and export resolve the theme colors. Invalid drawings produce local diagnostics.

**Diagnostics** start at line 1 inside each fence and count blank lines and comments. The client shows diagnostics after the fence closes. Errors replace the affected component. Invalid colors generate a warning and keep the default palette. Models do not automatically receive these messages.

- Use supported fields only. Sliders require min below max, an initial value within bounds and a positive step no larger than the range. Progress values run from zero through max, which defaults to 100.
- Give every filtered list item a numeric value. A missing value points to the item row. A missing filter source points to the control reference. Forward references work within one fence.
- Put labels on the chart and supply one value per label in each series. Use point rows for pie charts and avoid negative values. Row errors identify the offending line.

Use `@section("Title")`. Put positional arguments first and separate named fields with commas. Quote strings. Use `@canvases([1,2])` and `@stickies([3,4])`. Pair `@state(more: false)` with `@button("More", toggle: more)` and an `@stack(when: "more:true")` block. Use `detail` for item descriptions and numeric `value` for filtering.

`bind: count(rows)` counts matching items in `@list(id: rows, filter: lte(x))`, where x is a slider and each item supplies a numeric value. Checklist count and sum use checked items. Ratios such as `bind: ratio(x,y)` accept sliders and numeric inputs. IDs may be declared later in the same view. Missing sources produce a diagnostic.

Write a summary before a `gugu-ui` fence. Start each component on a new line. Arguments, arrays and bindings may span lines, including trailing commas and a separate closing parenthesis. Keep quoted strings on one line. Streaming waits for complete calls. Diagnostics cite the first physical line of the call. Only single-string display text can recover a missing closing parenthesis as plain text after streaming ends. Actions, conditions and references require complete syntax. Invalid action URLs in lists and timelines are disabled with a warning. Wrap children in braces. Put closing braces on separate lines. Stack multiple roots, e.g. `@project(11)` and `@notes([3,7])`. Keep steps, long text and wide tables in one column. Place independent sections directly inside the grid. Keep the 2–6 switch labels short. Use verified paths like `@file("/personal/report.pdf")`. Buttons support `open: "project:11"` or `bind-im: qq`. Host file references are not logical paths. Use `send_item` for delivery and avoid duplicate cards. IM uses channel text and attachments.

Use `color` on text, metrics, progress bars, sliders and single-series line or bar charts. For grouped charts use `@series("Plan", [2,3], color: indigo)`. For pie slices use `@point("Done", 6, color: teal)`. Choose a project color (`amber/sage/teal/sky/indigo/lavender/rose`) or a theme role (`accent/info/success/warning/danger`). Missing or unknown names use defaults. Filtering keeps slice and legend colors aligned. See the [component contract](../../../packages/core/resources/prompts/smart_view.md).

Declare optional constants (`#let tone = teal`) and templates (`#let stat(name, n) = {` followed by `@metric(name, n)` and a standalone `}`) before use at the top level. Call `#stat("Done", 3)` with scalar arguments. Expansion is local to the fence, cannot call another template or execute code and counts toward normal limits. Indentation alone cannot create a view.

`agent_send.items` accepts session attachments and authorized files or pictures. See [agent attachments](15-AGENT-COLLABORATION.md#agent-attachments).
