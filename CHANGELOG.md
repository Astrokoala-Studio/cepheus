# Changelog

All notable changes to Cepheus are documented in this file.

## [Unreleased]

## [1.2.0] - 2026-12-15

### Added
- **Diagram View**: `builtin:diagram` renders an architecture map from model facts — typed component cards (`frontend`, `backend`, `database`, `cloud`, `security`, `messagebus`, `external`, `other`), dashed layer or trust boundaries from `关系` groups, labelled connections with `emphasis` / `security` / `dashed` variants, a legend of what is actually on screen, and downstream/upstream path tracing. Layout is compound Dagre, so members stay inside their boundary; dragging saves `layout.positions` like `flow`. The look follows archify, and `references/diagrams.md` maps its JSON onto Cepheus facts. Ships an English template (`templates/views/architecture.cepv`) and a Chinese example in `examples/架构图`.
- **Relation Map View**: `builtin:relation-map` draws a cast of characters: avatar or minimal-dot nodes, faction hulls, and connections coloured by semantic category (romance, hostility, family, friendship, hierarchy). Filters by faction and category, edge inspection, and the same `layout.positions` persistence.
- **Parallel Connections**: several connections leaving one component never merge — each takes its own port, its own corridor between the columns and its own label slot, so arrows to different targets no longer run down one line with stacked pills.

### Changed
- **Serve startup line**: `cepheus serve` now prints the presentation entry URL, so the terminal points at the page instead of the project home.

## [1.1.1] - 2026-12-09

### Changed
- **Right-Edge Navigation Rail**: The desktop navigation now sits on the right edge, with matching page padding and a mirrored collapse affordance.

### Fixed
- **Kanban Swimlane Containers**: Row wells now span the full horizontal track grid, so group backgrounds no longer stop at the viewport edge when the board scrolls sideways.
- **Kanban Empty Columns**: Empty lanes stay narrow (150px in swimlanes, 180px in column mode) instead of absorbing flexible space; populated lanes take the remaining width.
- **Kanban Header Visibility**: The board is height-bound and scrolls internally, keeping the title, toolbar and sticky column headers visible on long boards.
- **Navigation Auto-Hide**: Peek now closes by pointer geometry and on leaving the window, window blur or a hidden tab; a manual collapse no longer re-opens under the pointer.

## [1.1.0] - 2026-12-08

### Added
- **Kanban Swimlanes**: Horizontal swimlanes grouped by `rowField`, `groupField`, or `assigneeField`, with optional explicit `rows` definitions (`label`, `values`, `order`, `color`, `collapsed`, `description`), `unassignedRowLabel`, collapsible swimlane groups, and live `Columns / Swimlanes` (`状态列 / 泳道`) toolbar switching.
- **Kanban Multi-Column Card Grid**: `cardColumns` option (`"auto"` or `1`–`6`, plus per-column `columns.<id>.cardColumns` overrides) and live `List / Grid` (`单列 / 多列`) toolbar switching so boards with few categories and many entries make full use of horizontal space.
- **Kanban Anchored Side Detail Popup**: Clicking a card opens its full detail card in a floating popup anchored beside the card (auto-flipping near viewport edges, dismissible via outside click, `Esc`, or Close) instead of expanding inline.
- **Responsive Global Navigation**: Every served page includes a unified navigation rail (default-collapsed minimal sidebar on desktop; single-row bottom bar with direct Views link and focus-triggered search popup on portrait screens), with views sorted by visit frequency, live theme & locale switching, and a runtime LAN access toggle.
- **Clean URLs & Custom `.cepv` Views**: Clean `/`, `/views`, and `/<name>/cepv` routes, HTML composition indexing in the view library, and support for custom JS modules in `.cepv` ViewModels.

### Changed
- **Kanban Visual Redesign**: Compact header and toolbar, clearly bounded tinted column wells (with subtle dashed empty wells in swimlanes), denser card metadata layout, and sharper figure-ground separation between columns and cards.
- **Streamlined Model Browser & Narrow-Screen Filters**: Removed duplicate masthead/tabs in favor of global navigation, synced browser locale with the nav switch, and converted narrow-screen type filters into wrap-around pills.
- **Removed Default Standalone `/graph` Page**: Removed `/graph`, `/api/graph`, and `web/graph.{html,js}` + `web/style.css` (built-in `star-map` ViewModels remain available).
- **Relationship Graph & Query Improvements**: Dagre layered layout, edge weight/color styling, hover/click character card popovers, isolated-node grouping, and removal of the 100-row query cap.
- **Skill Documentation**: Documented Kanban swimlanes/card-grid options and automatic browser refresh on `.cep`/`.cepv` edits.

## [1.0.1] - 2026-12-03

### Added
- Quick CEPV view switcher in the presentation header.
- HarmonyOS PC release packaging support in CI.

## [1.0.0] - 2026-12-02

### Added
- Initial 1.0 release of Cepheus knowledge modeling runtime, CLI, MCP server, and built-in presentation views (`flow`, `graph`, `star-map`, `kanban`, `gantt`, `timeline`, `card`, `infographic`, `table`, `map`).
