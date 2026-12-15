# Quick presentations: CEPV v1

The goal is quick communication, information exchange and alignment. Read the
relevant minimal `.cep`, query the runtime, choose an existing presentation, and
write one `.cepv` ViewModel. The runtime supplies compact embedded HTML.
Presentations open directly by file path; they need no navigation or per-task
frontend code. The project home's model browser lists every discovered
`.cepv`. Type-default cards are registered separately once.

The ViewModel is executable: it selects runtime data, maps fields to a reusable
renderer and carries presentation settings and saved layout. `validate
--viewmodel FILE.cepv` evaluates the same queries and bindings as `scene` and
`serve`. Type defaults use separate `.cepv` files containing `InfoCard TYPE`.

## Choose a presentation

### Reusable view templates

Start from the decision the reader is making. These ten `.cepv` files all work against the same five release items, so you can try a different question without changing the facts. Copy an individual file and replace its selectors and field names with those in the project. [Sample facts](../templates/views/release.cep) · [中文选型指南](../templates/views/README.md)

| Reader’s situation | Template | What the reader sees and can verify |
| --- | --- | --- |
| Review an approval gate with the teams who own it. Where does failed verification go? | [Responsibility swimlanes](../templates/views/swimlanes.cepv) · `flow` | Steps occupy owner lanes. Select verification to see the labeled route to publication and the dashed rework route back to the build. Map `group`, `relations` and any `exceptionRelations` labels. |
| Review a team boundary. Which steps does QA hand to Operations? | [Team handoffs](../templates/views/handoffs.cepv) · `graph` | Ribbons run from sending to receiving groups. Their width counts distinct directed step pairs. Select the QA → Operations ribbon to see the verification and publication records behind it. Bind `group` and directed links. |
| Assess a change to one step. What links to it and what can be reached downstream? | [Dependency trace](../templates/views/dependencies.cepv) · `graph` | A focused object sits between its incoming and outgoing neighbors. Follow a neighbor or open **Details** to inspect the shortest downstream distance in the loaded graph. Monitoring is two hops from verification in the sample. |
| Audit a list of interfaces. Does A have a direct connection to B? | [Relationship matrix](../templates/views/matrix.cepv) · `graph` | Rows are sources and columns are targets. Open a marked cell for its relationship label or follow its target. An empty cell means the selected data contains no direct edge for that pair. |
| Coordinate release or testing windows. When do tasks overlap? | [Gantt schedule](../templates/views/schedule.cepv) · `gantt` | Bars share a date axis. Filter by owner and select a task for its interval and any explicitly linked predecessors and successors. Bind `date` and optionally `end`, `group` and `relations`. |
| Run a stand-up. What is waiting for review and who owns the queue? | [Status and owner board](../templates/views/board.cepv) · `kanban` | Status columns show cards and counts. Switch to owner lanes to see both publication and monitoring under Operations. Bind `status` and `assignee`. Due dates and work-in-progress limits appear when configured. |
| Prepare for a specific day. Which deliverables or reviews are scheduled? | [Milestone calendar](../templates/views/agenda.cepv) · `timeline` | Days with events are marked. Choose 10 February to find the publication entry and expand it for the bound details. A `date` containing a period label remains selectable as that period. |
| Compare two records during a review. Which settings or responsibilities differ? | [Record dossier](../templates/views/dossier.cepv) · `card` | Search the index, put two records side by side and select **Differences only**. Each row compares one `details` field, including nested values and references. |
| Explain a percentage and show what was counted. How much of the plan belongs to Operations? | [Composition report](../templates/views/composition.cepv) · `infographic` | The ranking shows Operations has 2 of 5 items (40%). With `group` and `options.breakdownField`, select Operations × Planned to see the two records behind that cell. |
| Introduce a model to a new team member. Where does each object belong? | [Cluster atlas](../templates/views/atlas.cepv) · `star-map` | The index highlights members of the bound `clusterField`. Select the publication step to see its direct connections to verification and monitoring. |
| Explain how the systems fit together. Which layer does each part sit in, and what does an arrow claim? | [Architecture map](../templates/views/architecture.cepv) · `diagram` | Typed component cards sit inside dashed boundaries, the declared main path is emphasised and asynchronous sampling stays dashed. Selecting a card traces what it can reach. Bind `kind`/`role`, `Connection` edges and `关系` boundaries; see [diagrams.md](diagrams.md). |

