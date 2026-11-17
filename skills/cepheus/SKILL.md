---
name: cepheus
description: Use Cepheus for quick communication, information exchange and alignment through minimal .cep models, runtime queries and reusable presentations. Select a presentation and write one .cepv ViewModel; use the standalone CLI, MCP or embedded web server.
---

# Cepheus

Cepheus helps an agent and user communicate, exchange information and align
quickly. Presentations are often embedded in another product or conversation.
Keep them focused and economical with space. The normal deliverable is one
ViewModel connecting runtime data to an existing presentation.

## Default workflow

1. Identify the question or decision to align on from the user's request.
2. Read the relevant minimal `.cep` definitions and discover runtime schema.
   Query only the records and fields needed to answer that question. Prefer CEP
   when authoring query/update requests; inputs automatically detect CEP or JSON.
3. Choose an existing presentation: flow for explicit steps/transitions,
   timeline for an ordered account, table for comparisons, graph/star-map for
   relationships, map for locations, or card for one record. Use one focused view by default.
4. Write one `*.cepv` using CEP syntax: select the presentation, select records
   and map fields with `label`, `summary`, `details`, etc. The runtime infers the
   query projection and supplies rendering, interaction and updates.
   A renderable file contains exactly one `ViewModel NAME`; optional `purpose`
   and `audience` retain the communication context. Keep `InfoCard TYPE`
   registrations in a separate `.cepv`, discovered once for the project.
   See [ViewModel format](references/presentations.md).
5. Run `validate --viewmodel`, inspect `scene` when checking query coverage or
   bindings, then open through the runtime and check the intended embed size.
   Offer the key explanation or decision in the surrounding conversation.

Do not build a website for each exchange. Avoid navigation, landing pages,
decorative headers, duplicated explanations, dashboards and custom HTML/CSS/JS
unless the user actually needs them. Expand details on selection instead of
putting every field on screen. Reuse existing renderers; add a reusable
presentation only when a real information structure is missing.

Keep facts in `.cep`; `.cepv` holds query selection, field mappings, presentation
configuration and saved presentation state. Reusable presentations implement
layout/interaction. A `.cepv` is an executable ViewModel connecting runtime data
to the chosen renderer. Validation uses the same query and binding evaluation
as presentation rendering. Flow dragging saves `layout.positions` by stable node ID;
preserve this section when changing queries or bindings. Reset one position or
use Auto-arrange to clear overrides only when rearrangement is intended.
See [saved layout](references/presentations.md#saved-layout).
Do not copy records into static arrays or add model entities solely to arrange
a page. Preserve uncertainty,
source evidence and the distinction between ordering and causality.
For flow edges, prefer explicit relation meanings over repeated structural labels
such as `next`. Lines support hover previews and click-to-inspect details; store
relation labels/explanations in `.cep` and bind them through the ViewModel.

Reference info is a global runtime default across presentations, the model
browser and other view hosts. Render typed references through shared SDK value
helpers; keep their identity instead of flattening them into text. Views inherit
the host context and never implement their own hover listeners or card queries.
Typed references automatically show info cards on hover or deliberate Tab focus.
Click pins the tooltip and reveals its close button. An outside click, Close or
Escape dismisses and unpins it. Motion respects the system's reduced-motion preference.
Register an `InfoCard TYPE` once in a project `.cepv` to choose that type's fields;
each presentation inherits it. No hover code or extra card datasets belong in an
individual ViewModel. See [type defaults](references/views.md#automatic-reference-info).
For location types, a registered `map` field mapping adds the reusable compact
map automatically. Keep numeric WGS84 coordinates, positioning uncertainty and
sources in the model. Missing coordinates trigger an on-demand name search in
location cards; map `search`/`region` fields or a `country` code when needed.
Text appears first, then the cached modern location with source/uncertainty.
Never invent coordinates or treat modern matches as ancient sites or boundaries.
Ambiguous, unfound and offline results stay explicitly unlocated.
Maps use OpenFreeMap without a key. A compact selector offers standard, light,
color, dark, 3D buildings and the offline diagram. Type defaults can set `map.style`;
standalone maps use `options.mapStyle`. 3D uses the provider's building geometry.
Keep the presentation free of routine disclaimers and implementation explanations.
Show concise location labels, source credits and actionable lookup/error states.

```sh
cepheus validate --root /path/to/project --viewmodel answer.cepv
cepheus scene --root /path/to/project --viewmodel answer.cepv
cepheus serve --root /path/to/project --viewmodel answer.cepv
```

## Access the runtime

Prefer connected `cepheus_*` MCP tools. Otherwise use `cepheus`, or
`dart run /path/to/cepheus/bin/cepheus.dart` in a source checkout. Pass
`--root /path/to/project`; `--project` selects a subdirectory of an authorized
root. Do not assume the current directory contains the executable or model.
Use `cepheus init --root /path/to/project` to create starter facts and this
complete skill. `cepheus upgrade --root /path/to/project` refreshes the project
skill and references, preserving facts, ViewModels and saved positions.
If `cepheus/` exists, facts and automatic type defaults are discovered only
there; ViewModel paths remain relative to the project root. Other layouts
continue to use project-wide discovery.
For a broad root, use `.cepignore` with gitignore patterns to exclude examples,
archives or unrelated models from discovery. Rules also apply to default info
cards. An explicitly selected project starts its own ignore scope; ancestor
rules outside it do not apply. See [discovery rules](references/model.md#discovery-and-cepignore).

Start with status and relevant types/schema. A truncated query is not the whole
model. Follow cursors within one resident process, or narrow a one-shot CLI query.
Schema profiles include numeric mean/median/range and typed common/example values;
their counts cover the full selection. `/browser.html?project=.` offers compact
interactive item/schema inspection on the presentation server.
CLI and MCP text results default to CEP. Inputs automatically detect CEP or JSON;
use `--json` / `--format json` on CLI or `format:"json"` on MCP for JSON results.
MCP accepts structured arguments or one `input` string containing the complete
CEP/JSON request. Its JSON-RPC envelope is unchanged.
Save request documents as `.txt`; `.cep` files are discovered as model facts.
Use sources when checking or changing facts. For property edits, use `update` /
`cepheus_update`: set/add fields, unset fields, validate and write back to the
owning `.cep`. Read sources or preview to obtain `expectedSourceHash`; specify
`source` when an identity has multiple contributing files. See
[updates](references/model.md#update-a-definition). New definitions and bulk source
authoring can still use ordinary harness file tools. Resident MCP/web runtimes
automatically watch `.cep` creation, edits, deletion, renames and new directories,
and re-read changed `.cepignore` rules. Save the file; no restart or query is
needed to trigger compilation. Only valid changes publish a new revision.
A resident runtime can retain a
last good publication after invalid edits (`stale: true`); use `requireFresh`
when the conclusion must reflect current files.

Read only the reference needed:

- [Model syntax](references/model.md): creating or editing facts.
- [Queries](references/queries.md): schema, projections, sources and pagination.
- [ViewModels](references/presentations.md): the default quick presentation path.
- [Views](references/views.md): renderer inputs and field-mapping options.
- [Advanced HTML composition](references/html-presentations.md): only when an
  existing single presentation cannot express the requested interaction.

`cepheus guide --topic presentations` or `cepheus_guide` supplies the same
context without skill discovery. Other topics are `model`, `queries`, `views`.

## Other harnesses

Copy this complete folder into the harness's skill directory, or export it with
`cepheus skill --output /path/to/skills/cepheus`. Without skill support, provide
this file as instructions or use the guide tool. No Codex API or vendor SDK is
required. Presentation authors need no frontend build setup.
