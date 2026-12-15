---
name: cepheus
description: Use Cepheus for quick communication, information exchange and alignment through minimal .cep models, runtime queries and reusable presentations. Select a presentation and write one .cepv ViewModel; use the standalone CLI, MCP or embedded web server.
---

# Cepheus

Cepheus separates **Model (`.cep` facts)**, **ViewModel (`.cepv` queries & field bindings)**, and **View (built-in renderer or custom `*.view.js` module)**. Use it to communicate, exchange information and align quickly. Keep views focused and economical with space.

## Default workflow

Step 1 — define

do: identify the question or decision to align on.

Step 2 — read model & existing ViewModels

do: read the relevant minimal `.cep` definitions, inspect runtime schema, and check existing project `.cepv` ViewModels via `cepheus_presentations` (CLI `cepheus presentations`).

only: the records and fields needed for that question. Prefer CEP for query and update requests; inputs detect CEP or JSON.

Step 3 — discuss & choose a view (before authoring)

Unless the user already named the exact view they want, **discuss the view choice with the user before writing files**:

1. **Check existing `.cepv` ViewModels first**: if one already answers the question (or only needs a minor adjustment), propose reusing or updating it instead of duplicating.
2. **Present 2–3 concrete view options** matched to the actual data shape — combining well-fitting built-in views and/or a tailored **custom `*.view.js` view** bound through a `.cepv` ViewModel. For each option, state in 1–2 lines: **what question it answers**, **which fields it binds**, and **what it leaves out**. Wait for the user to pick or steer.

Match built-in views to the actual question and data shape:

- Reviewing an approval or a return path? Use **swimlanes** (`flow`) to follow each branch to its owner. Use **handoffs** (`graph`) when the question is which teams exchange work and which steps connect them.
- Investigating a change? Use a **dependency trace** (`graph`) for one object’s neighbors and downstream paths, a **relationship matrix** (`graph`) for a direct connection between two named objects, or a **cluster atlas** (`star-map`) to orient someone to a whole model.
- Coordinating delivery? Use a **Gantt schedule** (`gantt`) for overlapping intervals and dependencies, or a **milestone calendar** (`timeline`) for events on specific dates.
- Explaining how a system fits together? Use an **architecture map** (`diagram`), the archify-style picture: typed component cards, dashed layer or trust boundaries, orthogonal connections that each keep their own lane and label, a legend of what is on screen, and optional path tracing.
- Mapping people rather than parts — a cast, a family, a case file? Use a **relation map** (`relation-map`): one node per person, faction hulls, and links coloured by romance, hostility, family, friendship or hierarchy.
- Reviewing evidence? Use a **dossier** (`card`) to compare fields on two records, or a **composition report** (`infographic`) to show counts and shares and open the records behind a group.
- Geographic data with coordinates? Use `map`. Raw fact browsing/editing? Use Project Home (`/browser.html`).

**Avoid lazy defaults — discourage `table` and `kanban` unless they genuinely fit:**

- Do **not** default to `table` as a catch-all dump. Use `table` only when the reader specifically needs to search, sort, or scan many uniform rows of named columns.
- Do **not** default to `kanban` just because records have a category, stage, or type field. Use `kanban` only when records genuinely represent work items moving across status/owner queues.

**Build a custom `*.view.js` view when built-ins flatten or distort the question:**

Do not force-fit data into an awkward built-in view. Whenever the question calls for a structure built-ins do not express well — e.g. a 2×2 tradeoff matrix, before/after state diff, waterfall/funnel, multi-dimension comparison, or domain-specific annotated diagram — propose and build a focused `*.view.js` module and bind it from a `.cepv` ViewModel (`presentation: views/my-view.view.js`). It stays indexed in the nav sidebar, inherits themes (`--cp-*`) and `InfoCard` hover, and needs no custom HTML page. The mount renders inside the runtime shell, so **the Cepheus navigation stays visible**: never render, hide or replace the host's nav, header or theme switch inside the view. [Selection guide and worked examples](references/presentations.md#reusable-view-templates) · [View module contract](references/views.md) · [Runnable templates / 中文选型指南](templates/views/README.md)

Step 4 — write one `*.cepv` (and `*.view.js` if custom)

do: bind the chosen view (`presentation: <builtin>` or `presentation: <relative>.view.js`), select records, and map fields with `label`, `summary`, `details`, etc. The runtime infers projections for built-ins and supplies rendering, navigation, theming and live updates.

rule: a renderable `.cepv` contains exactly one `ViewModel NAME`.

rule: `InfoCard TYPE` registrations live in a separate `.cepv`, discovered once.

optional: declarations above the ViewModel stay local — this scene reads them, nothing publishes.

optional: `purpose` and `audience` retain the communication context.

