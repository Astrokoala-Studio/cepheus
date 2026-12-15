# Diagrams: authoring an architecture map

`builtin:diagram` answers one question: **how do the parts fit together?** It
draws typed component cards, boundaries around a layer or trust zone, and
labelled connections between them. It is not a process chart — for "what happens
next", use `flow`; for "who is connected to this one object", use `graph`; for a
whole-model atlas, use `star-map`.

A diagram is authored, not generated from layout luck. The order below keeps the
picture honest: question → facts → structure → bindings → shape → verification.

The visual reference is **archify**: type-coloured cards with an icon, a small
type name, a bold label and a muted responsibility line; dashed frames with a
corner label for a layer or trust zone; thin orthogonal connections with small
label pills; a legend for what is actually on screen; click-to-trace. When
someone asks for "an archify-style diagram" or shows one as the target, this view
is the answer — and the table below maps their JSON onto Cepheus facts.

| archify | Cepheus |
| --- | --- |
| `components[].type / label / sublabel` | `Component` with `kind` / `label` / `role` |
| `components[].pos / size` | `layout.positions` in the ViewModel, or auto Dagre |
| `boundaries{kind, label, wraps}` | a top-level `关系` with `类型`, `label` and 2+ members |
| `connections{from, to, label}` | a `Connection` object with `起点` / `终点` / `语义` |
| `variant: emphasis / dashed / security` | `方式: emphasis / async / security` via `variantField` |
| `fromSide / toSide`, anchor slots | derived: each connection gets its own port and lane |
| `labelAt` | derived: labels get their own slot on their own line |
| theme switch, legend, path highlight | app theme, `legend`, and `trace: down / up` |

## 1. Pick the shape before the data

| The reader is asking | Reach for |
| --- | --- |
| How do these services, stores and queues fit together? | `diagram`, components + connections |
| Which layer or trust zone does each part belong to? | `diagram` with `关系` boundaries |
| What does this request pass through, in order? | `flow` with transitions |
| Which steps does each team own? | `flow` with `flowMode: swimlanes` |
| What is adjacent to this one object, and how far does it reach? | `graph`, trace mode |
| How big is each group, and what is inside? | `infographic` |

Choose the granularity next: one card per **deployable or accountable unit**
(service, worker, store, queue, gateway, external API), not per class, table or
function. If two cards always move together and share a boundary, they are
probably one card with a sublabel.

## 2. Put the parts in the model

Facts belong in `.cep`; the view never invents a component to fill a gap.

```cep
Component buildPipeline
  kind: backend
  role: Build, sign and package
  zone: Release

Component artifactStore
  kind: database
  role: Keep every candidate
  zone: Release

关系 releaseZone
  类型: region
  label: Release
  成员: [@buildPipeline, @artifactStore]

Connection uploadArtifact
  起点: @buildPipeline
  终点: @artifactStore
  语义: Upload
  方式: emphasis
```

Rules that keep the map readable:

1. `kind` is a small closed vocabulary: `frontend`, `backend`, `database`,
   `cloud`, `security`, `messagebus`, `external`, `other`. Synonyms (`db`,
   `queue`, `service`, `网关`, `数据库`) are recognised; anything unknown falls
   back to `other`, so an unrecognised value never breaks the view — it just
   loses its colour.
2. `role` (bound as the sublabel) is a responsibility, not a feature list. One
   line, roughly 4–8 words.
3. A boundary is a top-level `关系` object with **at least two** members and
   normally one layer or trust zone. Keep it at 2–6 members; `类型: security`
   marks a guarded boundary.
4. IDs are identifiers: no hyphens, no spaces. `buildPipeline`, not
   `build-pipeline`.
5. Object IDs are project-wide. Reusing a `Connection` category for several
   maps is fine; the ViewModel decides which subset appears.

## 3. Declare the connections, never infer them

An arrow is a claim. It must come from a `Connection` (or a selected relation
field) whose `起点` / `终点` name real objects.

- Label the verb: `Upload`, `Read`, `Deploy`, `Sample`, `Publish`. "Connected
  to" is not a meaning.
- Direction follows the verb, not the drawing. `Read` points from reader to
  store; `Deploy` points from the deployer to the target.
- Mark the exception, not the rule: `方式: emphasis` for the path the reader
  should follow first, `方式: async` / `dashed` for optional or asynchronous
  traffic, `security` for a guarded crossing. Everything else stays plain.
- Co-occurrence, ownership and order in a file never become edges. An edge whose
  endpoint is not loaded is dropped and counted — check that count.
- Prefer a DAG. A genuinely cyclic picture is allowed, but every cycle needs a
  distinct meaning per direction, or the reader will follow it twice.

## 4. Bind it in one ViewModel

```cep
ViewModel runtime
  presentation: diagram
  title: Runtime
  nodes:
    type: Component
  edges:
    from: objects
    type: Connection
  groups:
    from: groups
  group: zone
  summary: role
  options:
    kindField: kind
    sublabelField: role
    variantField: 方式
    sourceField: 起点
    targetField: 终点
    edgeLabelField: 语义
    direction: auto
    trace: down
    caption: Arrows are declared connections; dashed edges are asynchronous.
```

