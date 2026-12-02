# Advanced HTML composition

Use this when the user needs custom UI composition beyond the reusable
presentations. The default communication workflow is one `.cepv` ViewModel in
CEP syntax; JSON ViewModels remain a compatibility option. See
[ViewModels](presentations.md).

# HTML presentations: authoring context and v1 format

## Composition and runtime data

A presentation is an individual HTML file placed anywhere within a Cepheus
project. It composes models, a view model and views into the explanation or
interaction the reader needs. Open it by file path through the presentation
server. There is no catalog page, shared navigation or registration step.

| Part | Responsibility in v1 |
| --- | --- |
| Model | The selected project's `.cep` facts compiled by the Cepheus runtime |
| View model | The embedded spec's `data` section: queries and projections that prepare datasets from that runtime model |
| Scene | The runtime's evaluated view-model outputs and publication metadata |
| View | A renderer receiving those datasets and local interaction context |
| Presentation | HTML/CSS composing view mounts, dataset bindings, explanation and interaction |

The server refreshes the model once, evaluates the view model against that
publication, and supplies a scene. The browser SDK pulls that scene from the
Cepheus runtime and passes the appropriate datasets to each view. The model is
selected with the server/CLI/MCP project scope; HTML does not embed model records
or create a separate data store. Multiple scattered HTML files can use the same
runtime model with different view models and views.

## Design for a reader

Start with the question the reader needs answered and what they should be able
to understand or decide afterwards. Infer audience and depth from the request;
ask only if the distinction materially changes the presentation. The manifest's
optional `audience` and `purpose` fields preserve that context for later agents.

Choose a useful information structure before styling:

| Reader's task | Useful starting structure |
| --- | --- |
| Understand an idea | Main explanation, one visual example, optional detail |
| Compare choices | Comparable criteria in a table, tradeoffs, decision context |
| Explore relationships | Graph with an explanation of edges and a selected-item detail panel |
| Follow a process | Ordered stages, current focus, inputs/outputs and exceptions |
| Review status | A few meaningful measures, changes, blockers and next actions |
| Receive a guided explanation | Short sections or steps; preserve a route back after exploration |

These are choices, not mandatory templates. A presentation can be an ordinary
scrolling HTML article, an interactive canvas, a report, a walkthrough, or a mix.
Avoid turning simple explanations into dashboards or putting every fact into a
node. A graph is useful only when the relationships help answer the question.

For page-level craft — typography, infographic composition, charts, diagrams,
accessibility, print and the pre-delivery render check — read
[presentation craft](presentation-craft.md).

Lead with the main idea in human language. Group related information, use a clear
reading order, and place explanations near their visuals. Prefer a small useful
overview with selection or drill-down over showing every property at once.
Labels should identify actual entities and units. Explain what edge direction,
color, position or size means when it encodes information. Decorative proximity
must not imply a model relationship. Groups are memberships, not pairwise edges.

Keep important facts in `.cep`. HTML may explain implications or provide
narration, but mark inference and uncertainty rather than quietly adding facts.
Do not copy queried records into hardcoded HTML/JavaScript arrays. Bind the model
through datasets; content updates then change the presentation without rewriting
the page. Query observed schema first when choosing fields or visual mappings.
Treat absent, null, and empty values deliberately; missing relationship scores
must not become zero or invented labels.

Make the page readable at narrow and desktop widths. Use semantic HTML, visible
focus, keyboard-accessible controls, adequate contrast and meaningful empty/error
states. Honor reduced motion for added animation. Support long labels. Keep
implementation metadata out of the main reading flow; show stale/partial data
where it changes the reader's interpretation. A screenshot alone cannot validate
interaction, selection, navigation, or freshness.

## Compose a flow and a timeline

Use a flow overview to explain explicit transitions or a small number of stages.
Use a timeline to read the underlying events in order, and a detail view to show
the selected event's context and evidence. Start with a bounded question; choose
only the records needed for that explanation. Views can be synchronized through
the shared selection context.

Stage summaries are editorial organization. Label them as such and ground their
membership in references to model records. A flow arrow must have a declared
meaning; chronological succession alone does not establish causality. A timeline
can use dates, chapters or step labels. Preserve that distinction and explain
that evenly spaced cards do not encode elapsed time.

`builtin:flow` and `builtin:timeline` accept configurable data roles and field
names; they are not tied to any example domain. The standalone HTML examples in
`examples/presentation-patterns/` bind English workflow fields. The novel's
`曹操平定河北.cepv` now uses a single compact timeline; use that
ViewModel-first path for normal communication. See the [binding options](views.md).

## Files and responsibility

- `*.cep`: facts, relationships, properties.
- `*.cepv`: the normal single-presentation ViewModel with queries, field mappings and saved presentation state; separate `InfoCard` files register type defaults.
- `*.html`: ordinary HTML/CSS composing the model, inline view model and views; `.presentation.html` is an optional naming convention.
- `*.view.js`: optional reusable ES module that renders supplied scene data.
- Scene: runtime JSON derived from the spec at one published model revision.

The inline view model is declared in the HTML spec's `data` section. It queries
the runtime model; views receive its evaluated scene data and render it. The
`views` section binds aliases to view-model outputs. Browser page code can react
to selection or the supplied scene. No frontend build tool, component framework,
or vendor SDK is required.

Presentations and view JavaScript are trusted project-authored active web content,
not a sandbox. The presentation compiler never executes them. Keep untrusted text out of
`innerHTML`; use text nodes. Project asset URLs are scoped by the HTTP server.

## Embedded spec