see: references/presentations.md

Step 5 — validate, then present

1. `validate --viewmodel`

2. inspect `scene` for query coverage or bindings

3. open through the runtime and inspect the rendered view; for a custom HTML page, run references/presentation-craft.md (quality gate and verification)

4. offer the key explanation or decision in the surrounding conversation; open Cepheus pages auto-refresh on `.cep` and `.cepv` edits, so never ask the user to refresh or reload the browser

Presentation quality

Every view, built-in or custom, passes these before presenting:

1. five-second test: title, one claim line and the shape of the content visible first;
2. one page, one claim; detail on selection, not on the surface;
3. numbers and labels come from bound datasets, with units, sources and coverage where they change the reading;
4. at most two strong emphases, and color only where it carries meaning;
5. for custom `*.view.js` or custom HTML, follow references/presentation-craft.md for typography, data-ink and visual verification.

Not — never build a website

Do not build landing pages, marketing heroes, decorative headers, site navigation chrome, or bloated multi-widget dashboards. (Cepheus already provides global navigation and theme switching.)

All built-in and custom views run inside that shell: the nav rail, page actions and theme switching belong to Cepheus, not to the view. Style only the mount's own content area.

Expand details on selection; do not put every field on screen.

Building a focused custom `*.view.js` view for a missing visual structure is encouraged; building website chrome around data is not.

Invariant — facts stay apart from the view

`.cep` → facts. `.cepv` → query selection, field mappings, presentation configuration, saved state. A `.cepv` is an executable ViewModel connecting runtime data to the chosen renderer; validation evaluates the same queries and bindings as rendering.

Flow dragging saves `layout.positions` by stable node ID; preserve it when changing queries or bindings. Reset one position or use Auto-arrange only to rearrange. See references/presentations.md#saved-layout

not: copy records into static arrays; add model entities to arrange a page.

keep: uncertainty, source evidence, and the distinction between ordering and causality.

Rule — flow edges



1. Every edge reads as ORIGIN + specific relation + TARGET and traces back to its source fact.

2. Relation semantics live in `.cep`; a ViewModel selects, binds and may rename or hide individual connections through `relationOverrides` as exceptions, never creating, merging or changing a relation.

3. Never use 引用 / 涉及 / 关系 / `next` as a catch-all for different meanings; use 引用 as a name only when citation is the domain fact.

4. Arrow direction must match the relation verb. Generates, depends-on, source, calls and temporal order stay distinct; do not guess an unclear source.

5. Syntax passing is not semantic acceptance: check meaning, direction and source edge by edge, inspect the rendered view, and treat one generic label over distinct relations as a failure.

   scope: the ban covers labels that collapse distinct meanings, not a container that names each entry individually. A `关系` container is legitimate and reaches a flow through `edges: from: relations`; under `options.relations` a mapping container draws no edge, because the field must hold a reference.

   Labels and explanations stay in `.cep` and reach the edge through the ViewModel; hover previews it and click opens details.

   declare: `options.relations` once — the field name is the label; `relationOverrides` only renames, hides or binds an explanation.

   see: references/presentations.md#flow-edge-meaning

Diagram — structure, not sequence

`diagram` answers how the parts fit together; it is not a process chart. One card per deployable or accountable part, typed by `kind` (frontend, backend, database, cloud, security, messagebus, external). Boundaries come from a top-level `关系` with 2–6 same-layer members, not from art direction. Every arrow is a declared connection whose verb matches its direction; `emphasis` marks one main path, `dashed` marks optional or asynchronous traffic, and everything else stays plain. Group by layer, keep the edge-to-node ratio near 1–1.5, and never fill a gap with an invented component.

The look follows archify: type-coloured cards, dashed zone frames, and label pills riding orthogonal connectors. Several connections may leave one component — each keeps its own port, its own lane between the columns and its own label slot, so parallel traffic never reads as one line. When the map must survive as a fixed poster, pin a grid with `layout.positions` instead of arguing with auto-layout.

Authoring order: question → facts → connections → one `.cepv` → layout → verify. Field names in `options` must match the model exactly; a `variantField` typo silently flattens every emphasis.

see: references/diagrams.md

InfoCard — one project default, inherited

Register one `InfoCard TYPE` in a project `.cepv`; every presentation inherits it, and a ViewModel carries no hover code or card datasets. Typed references keep their identity, so hover or deliberate Tab focus opens the card, click pins it, and outside click, Close or Escape dismisses.

see: references/views.md#automatic-reference-info

Map — sourced, never invented

