# Reusable view modules: v1 contract

A view is a browser-native ES module, conventionally `name.view.js`. It transforms
scene data into DOM, SVG, Canvas or another browser rendering surface. Normally,
choose an existing presentation and write one `.cepv` ViewModel; the runtime
owns the HTML mount. Custom HTML composition is an advanced option. ViewModel queries
prepare runtime data for rendering; views receive those evaluated outputs through
the scene. They do not fetch model APIs or keep an independent factual database.

A module is mounted into an element the shell provides, so the runtime chrome stays
around it: nav rail, page actions, theme switching and `InfoCard` hover all belong to
Cepheus. Do not render a replacement nav, header, breadcrumb or theme switch inside
the mount, and do not hide or restyle the host chrome from view CSS; style the
mount's own subtree only.

Export `mount(element, props)`. It may be async. `props` contains:

- `scene`: the complete scene envelope and its model/spec revision identities.
- `data`: view-model output datasets keyed by aliases declared in this mount's bindings.
- `options`: this mount's static presentation options, or `{}`.
- `context`: shared local selection state, `select(identity)`, `subscribe(fn)` and
  `inspect(identity, anchor)` for an explicit reference inspection.

Return `{update(nextProps), dispose()}`. `update` is optional for static views;
data-driven views should implement it. `dispose` releases listeners, timers,
observers, renderer/GPU resources and DOM owned by the mount. Multiple mounts of
the same module must work independently; put instance state inside `mount`.

```js
import { rows, display } from '/cepheus/client.js';

export function mount(element, initial) {
  let props = initial;
  function render() {
    const list = document.createElement('ul');
    for (const record of rows(props.data.items)) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = display(record.$id);
      button.onclick = () => props.context.select({id:record.$id});
      item.append(button);
      list.append(item);
    }
    element.replaceChildren(list);
  }
  render();
  return {
    update(next) { props = next; render(); },
    dispose() { element.replaceChildren(); }
  };
}
```

The matching `.cepv` ViewModel binding is simply:

```cep
ViewModel PeopleList
  presentation: views/list.view.js
  items:
    type: Person
```

(Or, inside an advanced multi-view HTML composition, a mount entry: `{"id":"list","element":"list-panel","module":"views/list.view.js","data":{"items":"people"},"options":{}}`.)

`module` / `presentation` is relative to the `.cepv` (or HTML) file's directory, not the package root.
View CSS may be linked from that HTML, or created inside a mount. Keep CSS scoped
to the view/container or use Shadow DOM when useful. No Svelte, React or bundler
is required for a presentation author. The flow and timeline built-ins are already
compiled from Svelte behind this same scene contract.

## SDK helpers and interactions

`rows(dataset)` converts tabular `columns` and `rows` into objects: metadata keys
retain `$` (`$id`, `$type`, `$source`, `$target`, `$members`); properties use dotted
paths. Use original columns/rows if literal dots in property names would collide.
Count aggregates have `count`, grouped counts have `groups`; they are not tabular
row datasets. `isMissing(value)` detects `{"$missing":true}`. `display(value)`
distinguishes missing (`Unknown`) from null (`Not set`) and formats references.
It returns text, never HTML.

Selection identities are `{id}` for objects/groups or `{source,target}` for
directed edges. Subscribe to coordinate cards and highlights, and unsubscribe on
dispose. `context.selection` holds the current identity. Select only declared
identities; a missing selected record should show an empty state rather than
silently substituting another object. A scene-bound card displays its bound
dataset. Automatic reference info is a separate SDK-managed, bounded runtime
query, configured once by type as described below.

## Automatic reference info

Reference hover is a platform default, shared by every runtime surface and
presentation. One inspector per document routes references to the owning host's
project and context, including nested maps, lists and Shadow DOM. A ViewModel
needs no hover code or extra card data. `connect()` creates the host context
automatically. Additional host surfaces use `createViewContext({project, root})`
once, call `context.refreshReferences(scene)` with publication/locale changes
and `context.dispose()` when removed. Pass `root` when multiple project surfaces
share a document. Views receive that context; they do not create inspectors.

Use `renderValue(element, value)` or `valueParts(value)` for typed values. Custom
DOM reference elements retain `data-cepheus-ref="ID"`. Text that merely includes
an `@` is not a reference. Canvas renderers can use `context.inspect(identity,
anchor)` with their own picked anchor, while sharing the same card service.

The SDK recognizes typed reference values, never plain text that happens to
contain `@`. The built-in timeline, table, card and model browser render reference values
as names. Hover or deliberate Tab focus opens a transient tooltip. Restored or
programmatic focus and polling never open a closed tooltip. Moving away closes
it; moving into it keeps it open. Clicking a reference or the tooltip pins it.
A pinned tooltip stays open when the pointer/focus leaves and ignores other
hover targets. References inside the card can switch its content. Only pinned
cards show the close button. Any outside click, Close or Escape dismisses and
unpins the card; outside controls keep their normal behavior. Entrance/exit use
short CSS opacity/position transitions, disabled for reduced motion.
Inspecting a reference preserves the presentation selection.
Requests happen on demand, with a small cache; open cards follow runtime updates.