Include exactly one script with quoted `type="application/cepheus+json"`:

```html
<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>People and their relationships</title>
<main>
  <h1>People and their relationships</h1>
  <p>Select a person to inspect their declared properties.</p>
  <section id="network" aria-label="Relationship graph"></section>
  <aside id="detail" aria-label="Selected person"></aside>
  <p data-cepheus-status role="status">Loading model…</p>
</main>
<script type="application/cepheus+json">
{
  "format": "cepheus.presentation",
  "version": 1,
  "id": "people-overview",
  "title": "People and their relationships",
  "audience": "Readers exploring the project",
  "purpose": "Understand the declared connections and inspect people",
  "data": {
    "people": {
      "query": {"from":"objects","select":["$id","$type","简介"]},
      "limit": 200
    },
    "connections": {
      "query": {"from":"relations","select":["$source","$target","身份"]}
    }
  },
  "views": [
    {"id":"graph","element":"network","module":"builtin:graph",
     "data":{"nodes":"people","edges":"connections"}},
    {"id":"card","element":"detail","module":"builtin:card",
     "data":{"records":"people"}}
  ]
}
</script>
<script type="module">
  import { connect } from '/cepheus/client.js';
  const presentation = await connect();
</script>
</html>
```

Add page CSS appropriate to the reader; this minimal example defines the contract,
not a prescribed visual style. A runnable composed example ships in `examples/三国`.

The [JSON schema](presentation.schema.json) describes the embedded spec, not the
entire HTML. Root fields: required `format`, `version`, `id`, `title`, `data`,
`views`; optional `audience`, `purpose`. Unknown fields are rejected in v1.

`data` is the inline view model: it maps output dataset names to `{query, limit?}`.
Queries execute against the selected Cepheus runtime model using its query syntax,
including filters, projections, sorting and counts. Default and maximum dataset
limit is 200. Each dataset is one bounded result, not automatic pagination.
`truncated`/`coverage` remain visible; narrow selection for a presentation rather
than silently treating a sample as the full model. At most 16 datasets.

Each view mount has required `id`, `element` (a unique DOM ID), `module`, `data`
(alias → dataset name), and optional `options` object. Names for datasets, view
IDs, elements and aliases match `[A-Za-z][A-Za-z0-9_-]{0,63}`. At most 32 mounts.
Every binding must reference a declared dataset. `data:{}` and `views:[]` are
valid for ordinary HTML pages. JSON inside script text must escape literal
`</script>` as `\u003c/script>` so it cannot terminate the HTML script element.

Built-ins: `builtin:graph` takes aliases `nodes`, `edges`; `builtin:kanban`
takes `items` and optional `statuses`; `builtin:table` takes `rows`;
`builtin:card` takes `records`. Custom `module` paths are relative to the
HTML file, e.g. `views/summary.view.js`, and stay within the selected project.
The SDK is served at `/cepheus/client.js`. It locates the current presentation
from its `/p/<project-token>/<path>` URL; use explicit `connect({presentation,
project})` only when composing another host page.

`builtin:star-map` accepts `nodes`, `edges`, and optional `groups`, or multiple
input aliases configured through its options. It ports the original star-map
explorer into the same scene contract. See [view options](views.md#star-map) for
search, selection, labeled links, explicit reference mappings and coverage rules.

`builtin:kanban` accepts `items` and optional `statuses`. Column definitions,
status maps and rule expressions live in `options`; see
[Kanban](views.md#kanban) for the precedence and expression grammar.

## Evaluation and revision

`cepheus scene --presentation FILE`, `cepheus_scene`, and `GET /api/scene` evaluate
the same contract. One model refresh precedes all dataset queries, which then run
synchronously against the same publication. Scene JSON has `format:"cepheus.scene"`,
`version:1`, `project`, `presentation`, `model`, `datasets`, and `views`.
`presentation.revision` is the document's SHA-256 hash. `model` contains session,
revision, index state, staleness, and diagnostic count. Each view includes a
server-resolved `moduleUrl`; the authored `module` remains in the scene.

The SDK polls every 2.5 seconds, updates views on a changed model/spec state, and
retains the last display on transport/evaluation failure. It displays stale and
partial status in `[data-cepheus-status]`. Include that status element. Use
`connect({pollInterval:0})` and the returned `refresh()` for manual updates. After
editing HTML structure or custom JS/CSS, reload the browser. Views with a changed
spec are remounted, but the SDK does not rewrite the HTML document.

There are no persisted historical snapshots. Session plus revision identifies
the resident publication; a new process has a different session. Spec hash and
model revision are separate identities. Scene execution is bounded to 2 seconds,
1 MiB total, and normal per-query bounds. An invalid initial model cannot supply
queried data. `requireFresh` rejects stale model data when requested.

## Run and check

```sh
cepheus validate --root /path/to/project --presentation overview.presentation.html
cepheus scene --root /path/to/project --presentation overview.presentation.html
cepheus serve --root /path/to/project --presentation overview.presentation.html
```

The server prints its local URL after binding. `--presentation` makes `/` open
that HTML file. Other HTML files are available directly at their project-scoped
URLs, including files in nested directories with ordinary `.html` names; no index
or navigation page is generated. Project-scoped URLs preserve relative HTML assets
and module imports. A presentation is a served web document; opening via `file://` cannot
evaluate live model data. Server validation checks the spec, bindings, project
paths and queries; it does not execute HTML or prove custom JS renders correctly.
Run the visual and interaction check in
[presentation craft](presentation-craft.md#verify-before-delivering) before
delivering.