`edges: from: objects` plus `type: Connection` selects the connection objects;
`from: groups` selects boundary objects. `group: zone` is the fallback when a
boundary is derived from a membership field instead of a `关系` object. Field
names in `options` must match the model exactly — `variantField: mode` against a
`方式` field silently disables every emphasis, so a solid main path is the usual
symptom of a typo.

## 5. Shape the picture

Layout is compound Dagre: boundaries are clusters, members stay inside them, and
the rest is packed around those clusters.

- **Group by layer, not by team.** A boundary whose members sit on different
  ranks becomes a tall column and pushes unrelated cards far apart. If a zone
  spans the whole graph, drop the boundary and let `kind` plus labels carry it.
- **Keep each boundary local.** Two or three boundaries in one map read well;
  five nested boxes read as a filing cabinet.
- **Choose a direction deliberately.** `auto` compares both fits and keeps the
  better one; force `LR` for pipeline-shaped maps and `TB` for fan-in/fan-out.
- **Watch the edge-to-node ratio.** Around 1–1.5 connections per component keeps
  a map legible. Above roughly 2, split by concern or hide secondary relations
  behind a detail view.
- **One emphasis.** `emphasis` marks the path to read first; two competing
  highlights cancel each other.
- **Let parallel connections fan out.** Several connections leaving one component
  never share a port, a corridor or a label slot: each takes its own attachment
  point, its own lane between the columns, and its own place on the line. Declare
  the meaning in the edge label — `label` is part of the edge identity, so a
  second connection is never collapsed into the first.
- **Explain the vocabulary in `caption`.** One line stating what arrows mean and
  whether dashed edges are asynchronous.

### Pinning the grid

Auto layout is the default, but a map that is read as a poster — README, slide,
review doc — benefits from hand-placed columns, exactly like archify's `pos`.
`layout.positions` takes flow pixels on the card's top-left corner:

```cep
layout:
  positions:
    browser:
      x: 40
      y: 330
    gateway:
      x: 320
      y: 40
    store:
      x: 620
      y: 100
```

- Column step ≈ card width + 100 (226 + 100 for full-size cards, 198 + 100 in
  `compact`), row step ≈ card height + 90. Even steps are what make a grid read as
  a grid.
- One concern per column: entry, services, state. Do not interleave.
- Boundaries are drawn around their members, so leave a little breathing room
  between a frame edge and the next column.
- Anything you drag in the browser is written back to the same block; "arrange"
  clears it and returns to auto layout.

## 6. Verify before presenting

```powershell
cepheus validate --root /path/to/project --viewmodel runtime.cepv
cepheus scene --root /path/to/project --viewmodel runtime.cepv
cepheus serve --root /path/to/project --port 8790
```

Then open the page and check, in this order:

1. Every card is a distinct accountable part; nothing is there only to fill a
   hole in the layout.
2. Every arrow traces to a declared connection, and its verb matches its
   direction.
3. Each boundary contains exactly its members, and no card sits in a boundary it
   does not belong to.
4. `kind` colours match the legend, and the legend lists only what is on screen.
5. No two connectors share a port, a lane or a label slot; every arrow can be
   followed from source to target without ambiguity.
6. The trace passes 5-second test: title, one claim, the main path visible; the
   rest is readable on selection.

| Symptom | Usual cause | Fix |
| --- | --- | --- |
| Main path is grey | `variantField` does not match the model field | Bind the real field name, or set `方式`/`variant` on the connections |
| No boundaries | `groups` unbound, or a `关系` with fewer than two members | Bind `groups: from: groups`; give the group 2+ members |
| One huge tall box | Boundary members span several ranks | Split the boundary, or regroup same-layer members |
| Boundary shows a camelCase name | Group has no label | Add `label` (or `名称`) to the `关系` object |
| Cards overlap the frame | Too many members in one cluster at high zoom | Reduce members, widen `nodeSpacing`, or split the zone |
| Arrows to missing cards | Endpoint object not loaded by the query | Widen the query; the dropped count is reported, not drawn |
| Two connections show as one arrow | Both declare the same `语义`, so they share one edge identity | Give each connection a distinct verb; the pair only fans out when the labels differ |
| One long vertical with two labels | Two corridors land on the same column and the map is very wide | Usually resolved by ports and lanes; if not, add `nodeSpacing` or pin a grid |

## Worked examples

- `skills/cepheus/templates/views/architecture.cepv` + `release.cep` — minimal
  English starter: six components, two boundaries, one emphasised path, one
  asynchronous edge.
- `examples/架构图/运行时.cep` + `运行时架构.cepv` — Chinese worked example with
  three kinds of component, a traced downstream path and a dark-theme
  screenshot in `docs/diagram-preview.png`; the traced state is captured in
  `docs/diagram-trace.png`.

Read [views.md#diagram](views.md#diagram) for the complete option list and
renderer behaviour.