Register defaults once in a separate `.cepv` file. If the project has a
`cepheus/` knowledge directory, keep defaults there; otherwise they are discovered
throughout the project. Discovery follows `.cepignore`.

```cep
InfoCard Person
  label: name
  summary: biography
  details:
    affiliation: Affiliation
    occupation: Occupation
  links: sources
```

The declaration ID is the exact model category. One file may register several
types; duplicate defaults for a type are errors. CEPV registrations never enter
the fact model. `details` accepts a field list or field-to-label mapping.
Optional `locale` sets card labels; without it the card follows the locale of the
presentation that opened it, so a card read inside a Chinese view is not labelled
in English. `module` defaults to `builtin:card` and may
name a `.js` renderer relative to the registration file's directory, within the
project, using the standard view contract.

The runtime infers the card projection from these mappings. Unregistered types
receive a bounded generic card that omits large bodies. Missing and stale records
have explicit states. Changing defaults requires no changes to the presentations.
Every object card states its category as a 类型 / Category row before the mapped
details, so a reader can tell a card's type without registering a field for it;
the runtime already selects `$type` for object cards.

Location cards can include a reusable compact map. Register field names once:

```cep
InfoCard Place
  label: name
  summary: description
  map:
    latitude: latitude
    longitude: longitude
    note: positioningNote
    sources: coordinateSources
```

`latitude` and `longitude` are required mappings; `note` and `sources` are optional.
Optional `map.style` chooses `liberty` (default), `positron`, `bright`, `dark`,
`"3d"` or `offline`. Quote `"3d"` in CEP syntax because it begins with a digit.
Every map has one small style selector. The choice is shared by cards in the same
presentation context and survives normal data refreshes; it never changes facts.
The runtime projects these fields and up to 200 located peer records of the same
type from the same publication. The requested record is always included even if
the peer query is truncated. The map shows the requested point and up to four
nearby peers (within 900 km). Explicit coordinates take priority. When missing,
the SDK shows text immediately and asks the runtime to search the name, then
updates the same card asynchronously. Ordinary person cards do not load the map.

The default search is the card label; optional `map.search` names a model field
containing a modern search name, `map.region` a region/context field, and
`map.country` an ISO two-letter country code such as `CN`. Only that name and
region are sent to the configured geocoder. Views do not perform provider queries.
The novel default uses `country: CN`. Each presentation inherits this behavior.