Use Home for finding and editing the underlying facts. For a geographic question, bind `places` with latitude and longitude to `map`.

**Discourage lazy defaults (`table` and `kanban`):**
- Do not use `table` as a fallback dump for comparisons, processes, or structured decisions — use it only when the reader genuinely wants to search, sort, or scan many uniform rows.
- Do not use `kanban` just because records carry a category or phase field — use it only when records genuinely represent work-in-progress queues by status or owner.

**Custom view modules (`*.view.js`) in `.cepv`:**
When built-in views would flatten or distort the question (e.g., 2×2 tradeoff matrix, before/after diff, waterfall, funnel, multi-dimension comparison, or a domain-specific annotated diagram), build a reusable `*.view.js` module following [views.md](views.md) and reference it directly from a `.cepv` ViewModel:

```cep
ViewModel TradeoffMatrix
  presentation: views/tradeoff.view.js
  items:
    type: Option
    fields: [impact, effort, summary]
```

This keeps the clean `Model (.cep) → ViewModel (.cepv) → View (*.view.js)` separation, requires no custom HTML page, and automatically inherits Cepheus navigation, themes (`--cp-*`), and `InfoCard` hover.

Use one focused view. Discuss options with the user before authoring when multiple views fit or a custom view is warranted. Surrounding conversation carries the main explanation.
Selection reveals detail. Arrows need explicit meaning ([flow edge
meaning](#flow-edge-meaning)); ordering alone does not establish causality.
Dates, chapter numbers and step labels retain their
precision; equally spaced timeline cards do not measure elapsed time.

## Write one .cepv

`.cepv` uses the existing CEP syntax: consistent indentation, mappings, lists, comments,
quoted strings, multiline text and optional `@ID` references. Exactly one
`ViewModel NAME` declaration is required in a renderable file. Its name supplies
the default title. Separate default-card files contain one or more `InfoCard TYPE`
declarations and are not renderable ViewModels. Both are parsed separately from
`.cep` facts and do not affect model publication.

```cep
ViewModel Answer
  presentation: timeline
  items:
    type: Step
    sort: order
    limit: 20
  label: label
  summary: summary
  date: start
  details: [output]
```

Each dataset selector accepts `ids`, `type`, `from`, `where`, `sort`, `fields`
and `limit`. `from` defaults to `objects`, except `edges` uses `relations` and
`groups` uses `groups`. `ids: [brief, @review]` selects objects/groups by ID
(maximum 100); `ids: []` selects nothing. `where` uses the existing runtime
filter syntax and combines with `ids`. An `ids` list sets membership, not display
order; use `sort` for ordering. Selectors and mappings refer to model fields,
not copied record values. Examples use two spaces per level. Quote query operator
keys such as `"$gte"` and nonnumeric text beginning with a digit, such as `"3d"`.

`sort: order` means ascending. Lists sort by successive ascending fields;
an indented mapping supports directions `1` and `-1`. A stable ID tiebreaker is
added when a selector sort has room within the runtime's four-field limit.

| Shorthand | Renderer option |
| --- | --- |
| `label`, `summary` | `labelField`, `summaryField` |
| `date`, `end`, `order` | `dateField`, `endField`, `orderField` |
| `group`, `links` | `groupField`, `linkField` |
| `details` | `detailFields`; list of names or mapping from field to display label |
| `latitude`, `longitude` | `latitudeField`, `longitudeField`; numeric WGS84 coordinates |
| `note`, `sources` | `noteField`, `sourceField`; location uncertainty and evidence for maps |
| `status`, `progress`, `due` | `statusField`, `progressField`, `dueField`; kanban card state, progress and deadline |
| `assignee`, `priority`, `tags` | `assigneeField`, `priorityField`, `tagField`; kanban card metadata |

The compiler automatically selects identities, mapped fields, configured
reference fields and renderer defaults. Add extra fields with `fields: [...]`.
A table uses the runtime’s default identity columns when `rows.fields` is omitted.
Use `rows.fields` to choose its columns and `details` to choose the fields in a dossier.
A query with an explicit `select` keeps that projection.

`locale`, `caption`, `compact`, `showTitle` are optional root properties.
Other [renderer options](views.md) go in an `options` mapping. For `table`,
`rows.limit` is the first page and the table continues loading that query as the
reader scrolls, so set a page size (50–200) instead of the whole result set;
`caption` becomes the line under its toolbar. Optional metadata:
`title`, `audience`, `purpose`. Use `audience` and `purpose` to retain who the
explanation is for and what question it answers; they do not create extra page
framing.

### Local declarations

A `.cepv` may declare facts above its ViewModel. They compile with the
presentation and join the model for this scene only: they never publish, and
`query`, the CLI and other presentations never see them.

```cep
概念 草稿想法
  说明: 只这张图读的头脑风暴
  关系
    @共鸣
      label: 启发了
      summary: 还没定

ViewModel 草稿板
  presentation: flow
  nodes:
    type: 概念
  edges:
    from: relations
```

Local declarations use `.cep` syntax and may reference model identities. A local
identity may not reuse one the model already owns: the scene fails with
`INVALID_PRESENTATION` rather than let one ID mean two things. A model with
unpublished changes also fails the scene, as `MODEL_NOT_CURRENT`. Use this layer
for a sketch or a what-if, and promote anything that earns acceptance into `.cep`.
`validate` does not compile `.cepv` files, so check a local declaration with
`scene`.

### Reference edges

A reference field becomes an edge when it is listed once in `options.relations`.
The field name is the label, so a relation is named only in `.cep`:

```cep
ViewModel Answer
  presentation: flow
  nodes:
    type: 符
  options:
    relations: [派生自, 使用, 涉及]
    relationOverrides:
      涉及:
        label: 引用
        summary: 涉及说明
```

`relationOverrides` holds only the exceptions. A string renames the display
(`涉及: 引用`), `label: ""` hides the label, and a mapping may bind `summary`,
`details` and `links` to source-record fields so a click can show the
explanation. A field listed in `relations` must be a property of the selected
type: `validate` fails with the nearest candidate on a misspelling, rejects an
override for a field missing from `relations`, rejects a label equal to the
field name, and rejects mixing `relations` with `referenceFields`.

For connections that assert their own labels and explanations, bind `edges` to
`from: relations` and keep each relation's `label` and `summary` in `.cep`. The
compiler infers both fields; optional `edgeSummaryField`, `edgeDetailFields` and
`edgeLinkField` map arbitrary properties.

`options.relations` reads a node field holding a reference or a list of them, so
the field name can label the edge. A mapping container such as `关系` is not such
a field: it reaches the flow only through `edges: from: relations`, and listing it
under `options.relations` draws no edge.

`options.referenceFields` with `referenceLabels` is the earlier form. It draws
the same arrows but stays unlabelled unless a label is supplied, cannot bind
explanations, and is deprecated.

### Flow edge meaning

Edges carry domain meaning; the renderer only draws them.

1. Each edge reads as ORIGIN + specific relation + TARGET, and traces back to
   the source fact that asserts it.
2. `.cep` owns relation semantics. A ViewModel selects, binds and may restate the
   same relation in display language, but it never introduces or alters one.
3. Never use 引用 / 涉及 / 关系 / `next` as a catch-all for different meanings.
   Keep 引用 only where citation is itself the modelled fact.
4. Arrow direction follows the relation verb. Generates, depends-on, source,
   calls and temporal order stay distinct and are never merged; an unresolved
   source is not guessed.
5. Passing `validate` is not acceptance. Acceptance walks every edge for meaning,
   direction and source, then inspects the rendered view. One generic label
   standing over distinct relations is a defect, not a style choice.

## Kanban

`presentation: kanban` reads `items` as cards and places each card in a status
column. It is a read-only view: it never writes status, progress or order back to
the model. `statuses` is an optional catalog dataset whose records supply column
IDs, labels, order, WIP limits, colors and descriptions; map those through
`columnLabelField`, `columnOrderField`, `columnLimitField`, `columnColorField`
and `columnSummaryField` (defaults `label`, `order`, `wipLimit`, `color`,
`description`).

A ViewModel can also bind `assignee`, `priority` and `tags`; the board renders
an owner avatar, a priority pill and tag chips. `options.badgeFields` adds up to
eight extra `{field,label}` or field-name pills. The header carries the scene
title, purpose and counts; search, priority/owner filters, lane collapse and a
view-local sort control are part of the board. Bindings remain read-only.

`options.columns` is a **mapping keyed by column ID**. CEP list items are scalars,
so a YAML-style list of column mappings is not valid CEP:

```cep
ViewModel 任务看板
  presentation: kanban
  items:
    type: Task
    sort: order
  statuses:
    type: 状态
    sort: order
  status: status
  progress: progress
  assignee: assignee
  priority: priority
  tags: tags
  label: label
  summary: summary
  due: due
  options:
    columns:
      todo:
        values: [0, "待办"]
      doing:
        when: "progress > 0 && progress < 100"
        wipLimit: 2
      done:
        when: "progress >= 100"
    statusMap:
      待办: todo
```

A card resolves to a column in this order:

1. A status reference or raw value equal to a column ID.
2. `statusMap`, matching a reference ID first and then display text.
3. A column's `values`, comparing scalars or lists exactly.
4. A raw value equal to a column label.
5. The first column whose `when` expression is true, in column order.
6. `defaultColumn`, a column with `default: true`, then `unmappedColumn`.
7. When no columns are declared, unique card status values become columns; if no
   status field exists, the board falls back to one All column.

`inferColumns: true` adds undeclared status values as columns. `showUnmapped`
keeps an explicit Unmapped column. `statusMap` is a mapping from original status
values to column IDs (`待办: todo`). Column `values` accept inline lists such as
`[0, "待办"]` or indented scalar lists.

`when` uses a small, side-effect-free expression language; the runtime and view
never call `eval` or `new Function`. It supports `&&`, `||`, `!` (also `and`,
`or`, `not`), `==`, `!=`, `>`, `<`, `>=`, `<=`, `in` / `not in`, arithmetic
`+ - * / %`, parentheses, numbers, strings, booleans, null, array literals,
`$id` / `$type`, and the functions `empty()`, `missing()`, `contains()`,
`startsWith()`, `endsWith()`, `length()` and `field("a field with spaces")`.
Expressions are limited to 512 characters, 256 tokens and 32 nesting levels.
`values` and `statusMap` still cover ordinary mappings; use `when` only when the
state genuinely depends on more than one field.

`progress` is a 0–100 reading by default; `progressMax` rescales it. WIP limits
mark a column over capacity without hiding cards. `reverse` reverses column order,
`showProgress: false` hides bars, `compact` hides the exploration toolbar and
`locale` selects Chinese or English control labels.

`validate` checks option shape and expression syntax. `scene` additionally checks
column references, mappings, default/unmapped columns, field names and expression
fields against the bound items type. A status catalog above 32 columns is
rejected. The runnable example is `examples/kanban/任务看板.cepv`.

## Saved layout

`.cepv` contains the ViewModel plus presentation configuration and saved state.
Flow presentations accept an optional root `layout` mapping:

```cep
ViewModel Workflow
  presentation: flow
  nodes:
    type: Step
  label: label
  layout:
    positions:
      evidence:
        x: 310
        y: -160
```

Keys identify flow items (`$id`, or the configured `idField`), never their array
index or display label. Coordinates are in canvas space, independent of zoom.
Overrides apply before the initial fit; items without one use automatic layout.
Filtering and model updates retain overrides; newly loaded items use automatic
placement. An override may remain for an item temporarily outside the query.

In a runtime-served `.cepv`, dragging saves on release without selecting the node
or opening details; starting a drag dismisses any open node popup. Clicking a
node still opens its details. A small marker identifies
a custom position. Hovering the marker immediately shows **Clear custom position**;
clicking it clears only that override without selecting the node. Keyboard focus
shows the same tooltip. Selecting the node shows x/y and **Reset position** in its
popup. **Auto-arrange** clears every override, including hidden items, and fits
the automatic layout. `options.draggable: false` disables drag editing.
JSON/HTML presentations remain read-only through this layout editor.

Preserve `layout` when an Agent edits queries, mappings or explanatory metadata.
The runtime writes only this section, preserving other authored text and using
the presentation file revision to reject stale writes. Layout edits change the
presentation revision, not the compiled knowledge revision, and do not reset the
viewport. Save failures remain visibly unsaved and can be retried.

The browser SDK exposes `context.updateLayout({positions:{ID:{x,y}}})`,
`context.updateLayout({positions:{ID:null}})` and
`context.updateLayout({clear:true})`. These use `POST /api/layout` with
`presentation`, `expectedRevision` and an optional `project` URL parameter.
The response contains the saved `layout` and new file `revision`; conflicts
return HTTP 409. Positions must have finite x/y within +/-1,000,000, with at most
4,096 stored overrides and 200 per patch.

## Explicit queries when needed

Replace a dataset's selector shorthand with `query` for a full runtime query.
It may also have `limit`. An omitted `select` is inferred for flow/timeline/
graph inputs; an explicit `select` is authoritative. Aggregates are preserved.

```cep
ViewModel RecentSteps
  presentation: timeline
  items:
    query:
      from: objects
      type: Step
      where:
        order:
          "$gte": 2
      sort:
        order: -1
  label: label
  summary: summary
```

Advanced `data` aliases can use the existing `{query, limit?}` dataset contract
with `options.itemAliases` / `nodeAliases`, etc. Declare explicit projections
there. JSON ViewModels (`cepheus.viewmodel`, version 1) remain supported with the
[JSON schema](viewmodel.schema.json); new authoring defaults to `.cepv`.

## Run, embed and check

```sh
cepheus validate --root /path/to/project --viewmodel answer.cepv
cepheus scene --root /path/to/project --viewmodel answer.cepv
cepheus serve --root /path/to/project --viewmodel answer.cepv
```

The printed URL opens the ViewModel. Clean routes are `/` (Project Home),
`/views` (View library), and `/<name>/cepv` for
any `.cepv` ViewModel (using the filename without `.cepv`, or `/<dir>/<name>/cepv`
when multiple folders share the same filename; append `?p=<project>` only for a
non-default sub-project). `/api/presentations` and `cepheus_presentations`
return each ViewModel's `url` directly. Legacy `/present.html?viewmodel=…`
remains supported. An invalid ViewModel stays listed with its reason, and
`InfoCard` registrations are omitted. Index discovery follows `.cepignore` and
the `cepheus/` knowledge directory. Use `/<name>/cepv` or `/present.html` as an
iframe source; the runtime-owned shell permits cross-origin embedding and fills
the host container. Project authorization still scopes files and queries.
`--presentation` also accepts ViewModels.

ViewModel paths are relative to the selected project root, including when the
project uses a `cepheus/` knowledge directory. Put automatically discovered
`InfoCard` defaults inside that directory when it exists; otherwise discovery
covers the project. `.cepignore` applies to default-card discovery, while an
explicitly requested ViewModel remains addressable.

Compact mode defaults to true: no site framing or exploration toolbar.
Timeline detail expands/collapses on selection; flow shows titles and reveals a
selected node's category, summary, mapped details and source links in a popup beside it.
Click outside, click the node again, Close or Escape to dismiss. The popup follows
pan/zoom and stays within the embed. `compact:false` restores exploration controls.
The title stays invisible unless `showTitle: true`. A short caption is optional.

References are interactive automatically: hover or Tab-focus a name for a tooltip;
click to pin it; an outside click, Close or Escape dismisses it. The close button
appears only while pinned. Inspection preserves the current selection. The runtime resolves its type
and queries the project-wide `InfoCard TYPE` default on demand. Individual
ViewModels need no card declarations, hover handlers or preload queries.
See [registration](views.md#automatic-reference-info).

The SDK auto-refreshes every 2.5 seconds, including `.cep` and `.cepv` edits — do not tell the user to manually refresh or reload the browser. Each scene uses one
model publication; invalid ViewModels do not stale the fact model. Query/transport
errors are shown, and the last successful display is retained. Stale and partial
datasets stay visible. Default/maximum dataset limit is 200, maximum 16 datasets;
scene execution is bounded to 2 seconds and 1 MiB. Narrow queries to the question.

Validate at the intended embed size, including labels, detail, source links,
missing values and coverage. Validation alone does not prove browser rendering.

Examples: `examples/presentation-patterns/flow.cepv`, `timeline.cepv`,
`examples/三国演义/赤壁之战.cepv`, `曹操平定河北.cepv`.
For a new renderer or coordinated composition, use [advanced HTML](html-presentations.md)
and the [view contract](views.md); keep that infrastructure reusable.

## Schedule and distribution

Use `presentation: gantt` with `items`, `date` and optionally `end` (inclusive ISO calendar dates, YYYY-MM-DD). An absent end makes a one-day task. Unknown, invalid and reversed ranges stay in the list for inspection. Bind `group` to an owner and `options.relations` to reference fields for the selected task.

Use `presentation: infographic` with `items` and `group`. Each record contributes once to its group's count and share of the loaded query. Without a grouping field the view uses object type. Set `options.breakdownField` for a second category. Select a group or cross-tab cell to see its records, then select a record for its bound `summary` and `details`.
