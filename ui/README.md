# Cepheus component views

The reusable `builtin:flow`, `builtin:timeline` and `builtin:kanban` views
implement the same `mount(element, props) → {update, dispose}` contract as the
hand-authored views. Their inputs are scene datasets, field mappings and shared
local selection. The views do not query the model or write back facts.

Typed reference values use the shared `Value` component. It marks references
for the browser SDK's automatic hover/focus info inspector; requests and type
defaults belong to the runtime/SDK. Individual ViewModels need no hover setup.

Normal communication needs only a `.cepv` ViewModel. The runtime-owned shell
uses compact mode: flow fills its embed container; timeline expands detail on
selection; kanban tightens its chrome while keeping the title and search strip.
Toolbars and surrounding site framing take no space. `compact:false` preserves
full exploration controls for advanced HTML compositions.
Flow details appear in a node-anchored popup that follows pan/zoom and stays within
the canvas. The popup reuses `summary`, `details` and `links` bindings and the shared
reference inspector; no per-ViewModel popup code is needed.
Flow lines support hover previews and selection through the path or label, plus
keyboard selection. Edge popups bind `edgeSummaryField`, `edgeDetailFields` and
`edgeLinkField`. Reference field names are not rendered as labels by default.

- Flow: Svelte Flow 1.7.1, Svelte 5, Dagre automatic layout.
- Timeline: Flowbite Svelte Timeline 1.33.1, with text-first event cards and
  generated Tailwind styles. Dates/period labels remain exactly as supplied;
  the adapter does not let the vendor component guess calendar precision.
- Kanban: Svelte 5 lanes and cards, scene identity and counts, search, priority
  and owner filters, collapsible lanes, local sorting, and a deterministic
  expression evaluator for column rules. Column values, status maps, catalog
  order and WIP limits are data-driven; the view is read-only.

## Develop

Use Node.js 22+ and the committed lockfile:

```sh
npm ci --prefix ui
npm run build --prefix ui
npm test --prefix ui
dart run tool/bundle.dart
```

`build.mjs` compiles the Svelte sources, generates only the timeline's Tailwind
utilities, and splits shared runtime code into local ES modules. The output in
`web/views/compiled/` is checked in so a normal Dart/native build does not require
Node, npm, a frontend dev server or network access. `tool/build.dart` checks the
source and output fingerprints and rejects stale generated assets.

All styles live inside each mount's Shadow DOM. Each mount owns its component
tree and context subscription. The Svelte Flow component owns its observers and
interaction resources. Viewport position survives content/selection updates;
structural changes, layout changes and explicit reset cause a fresh layout.
Runtime-served CEPV flows allow node dragging and save positions on release to
`layout.positions`. Selecting a moved node reveals coordinates and a per-node
reset; Auto-arrange clears all overrides. Graph connections remain read-only.
Layout-only saves update the mounted view without resetting its viewport.
Dragging does not select a node; starting a drag dismisses the popup. Clicks
continue to select/open details. Verify dragging with real pointer input as well
as the fixture's saved-position/reset checks.
Flow spacing reserves room for labels and routed connectors. Auto orientation
compares both layouts with the embed's proportions. Native animated edges, short
viewport transitions and selection feedback are enabled by default, respecting
reduced motion or `animated:false`.
The scroll wheel zooms around the mouse position; dragging pans the canvas.

`web/views/compiled/build.json` records the bundled packages, licenses and file
hashes. Full license texts are retained in `THIRD-PARTY-NOTICES.txt`. Deep imports
of the two Flowbite components avoid bundling unrelated UI components or charts.

## Verify

```sh
npm test --prefix ui
dart run tool/verify_kanban.dart
dart run tool/verify_presentations.dart
```

`tool/fixtures/kanban-views.html` is a real-browser fixture for the kanban
component. It checks catalog order, text escaping, WIP over-limit, rule-based
assignment, progress, search, selection retention, disposal and malformed rules.
`tool/verify_kanban.dart` checks the Dart-side binding and validation contract.

`tool/fixtures/presentation-views.html` is a real-browser integration fixture.
Serve a temporary project containing that file with `CEPHEUS_WEB_DIR` pointing
at the repository's `web` directory. It verifies real framework rendering,
cross-view and independent selection, text escaping, filters, live updates,
deletion, orientation, disposal and remounting. A passing terminal check alone
does not verify browser rendering.

`tool/fixtures/flow-layout.html` verifies card/label separation, readable auto
layout at wide and narrow embed sizes, real animation frame progression, viewport
preservation on selection/refresh, motion options and listener cleanup.

`tool/fixtures/reference-info.html` checks automatic reference tooltips, focus,
pinning and movement within Shadow DOM. `reference-mouse.html` records trusted
pointer/mouse events for manual input verification. Check hover with real input:
movement between elements in one shadow tree can reach the document without an
over/out boundary event.