The default provider is [Photon](https://github.com/komoot/photon). Its public
instance permits reasonable use without an availability guarantee. Lookups are
on demand for the opened card, serialized with at least one second between
requests and shared disk caching: matches/ambiguities 30 days, no result one day,
temporary failures one minute. There is no bulk lookup, autocomplete or network
search from ordinary scene polling. Exact unique geographic name matches may
be plotted; same-name/nearby boundary and center records are deduplicated using
their address and extent. Ambiguous or fuzzy matches require narrower context.

Set `CEPHEUS_GEOCODER_URL` to a Photon-compatible `/api/` endpoint without a
software update, or `off` to disable name lookup. `CEPHEUS_GEOCODER_CACHE`
overrides the default per-user Cepheus/geocoding cache directory. HTTP(S) proxy
environment variables are honored. Network errors preserve textual details.

External positions live in a derived `location` dataset and include OpenStreetMap
attribution, source links and the matched address. They never write
`.cep`, change model publication or override explicit model coordinates. Cached
results follow name/context edits; late responses cannot attach an old name's
position to newly edited facts. Unknown or ambiguous places remain unlocated.

The novel example registers both `人物` and `地点` in `默认卡片.cepv`. Place
cards add a 180 px map above category, related chapters and source links. Nine
places currently have model-sourced geographic reference points; the other 131
can resolve by name when their cards are opened. Modern-city reference points are explicitly distinguished from ancient
city sites and territorial boundaries. `地点/定位来源.json` retains source revisions.

For custom renderers, use `renderValue(element, value)` from the browser SDK for
reference-bearing fields; it marks actual `$ref` values for the common inspector.
`valueParts(value)` supplies safe text/reference parts for component frameworks.
No per-view fetch, hover handler or popover implementation is required.
`context.inspect({id}, anchor)` is available for an explicit custom affordance.

The inspector fetches `GET /api/info?id=ID&project=PATH`, which returns a bounded
scene containing `info`, a `records` dataset (plus `places` for mapped cards and
optional cached derived `location`), model publication metadata and
the resolved card view. It uses the same authorized project scope as the parent
presentation. Text is escaped; only HTTP(S) source links are opened as links.
`GET /api/location?id=ID&project=PATH` returns an enriched info scene after a
missing-coordinate name lookup; the same project scope and type registry apply.

`connect({onScene(scene, context) { ... }})` also lets ordinary HTML page code
render counts, headings and prose from scene results, without defining a reusable
view. It returns `{refresh, dispose, context, scene}`. A `cepheus:scene` DOM event
fires after a successful changed scene. Scene error handling accepts `onError`;
the standard status element still reports failures. Do not add a second polling
loop inside each view.

## Built-in modules

| Module | Aliases and fields | Options |
| --- | --- | --- |
| `builtin:graph` | `nodes` with `$id` and optional `edges` with `$source`, `$target`, or node reference fields in `relations` | `graphMode` selects `trace` (default), `matrix` or `handoffs`. Handoffs also require `groupField`. |
| `builtin:star-map` | `nodes`, directed links and optional `groups` with `$members` | `clusterField` groups the atlas and enables its member index. See [Star map](#star-map). |
| `builtin:flow` | `nodes` and directed links | `flowMode: swimlanes` with `groupField` arranges steps by owner. `exceptionRelations` marks authored branch labels. The canvas supports automatic and saved layouts. |
| `builtin:diagram` | `nodes`, optional `groups` with `$members`, directed links | `kindField` types the cards, `groupField` or `关系` groups draw boundaries, `variantField` emphasises the main path. See [Diagram](#diagram). |
| `builtin:relation-map` | `nodes` with an avatar or portrait link, relation links with a label, optional `groups` with `$members` and a colour | `style` picks `avatar` (default) or `minimal` dots; links are coloured by semantic category and faction hulls come from the groups. See [Relation map](#relation-map). |
| `builtin:timeline` | `items` with a mapped date or order | `timelineMode: agenda` opens the date picker and journal. See [Timeline](#timeline). |
| `builtin:gantt` | `items` with `dateField`, optional `endField`, `groupField` and `relations` | Inclusive ISO dates set the bars. Owner filtering and dependency lines use the mapped groups and references. |
| `builtin:infographic` | `items` grouped by `groupField` (defaults to `$type`) | `breakdownField` adds a second category. Selecting a group or cross-tab cell lists its records. |
| `builtin:kanban` | `items`, optional `statuses` with labels, order and work-in-progress limits | `statusField` maps cards to columns. `rowField`, `groupField` or `assigneeField` enables horizontal swimlanes (`boardMode: swimlanes`). `cardColumns` (`"auto"` or `1`–`6`) lays cards out in a multi-column grid inside each column. See [Kanban](#kanban). |
| `builtin:table` | `rows`: any projected table | `labels`: column labels in projection order; `pageSize` 50–200 (default: the dataset's `limit`); `density`: `comfortable` (default) or `compact`; `columnWidths`: per column, in pixels (`320`) or percent (`"24%"`); `searchPlaceholder`; `caption`: the toolbar's explanation line, where the `.cepv` caption arrives |
| `builtin:card` | `records` with `$id` and the fields to inspect | `detailFields` chooses comparison rows. `cardMode: compare` opens two records side by side. `id` sets the initial record and `hideMissing` hides missing fields. |
| `builtin:map` | `places`: `$id`, numeric latitude/longitude and optional label/note/sources | See [Map](#map) |

Select both endpoints of each connection you want to show. The relationship views use explicit edges or mapped references. Group membership determines grouping. Each renderer inherits the reader’s theme from the host. [Template scenarios and examples](presentations.md#reusable-view-templates)

The dependency trace fills its host. The focus record opens a details panel with downstream distances. Narrow hosts stack neighbors vertically. Give an embed a definite height to set its canvas size. The standalone view also offers full screen.

The table keeps the identity column visible during horizontal scrolling when `$id` is its first column. In a standalone object table, selecting the ID opens its record card. Column widths follow the supplied widths or a sample of the projected values. Column labels stay
frozen while the body scrolls, only rows near the viewport exist in the DOM, and
the next page is requested as the reader approaches the end (`pageSize`, with
`$search` and a re-sorted query on demand). Sorting and search run through the
runtime's own query, so a `.cepv` or inline `data` dataset that carries its
evaluated query pages over the whole model instead of one bounded slice. Headers
expose `aria-sort` and sort ascending then descending; Enter applies a search and
Escape clears it. A dataset that arrives without its query cannot page: those
rows render as one bounded page, search and sorting stay hidden, and partial
coverage appears in the caption. The first page comes from the scene, so the
initial paint needs no request; a cursor rejected by a changed model revision
restarts the read from its first page. Search matches identifiers, categories and
property values (field names excluded) within records and never re-orders them; a
word that appears in a long embedded document can still match many rows, so treat
the count as the answer and narrow the box.

### Flow and timeline: common bindings

These built-ins are generic renderers. They have no domain-specific field names
and receive only their bound scene outputs. They use Shadow DOM, work without
images, and ship with the native executable. Presentation authors need no npm,
Svelte setup, CDN or frontend development server.

| Common option | Meaning |
| --- | --- |
| `idField` | String identity; default `$id` |
| `labelField`, `summaryField` | Default `label`, `summary`; a missing label falls back to identity |
| `groupField` | Optional value or reference used for the group selector |
| `title`, `caption` | Heading and nearby explanation of scope/encodings |
| `locale` | `en` by default; `zh` / `zh-CN` supplies Chinese control labels |
| `compact` | ViewModels default to true: economical embed layout, hidden exploration toolbar, selection reveals timeline detail |
| `showTitle` | ViewModel shell shows a small heading only when true; default false |

Multiple bound datasets can be merged through the alias options below.
Overlapping identities merge without an absent projected field erasing a known
value. Missing IDs are omitted with a notice; missing values do not become facts.
Truncated query results remain explicitly partial.

### Flow

`builtin:flow` uses Svelte Flow with Dagre automatic layout. Supply actual steps
and transitions, or an explicitly authored structural overview. It supports
pan, zoom controls, optional minimap, search, grouping, node selection, horizontal
or vertical layout, and fit/reset. The scroll wheel zooms around the pointer by
default, consuming scrolling over the canvas; dragging empty space pans the graph.
In a runtime-served `.cepv`, dragging a node saves its canvas position to the
ViewModel's `layout.positions`. Hovering a custom-position marker immediately
offers Clear custom position; clicking the marker resets only that node without
selecting it. Popup Reset position clears one; Auto-arrange clears all.
See [saved layout](presentations.md#saved-layout).
Graph connections and node deletion remain read-only.

| Option | Meaning |
| --- | --- |
| `nodeAliases`, `edgeAliases` | Default `["nodes"]`, `["edges"]` |
| `sourceField`, `targetField`, `edgeLabelField` | Defaults `$source`, `$target`, `label` |
| `edgeSummaryField`, `edgeDetailFields`, `edgeLinkField` | Edge popup explanation (default `summary`), optional detail mappings and source links; independent of node mappings |
| `relationOverrides` | Exceptions only: rename a relation, `label: ""` to hide it, or bind `summary`, `details` and `links` to source-record fields for click-to-inspect |
| `relations` | Selected node reference fields whose own names label the edges (max 32); replaces `referenceFields` |
| `referenceFields` | Deprecated: selected node fields with actual `$ref` values to draw as links |
| `referenceLabels` | Deprecated with `referenceFields`: optional field-to-meaning mapping; arrows stay unlabelled unless supplied |
| `direction` | `LR` (default), `TB`, or `auto` (choose the better fit for graph bounds and container proportions) |
| `nodeSpacing`, `rankSpacing` | Optional layout gaps in pixels (24–240); defaults reserve room for connector labels |
| `animated` | Default true: flowing edges and smooth viewport/selection feedback; false disables motion |
| `draggable` | Default true for runtime-served CEPV; false disables drag editing |
| `height` | Default canvas height 420px, bounded to 260–1000px |
| `minimap`, `search` | Default true; false omits that control |
| `selectionMembersField` | Optional selected field containing references: selecting a member also highlights this overview node |

The CSS variable `--cepheus-flow-height` overrides canvas height per mount and
can be changed by page media queries. Node labels and summaries use fixed card
sizes. Supply a useful small overview and put long material in detail views.
Compact cards retain connector space; auto layout compares horizontal and vertical
graph bounds rather than squeezing every graph into a row. Motion respects the
system's reduced-motion setting. Selection opens an anchored popup with the object
category as a 类型 / Category row, then the node's summary, `detailFields` and source
links. Object datasets carry `$type` automatically, so neither `fields` nor a card
declaration is needed to show it; the row is omitted when a `groupField` already
shows the same value. References in those details use the shared
info cards. Click outside, click the selected node again, Close or Escape to dismiss.
The popup stays within the canvas during pan/zoom; selection does not refit it.
Lines have a wide hover/click target. Hover highlights a connection and shows its
endpoints and optional relation label. Click a line or label to select the directed
relation and open its explanation, endpoint references, mapped details and links.
Click again, outside, Close or Escape to dismiss; keyboard Enter/Space also selects.
Selection uses `{kind:"edge",source,target}` in the shared view context.
Use explicit model relation `label`/`summary` fields for per-connection meanings.
Keep redundant structural names such as `next` off the canvas; `referenceFields`
alone draws unlabelled arrows. Do not invent causality from ordering.
Edges with unloaded endpoints are omitted and counted. Groups and co-occurrence
never become invented links. Explain what arrows mean: ordering, dependency,
transition and causality are different meanings.

```json
{"id":"process","element":"process","module":"builtin:flow",
 "data":{"nodes":"steps","edges":"transitions"},
 "options":{"labelField":"名称","summaryField":"说明","direction":"auto",
            "caption":"Arrows show declared transitions."}}
```

### Diagram

`builtin:diagram` draws an architecture map: typed component cards, dashed
boundaries around a layer or trust zone, labelled connections and optional path
tracing. Layout is compound Dagre, so a boundary keeps its members together
instead of scattering them across ranks. Reach for it when the reader asks how
the parts fit together, not in what order work happens; [Flow](#flow) orders
steps, a diagram names structure.

| Option | Meaning |
| --- | --- |
| `kindField` | Optional component category, default `kind`. Recognised values: `frontend`, `backend`, `database`, `cloud`, `security`, `messagebus`, `external`, `other`, plus common synonyms (`db`, `queue`, `service`, `web`, `前端`, `数据库`, `消息队列`…). The kind selects the card colour, icon and legend entry; unknown values fall back to `other` |
| `sublabelField` | Second line under the label, default `sublabel`; one short responsibility reads best |
| `tagField` | Optional short badge, default `tag` (environment, tier, owner) |
| `variantField` | Optional connection emphasis, default `variant`: `emphasis` for the main path, `security` for a guarded boundary crossing, `dashed` / `async` for optional or asynchronous traffic, anything else plain |
| `sourceField`, `targetField`, `edgeLabelField` | Defaults `$source`, `$target`, `label`. Keep the label to a verb such as `Upload` or `Read`; an unlabelled edge shows no pill |
| `edgeSummaryField`, `edgeDetailFields`, `edgeLinkField` | Connection popup explanation, detail mappings and source links, as in Flow |
| `groupField` | Membership field that derives boundaries when the model has no `关系` group |
| `groupLabelField`, `groupSummaryField`, `groupKindField` | Defaults `label`, `summary`, `kind`; a `groupKindField` value of `security` draws a trust boundary |
| `direction` | `auto` (default), `LR` or `TB`; `auto` compares both fits and keeps the better one |
| `trace` | `off`, `down` (default) or `up`. The toolbar toggle lights the reachable path from the clicked component and dims everything else |
| `legend`, `search`, `minimap`, `draggable` | Default true, true, false, true. Dragging saves positions through `layout.positions` exactly like Flow; set `draggable` false for read-only embeds |
| `height` | Default canvas height 480px, bounded to 280–1200px; `--cepheus-diagram-height` overrides it per mount |

Cards are fixed size (198×72 compact, 226×100 otherwise) so the map does not
reflow between readings. The legend lists only the kinds and variants actually
on the canvas, so an empty category never appears. Tracing walks declared edges
in the chosen direction and never routes through a boundary it has no edge for.
Connections are orthogonal and never share a route: each gets its own port on the
side it touches, its own lane when several corridors land on the same column, and
its own label slot, so two arrows between the same components stay two lines.
Boundaries are drawn behind the cards, are not selectable and do not open a
popup. Selecting a component reuses the Flow popup: category, summary,
`detailFields` and source links; details and references stay inside the card
system, so long text belongs in a detail view, not on the canvas.

Authoring rules:

1. Components are nouns (a service, store, queue, gateway); steps and tasks
   belong to Flow. One card per component, or the map stops reading as a whole.
2. Group same-layer components so a boundary stays wide rather than tall. A
   cluster that spans several ranks becomes a tall column and pushes unrelated
   cards far apart; move such members into their own boundary or drop the
   boundary and let the labels carry the layer.
3. Draw every arrow from a declared `Connection`. Ordering, ownership or
   co-occurrence never becomes an edge, and an edge whose endpoint is unloaded
   is omitted and counted.
4. Prefer one reading direction per map. Use `emphasis` sparingly, for the path
   the reader should follow first; mark asynchronous or optional traffic
   `dashed` instead of adding a second arrow.
5. Say what an arrow means. `Deploy`, `Read`, `Sample` and `Publish` are
   different claims; a caption that explains the arrow vocabulary belongs in
   `caption`.

```json
{"id":"runtime","element":"runtime","module":"builtin:diagram",
 "data":{"nodes":"components","edges":"links","groups":"zones"},
 "options":{"kindField":"类型","sublabelField":"职责","sourceField":"起点",
            "targetField":"终点","edgeLabelField":"语义","variantField":"方式",
            "direction":"auto","trace":"down",
            "caption":"Arrows are declared connections; dashed edges are asynchronous."}}
```

`skills/cepheus/templates/views/architecture.cepv` is the minimal English
starter, and `examples/架构图` holds a Chinese worked example with boundaries,
a traced path and a dark-theme screenshot in `docs/diagram-preview.png`.

### Relation map

`builtin:relation-map` draws a cast of characters instead of a system: one node
per person, links between them, and a hull around each faction. Use it for
novels, dramas, case files — anything where the interesting structure is who
stands next to whom.

```json
{"id":"cast","element":"cast","module":"builtin:relation-map","options":{
  "style":"avatar","groupField":"阵营","edgeLabelField":"关系",
  "title":"Cast"}}
```

Nodes read `label`, `subtitle`, `summary`, `tags`, `avatar` and `color`, with
Chinese aliases (`名称`, `身份`, `简介`, `标签`, `头像`). Links read `label` for
the pill and are coloured by keyword: romance, hostility, family, friendship,
hierarchy and a few minor categories (`SEMANTIC_CATEGORIES` in
`ui/src/relation-map-data.js`). Groups take `$members` and a `color`; a node
with a `阵营` / `group` / `faction` value joins that group even without a member
list, and gets its colour.

| Option | Default | Effect |
| --- | --- | --- |
| `style` | `avatar` | `minimal` or `dots` drops the portraits for degree-scaled dots |
| `groupField` | `group` / `阵营` / `faction` | Field that assigns a faction |
| `avatarField` | `avatar` / `image` / `头像` | Image URL, absolute path or data URI |
| `edgeLabelField` | `label` / `身份` / `语义类型` | Text of the relationship pill |
| `colorRules` | — | `{keyword: "#hex"}` overrides the semantic palette |
| `draggable` | `true` | `false` locks the layout |
| `locale` | page language | `zh` / `en` for labels and category names |
| `layout.positions` | auto | Saved coordinates, written by dragging |

The toolbar carries faction and category filters, a search box and a style
toggle, and selecting a link pins its details. Dragging a node saves
`layout.positions` into the `.cepv` exactly like `flow` and `diagram`.

### Timeline

`builtin:timeline` uses Flowbite Svelte Timeline for an ordered, text-first reading
sequence. Selecting an item expands configured details and source links. Search
and optional group filtering narrow the visible scope.

| Option | Meaning |
| --- | --- |
| `itemAliases` | Default `["items"]` |
| `orderField` | Optional numeric or text ordering field; missing values sort last, otherwise incoming query order is preserved |
| `reverse` | Reverse the resulting order; default false |
| `dateField`, `endField` | Defaults `start`, `end`; dates and period labels are displayed as supplied |
| `orientation` | `vertical` (default) or horizontally scrollable `horizontal` |
| `detailFields` | Strings or `{field,label}` entries shown for selected items |
| `linkField` | Optional selected field containing one URL or a list of source URLs; only HTTP(S) links are shown |

Card spacing expresses sequence, not elapsed time. A year, approximate period,
chapter or step label stays at that precision; the view does not invent a month,
day, duration or calendar date. Use ISO date strings if sorting dates lexically,
or project a separate numeric order field. A proportional time axis, overlapping
ranges or scheduling needs a different view.

```json
{"id":"sequence","element":"sequence","module":"builtin:timeline",
 "data":{"items":"events"},
 "options":{"labelField":"名称","summaryField":"经过","orderField":"叙事顺序",
            "dateField":"阅读标记","groupField":"所属阶段",
            "detailFields":[{"field":"结果","label":"结果"}],"linkField":"参考链接"}}
```

`--cepheus-timeline-details-display` defaults to `block`. Set it to `none` when a
separate detail panel shows the same information; restore `block` on narrow
screens for inline reading.

For cross-level selection, bind a phase's explicit member references through the
flow's `selectionMembersField`, and the event's phase reference through the
timeline's `groupField`. Selecting an event highlights its overview phase;
selecting a phase highlights its events. This uses supplied references, not a
renderer-inferred grouping. Content updates preserve valid selection; deleting
the selected record clears it. Disposal releases the component and subscription.

### Kanban

`builtin:kanban` is a read-only, horizontally scrollable board. It groups the
bound `items` into status columns. Each card shows label, summary, type, progress,
due date and an expandable detail area; selecting a card reveals configured
details and HTTP(S) links. Search narrows visible cards. The view never writes
status, progress or order back to the model.

| Option | Meaning |
| --- | --- |
| `itemAliases`, `statusAliases` | Defaults `["items"]`, `["statuses"]`; merge additional datasets by role |
| `statusField`, `progressField`, `dueField`, `orderField` | Defaults `status`, `progress`, `due`, `order` |
| `labelField`, `summaryField`, `detailFields`, `linkField` | Same meaning as other built-ins; defaults `label`, `summary` |
| `assigneeField`, `priorityField`, `tagField` | Optional card metadata: owner avatar, priority pill, tags |
| `badgeFields` | Up to 8 strings or `{field,label}` entries; extra card badges |
| `columns` | Mapping keyed by column ID; each value is a string label or an object with `label`, `values`, `when`, `wipLimit`, `color`, `order`, `default`, `description`, `cardColumns` |
| `rowField`, `groupField` | Field used to group cards into horizontal swimlanes (falls back to `assigneeField` when omitted) |
| `rows` | Optional mapping keyed by swimlane ID; each value is a string label or an object with `label`, `values`, `color`, `order`, `collapsed`, `description` |
| `boardMode` | Initial layout: `columns` (default unless `rowField`/`rows` is set), `swimlanes`, or `owners` (alias for swimlanes by `assigneeField`) |
| `unassignedRowLabel` | Label for the fallback swimlane when cards lack a swimlane value |
| `cardColumns` | Card grid columns inside each kanban column: `1` (default vertical stack), `2`–`6` (fixed grid), or `"auto"` (responsive multi-column grid); per-column `columns.<id>.cardColumns` overrides it |
| `statusMap` | Mapping from original status values to column IDs |
| `defaultColumn`, `unmappedColumn` | Fallbacks for unmatched cards; `showUnmapped` keeps the latter visible |
| `inferColumns` | Add undeclared status values as columns; default false |
| `reverse` | Reverse column order; default false |
| `progressMax` | Progress scale denominator; default 100 |
| `showProgress` | Show card progress bars; default true |
| `columnLabelField`, `columnOrderField`, `columnLimitField`, `columnColorField`, `columnSummaryField` | Status catalog mappings; defaults `label`, `order`, `wipLimit`, `color`, `description` |
| `showHeader`, `showStats`, `showFilters`, `collapsible` | Board title/search strip, summary counts, priority and owner filters, collapsible lanes; all default true |
| `title`, `purpose`, `searchPlaceholder` | Visible board identity and search wording |
| `sort` | Initial card order: `order` (default), `due`, `progress` or `label`; the toolbar can override it |
| `compact` | Tight chrome and dense cards; the identity/search strip stays visible |
| `locale` | `en` by default; `zh` / `zh-CN` for Chinese control labels |

Columns use the reader’s categorical palette. An existing `color` value supplies a hue family, so a warning or success column keeps its meaning when the reader switches themes.

`columns` is a mapping, not a list: CEP list items are scalars, so write
`columns:` then `todo:` and its definition. A column's `values` may be a scalar
or a list of scalars, written inline (`[0, "待办"]`) or as an indented list.
`wipLimit` marks a column over capacity; cards stay visible and the count is
labelled.

Cards resolve in this order:

1. A status reference or raw value equal to a column ID.
2. `statusMap`, matching a reference ID first, then display text.
3. A column's `values`, exact scalar or list match.
4. A raw value equal to a column label.
5. The first column whose `when` expression is true, in declared column order.
6. `defaultColumn`, then a column with `default: true`, then `unmappedColumn`.
7. Without declared columns, unique status values become columns; with no status
   field at all, one All column renders every card.

The visible board carries scene identity (`title`, `purpose`) and counts cards,
columns and over-limit lanes. The search strip filters cards by label, summary,
status, due date, type, tags, owner and details. When `assigneeField` or
`priorityField` is bound, the toolbar also offers priority chips and an owner
selector; `badgeFields` adds labeled value pills to cards. Lanes can collapse
into a vertical rail without losing their count or WIP warning. The toolbar sort
is local to the view; the model's `orderField` remains authoritative for the
initial order.

`when` uses a deterministic expression language implemented in the view module;
it never uses `eval`, `new Function` or network access. Supported syntax:

- comparison `==`, `!=`, `>`, `<`, `>=`, `<=` and membership `in` / `not in`;
- boolean `&&`, `||`, `!`, plus `and`, `or`, `not`;
- arithmetic `+`, `-`, `*`, `/`, `%`; parentheses; numbers, strings, booleans,
  null and array literals;
- metadata fields `$id`, `$type`, and object fields by name;
- `empty()`, `missing()`, `contains()`, `startsWith()`, `endsWith()`, `length()`,
  `field("a field with spaces")`.

Limits are 512 characters, 256 tokens and 32 nesting levels. Strings and numbers
compare loosely (`0 == "0"`), booleans compare as 1/0 in relational operators,
and null means missing. `in` tests array membership or string containment.
Arithmetic with a non-number yields null. A malformed rule is reported in the
column header and does not remove the other columns.

The built-in accepts status records directly: the optional `statuses` dataset
supplies column IDs and display metadata, so a model can own its workflow instead
of repeating it in every ViewModel. A catalog above 32 columns is rejected. The
runnable example is `examples/kanban/任务看板.cepv`; `tool/fixtures/kanban-views.html`
covers real mounting, escaping, WIP, rule assignment, metadata, filters,
lane collapse, selection and subscription cleanup.

### Map

`builtin:map` is a compact geographic infographic. Bind `places` and map numeric
`latitudeField` / `longitudeField` (defaults `latitude` / `longitude`),
`labelField`, optional `noteField` and `sourceField`. CEPV shorthands are
`latitude`, `longitude`, `label`, `note`, `sources`. `placeAliases` can merge
several bound datasets. Select a point/name to show its coordinates, positioning
note and HTTP(S) source links. Points also participate in the common reference
inspector. The view fits its supplied points and resizes with its container.

The built-in Mercator map accepts numeric WGS84 longitude −180…180 and latitude
−85.051…85.051. Missing, nonnumeric, out-of-range and unsupported polar locations
are omitted with a count; a truncated query is labeled. No silent geocoding.
Flat views are fitted geographic overviews. The 3D option focuses the current
place with a tilted camera at neighborhood scale and supports drag, wheel and
keyboard navigation. It uses modern OpenStreetMap building footprints/heights;
coverage varies. Keep these data details in documentation, without repeating
boilerplate disclaimers on the map. The UI shows the location and source credits.
Nearby labels may be omitted when they overlap; all supplied valid points still
have accessible name controls in standalone maps.

OpenFreeMap supplies online standard (`liberty`), light (`positron`), color
(`bright`) and dark styles. `options.mapStyle: "3d"` uses Liberty building data
with a tilted camera. It needs internet access but no registration or API key;
required OpenMapTiles/OpenStreetMap attribution stays visible. MapLibre GL JS,
its module worker and CSS are bundled locally and loaded only when needed.
Person-only cards and explicitly offline maps do not load the online renderer.

The existing D3 Geo/Natural Earth physical diagram remains available as `offline`
and automatically replaces online maps when initial loading fails or WebGL is
unavailable. It is self-contained in the native executable. All map views keep
the same facts and typed-reference interaction; cards retain a 180 px viewport.
Modern geography never denotes ancient boundaries or routes. The Natural Earth
import script pins the upstream revision and retains download hashes in
`ui/src/map-basemap.json`.

```cep
ViewModel Locations
  presentation: map
  places:
    type: Place
    limit: 100
  label: name
  latitude: latitude
  longitude: longitude
  note: positioningNote
  sources: coordinateSources
```

### Star map

`builtin:star-map` is the reusable Canvas 2D version of the original 3D-projected
explorer. It includes drag rotation, wheel/button zoom, optional automatic
rotation, search, type filtering, hover summaries, and a selected-node panel with
directed, labeled relationship links. It uses Shadow DOM and resizes to its
container. Give its mount an explicit height (for example `height:80vh`).

| Option | Meaning |
| --- | --- |
| `nodeAliases`, `edgeAliases`, `groupAliases` | Lists of bound input aliases to merge; defaults are `["nodes"]`, `["edges"]`, `["groups"]` |
| `labelField`, `summaryField`, `edgeLabelField` | Defaults: `名称` (falls back to ID), `简介`, `语义类型` |
| `referenceFields` | Selected node fields containing actual `$ref` values to render as directed links; field names become link labels |
| `clusterField` | Optional selected reference/value field for decorative color and spatial grouping; arrays use their first value |
| `includeEndpoints` | Default false; true includes absent edge endpoints as explicitly unexpanded ID-only nodes |
| `title`, `scopeLabel`, `autoRotate` | Heading, explanation of scope/encodings, and initial rotation (default false; honors reduced motion) |

For example, bind two bounded character selections and their declared links:

```json
{"id":"stars","element":"network","module":"builtin:star-map",
 "data":{"early":"peopleEarly","late":"peopleLate","edges":"connections","groups":"groups"},
 "options":{"nodeAliases":["early","late"],"referenceFields":["阵营经历"],
            "includeEndpoints":true,"title":"人物关系"}}
```

Overlapping nodes and directed edges are deduplicated. Groups remain hubs with
dashed membership links; membership never creates pairwise relationships.
Omitted endpoints and truncated datasets are reported. Spatial proximity is
layout, not another relationship or a historical timeline. Explain the meaning
and time scope of any chosen cluster field in the presentation.

The module receives only scene outputs, coordinates selection through `context`,
updates when runtime data changes, and releases animation frames, observers and
listeners on disposal. It performs no data requests. For a larger model, narrow
the intended scope or compose several bounded selections; do not disguise a
truncated sample as the entire model. The full-novel `关系星图.html` example selects
enriched character profiles, factions, battles, and groups this way.

Custom modules execute as trusted browser code. The no-query rule is the authoring
contract, not a JavaScript security sandbox. Test real mounts, selection,
updates, empty data and cleanup in a browser when creating a new view.
