# Quick presentations: CEPV v1

The goal is quick communication, information exchange and alignment. Read the
relevant minimal `.cep`, query the runtime, choose an existing presentation, and
write one `.cepv` ViewModel. The runtime supplies compact embedded HTML.
Presentations open directly by file path; there is no catalog, navigation or
per-task frontend code. Type-default cards are registered separately once.

The ViewModel is executable: it selects runtime data, maps fields to a reusable
renderer and carries presentation settings and saved layout. `validate
--viewmodel FILE.cepv` evaluates the same queries and bindings as `scene` and
`serve`. Type defaults use separate `.cepv` files containing `InfoCard TYPE`.

## Choose a presentation

| Reader's task | Presentation | Dataset |
| --- | --- | --- |
| Explicit steps or dependencies | `flow` | `nodes`, optional `edges` |
| Ordered events or steps | `timeline` | `items` |
| Compare properties | `table` | `rows` |
| Inspect a record | `card` | `records` |
| Locate places spatially | `map` | `places` |
| Directed relationships | `graph` | `nodes`, optional `edges` |
| Explore relationships | `star-map` | `nodes`, optional `edges`, `groups` |

Use one focused view. Surrounding conversation carries the main explanation.
Selection reveals detail. Arrows need explicit meaning; ordering alone does not
establish causality. Dates, chapter numbers and step labels retain their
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

The compiler automatically selects identities, mapped fields, configured
reference fields and renderer defaults. Add extra fields with `fields: [...]`.
Table/card selectors can retrieve complete bounded records when fields are
omitted. Use `rows.fields` for a deliberate table projection.

`locale`, `caption`, `compact`, `showTitle` are optional root properties.
Other [renderer options](views.md) go in an `options` mapping. For a flow with
reference links, set `options.referenceFields: [next]`; the compiler includes
those fields in its query. Do not declare both a shorthand and its equivalent
option. Optional metadata: `title`, `audience`, `purpose`. Use `audience` and
`purpose` to retain who the explanation is for and what question it answers;
they do not create extra page framing.

For meaningful flow connections, bind `edges` to `from: relations` and keep each
relation's `label` and `summary` in `.cep`. The compiler infers both fields; optional
`edgeSummaryField`, `edgeDetailFields` and `edgeLinkField` map arbitrary properties.
Hover previews a connection; click selects it and opens details. Reference-derived
arrows have no visible label unless `options.referenceLabels` explicitly supplies
one. A shared field name such as `next` usually adds no information.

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

The printed URL opens the ViewModel. Select another with
`/present.html?project=.&viewmodel=answer.cepv` (URL-encode values).
Use it as an iframe source; the runtime-owned shell permits cross-origin
embedding and fills the host container. Project authorization still scopes files
and queries. `--presentation` also accepts ViewModels.

ViewModel paths are relative to the selected project root, including when the
project uses a `cepheus/` knowledge directory. Put automatically discovered
`InfoCard` defaults inside that directory when it exists; otherwise discovery
covers the project. `.cepignore` applies to default-card discovery, while an
explicitly requested ViewModel remains addressable.

Compact mode defaults to true: no site framing or exploration toolbar.
Timeline detail expands/collapses on selection; flow shows titles and reveals a
selected node's summary, mapped details and source links in a popup beside it.
Click outside, click the node again, Close or Escape to dismiss. The popup follows
pan/zoom and stays within the embed. `compact:false` restores exploration controls.
The title stays invisible unless `showTitle: true`. A short caption is optional.

References are interactive automatically: hover or Tab-focus a name for a tooltip;
click to pin it; an outside click, Close or Escape dismisses it. The close button
appears only while pinned. Inspection preserves the current selection. The runtime resolves its type
and queries the project-wide `InfoCard TYPE` default on demand. Individual
ViewModels need no card declarations, hover handlers or preload queries.
See [registration](views.md#automatic-reference-info).

The SDK refreshes every 2.5 seconds, including `.cepv` edits. Each scene uses one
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