A registered `map` field mapping on a location type adds the compact map. Keep numeric WGS84 coordinates, uncertainty and sources in the model; a missing coordinate triggers on-demand name search, steered by `map.search`, `map.region` or `map.country`. Text comes first, then the cached modern location with its source; ambiguous, unfound and offline results stay explicitly unlocated, and modern matches are never ancient sites or boundaries.

Styles standard, light, color, dark, 3D buildings and offline come from `map.style` on type defaults or `options.mapStyle` on a standalone map. No invented coordinates, no silent geocoding, no disclaimers drawn on the map.

see: references/views.md#map



```
cepheus presentations --root /path/to/project
cepheus validate --root /path/to/project --viewmodel answer.cepv
cepheus scene --root /path/to/project --viewmodel answer.cepv
cepheus serve --root /path/to/project --viewmodel answer.cepv
```

## Access the runtime

Entry → connected `cepheus_*` MCP tools, else `cepheus`, else `cargo run --locked --manifest-path /path/to/cepheus/Cargo.toml --` in a source checkout. Pass `--root /path/to/project`; `--project` selects a subdirectory of an authorized root. The current directory is not assumed to hold the executable or the model.

Setup

`cepheus init --root /path/to/project` → starter facts plus this skill. `cepheus upgrade --root /path/to/project` → refresh skill and references, keeping facts, ViewModels and saved positions.

Discovery

With a `cepheus/` directory, facts and automatic type defaults come only from it while ViewModel paths stay relative to the project root; otherwise discovery covers the project. `.cepignore` takes gitignore patterns, also applies to default info cards, and an explicitly selected project scopes its own rules. The `serve` home page is the model browser and its Presentations tab lists every project ViewModel; `/api/presentations` follows the same rules, keeping invalid files visible with their reason.

see: references/model.md#discovery-and-cepignore

Query

Start with `status` and the relevant types/schema. A truncated query is not the whole model: follow cursors in one resident process or narrow a one-shot query. Schema profiles carry numeric mean/median/range and typed common/example values over the full selection, and `/browser.html?project=.` gives compact item and schema inspection.

Text results default to CEP; `--json` or `--format json` on CLI, `format:"json"` on MCP, whose JSON-RPC envelope is unchanged and which also takes one `input` string with the complete CEP/JSON request. Request documents are `.txt`; `.cep` files are model facts.

Update

`update` / `cepheus_update`: set or add fields, unset fields, validate, write back to the owning `.cep`. Take `expectedSourceHash` from sources or preview, and name `source` when several files contribute. New objects use `cepheus_create` (CLI `create`); the category must already exist, new fields are allowed, and observed field value kinds cannot change. Bulk authoring can still use harness file tools.

see: references/model.md#update-a-definition
see: references/model.md#create-a-definition

Watch

Resident MCP and web runtimes track `.cep` creation, edits, deletion, renames and new directories, and re-read `.cepignore`. Saving is enough; only valid changes publish a revision. Open browser views auto-refresh automatically on `.cep` and `.cepv` edits — do not remind the user to refresh or reload the page. An invalid edit can keep the last good publication (`stale: true`), so use `requireFresh` when the conclusion must reflect current files.

Reference — read only what this step needs

model.md → facts; queries.md → schema, projections, sources, pagination; presentations.md → ViewModels; views.md → renderer inputs and field mapping; diagrams.md → authoring an architecture map (choosing the shape, boundaries, connections, layout and its quality gate); html-presentations.md → only when no single presentation expresses the interaction; presentation-craft.md → page forms, infographic blocks, typography, charts, diagrams, quality gate and verification for that custom HTML path.

Guide

`cepheus guide --topic presentations` or `cepheus_guide` gives the same context without skill discovery; other topics are model, queries, views and diagrams.

## Related skills

Two public skills cover work this skill deliberately leaves out. They are separate installs, not dependencies, and neither replaces a presentation or renders a view.

html-artifact (Apache-2.0) → https://github.com/MVPavan/via/tree/main/.claude/skills/html-artifact

use: a standalone long-form HTML document read outside the conversation — report, plan, comparison, status page — when no existing presentation expresses the interaction.

rule: facts still live in `.cep`; the document is the exception, not the default deliverable. `references/html-presentations.md` stays the path for an interaction a presentation cannot express.

frontend-design (Apache-2.0, Anthropic) → https://github.com/anthropics/skills/tree/main/skills/frontend-design

use: the surrounding product UI, or one custom view added through `references/views.md`, needs a deliberate visual direction and a type/palette plan.

not: a license to build a landing page, dashboard or website inside a presentation; the view still reuses renderers and stays inside the compact layout.

## Other harnesses

Copy this folder into the harness's skill directory or export it with `cepheus skill --output /path/to/skills/cepheus`. Without skill support, provide this file as instructions or use the guide. No Codex API or vendor SDK is required, and presentation authors need no frontend build.