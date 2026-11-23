# Presentation craft

Read [html presentations](html-presentations.md) first; that file owns the
contract. This file is how a custom HTML presentation earns its place, reads
well and gets checked. It applies only to that path. A builtin presentation
stays first choice, and nothing here licenses a site, navigation, landing page,
decorative header or dashboard.

## Reach for custom HTML only when a builtin view cannot carry the question

State the reason before writing the page; if none applies, use a builtin view.

- Two or more views must stay synchronized through one selection.
- A figure, diagram or annotated illustration must be drawn.
- A data table must sort, filter or export beyond `table`.
- An infographic page must hold a claim, a few numbers and one dominant visual
  together.
- A reference page is read non-linearly, with sections the reader returns to.

Otherwise use `flow`, `timeline`, `table`, `graph`, `star-map`, `map`, `card`
or `kanban`. Two pages for two claims beat one page that does both.

## The page

- Five-second test: `<title>`, one `<h1>`, and one framing sentence that
  states the claim or the question. The headline is a proposition, not a topic:
  "Latency doubled after the cache change", not "Latency analysis". The reader
  should know what the page argues before any detail.
- One page, one claim. Sections, annotations and sources serve that claim; a
  second claim gets its own presentation or a `<details>`.
- Reading order: claim → dominant visual → annotations → evidence. Detail on
  selection, not on the surface.
- Keep the explanation beside the visual it explains. A caption states the
  takeaway ("`/search` is the outlier", "the second stage fails closed"), not
  "Figure 1".
- No hero, logo placeholder, welcome text or repeated title. The title is the
  title.
- Navigation only for a page the reader returns to; then a jump list, not
  site chrome.

## Type and tokens

Documents: serif body at 17px/1.55, 60–75 characters per line, one accent.
Dense tools and tables: sans at 14px/1.4, full width, tighter spacing.
Chinese and Latin need their own fallbacks in both stacks.

```css
:root {
  --bg: #fafaf7; --surface: #fff; --ink: #1a1a1f; --ink-soft: #555560;
  --rule: #e7e5df; --accent: #6b5bd2; --warn: #d97706;
  --danger: #b91c1c; --ok: #15803d;
  --serif: "Source Han Serif SC", "Noto Serif CJK SC", Songti SC,
           Charter, Georgia, serif;
  --sans: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC",
          Inter, system-ui, sans-serif;
  --mono: ui-monospace, "JetBrains Mono", Menlo, monospace;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #0e0e12; --surface: #16161c; --ink: #f1f1f4;
    --ink-soft: #a8a8b3; --rule: #2a2a32; --accent: #a78bfa;
  }
}
:root[data-theme="dark"] {
  --bg: #0e0e12; --surface: #16161c; --ink: #f1f1f4;
  --ink-soft: #a8a8b3; --rule: #2a2a32; --accent: #a78bfa;
}
html { background: var(--bg); color: var(--ink); }
body { font: 17px/1.55 var(--serif); max-width: 70ch; margin: 3rem auto;
       padding: 0 1.25rem; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
h1 { font-size: 2.1rem; line-height: 1.15; letter-spacing: -0.01em; }
h2 { font-size: 1.35rem; margin-top: 2.2em; }
table { border-collapse: collapse; width: 100%; }
th, td { padding: .5rem .75rem; border-bottom: 1px solid var(--rule);
         text-align: left; vertical-align: top; }
.nums { font-variant-numeric: tabular-nums; text-align: right; }
```

Color carries meaning: severity, status, category, series, change. A hue that
carries no meaning is decoration and should be removed. Body text keeps 4.5:1
contrast in both themes; "muted" means lighter weight or size, not gray on
gray. Labels name the entity and the unit.

## Composition patterns

Pick the composition from the reader's task before styling anything.

| Page | Composition |
| --- | --- |
| Infographic | Claim line, 3–5 numbers, one dominant visual, 2–4 annotations, sources |
| Comparison | Columns are options, rows are criteria, one deciding row emphasized |
| Process | Drawn stages, one happy path, exceptions collapsed, a legend |
| Timeline | A real spine with timestamps, detail beside the selected event |
| Status | 3–5 measures, one chart, a detail table, asks separated |
| Explainer | TL;DR, one figure or demo, comparison against the naive approach |

### Infographic blocks

An infographic is assembled from a small vocabulary of blocks. Pick blocks from
the content shape; do not invent a new metaphor for every page. These caps are
binding, not aspirational.

| Block | Shape | Cap |
| --- | --- | --- |
| Stat strip | Label, value, unit, baseline per tile | 3–5 tiles |
| Comparison matrix | Options as columns, criteria as rows | 4 options × 7 criteria |
| Timeline spine | Timestamp, event, evidence beside the moment | 12 events |
| Process flow | Drawn stages, one happy path, collapsed exceptions | 9 nodes |
| Annotated figure | One SVG, annotations pinned to what they explain | 2–4 notes |
| Small multiples | Same axes and scale across panels | 6 panels |
| Detail table | Sort, filter, row count, export | 15+ rows only |
| Callout | One sentence that changes the reading | 2 per page |

### Infographic page

The most compressed form, and the easiest to overbuild.

1. Title, then one sentence that gives away the point.
2. A stat strip of three to five numbers. Each has a label, a value with its
   unit, and a baseline ("2.1× the next endpoint", "of 212 rows"). A number
   without a comparison or a source is decoration.
3. One dominant visual — diagram, timeline or chart — occupying roughly half
   the page. It carries the claim; the numbers support it.
4. Two to four annotations pinned to the visual, one sentence each.
5. A footer with source, date, and coverage or uncertainty.

Rules: no icon decoration, no gauges, donuts, word clouds or 3D; at most two
callouts per page; do not repeat the same number as a tile, a bar and a
sentence. Group content into three to five sections, not twelve.

### Comparison

Columns hold the options, rows hold the criteria, cells hold comparable
values with units. Emphasize the one row that decides the choice. Missing data
is "unknown", never zero. Do not color every cell; color the differences that
matter.

### Timeline

A drawn spine with a timestamp for every event. Event spacing encodes elapsed
time only when it is proportional; otherwise label the axis "not to scale"
and keep step numbers. Put log excerpts or evidence beside the moment they
belong to, not in a block at the end.

### Process

Hand-place the nodes; automatic layout that tangles is worse than no figure.
One happy path in a distinct treatment, exceptions collapsed into a single
labelled branch, a legend, and arrows whose verbs match the relation. A
flowchart that needs forty nodes needs a different page.

## Charts

| Data | Form |
| --- | --- |
| Under a dozen numbers compared | Stat tiles or a short table |
| A trend | Line or area; a sparkline for one series in a report |
| Categories compared | Sorted horizontal bars, labels at the bar ends |
| Part-to-whole under five parts | Stacked bar, not a pie |
| A distribution | Histogram or dot strip |
| Two variables | Scatter |
| Many rows to search | Sortable, filterable table |
| A cross-tab | Heatmap with a legible scale |

- If the message cannot be stated in one sentence, the chart is not ready.
  Put that sentence in the caption.
- Bars start at zero and the unit is stated; no truncated axis, no gradient
  fill, no shadow, no rainbow palette.
- Label series directly where possible. Six series maximum; vary lightness as
  well as hue. Grid lines stay lighter than the data.
- Draw it as inline SVG: a bar is a `<rect>`, a line is a `<path>`. Include a
  `<title>`, theme ink via `currentColor` or tokens, and a hidden `<table>`
  with the same data.
- Missing is missing: show gaps or "unknown", never convert a null to zero.
- A chart never restates values that the dataset does not contain. Bind the
  dataset; do not type numbers into the page.

## Data tables

Past roughly fifteen rows: sortable headers, a text filter, a live row count,
sticky headers, and an export of the current filtered and sorted rows as CSV
or markdown. Forty lines of vanilla JS is enough; no table library. Numbers
right-aligned in tabular figures; rows under 40px tall.

## Diagrams

- Inline `<svg>` with `viewBox`, `currentColor`, round coordinates and grouped
  `<g>` elements labelled by meaning.
- Nodes focusable (`tabindex="0"`), open on Enter as well as click. Encode
  state with shape and color, not color alone.
- Type as `<text>`, never paths. No raster images of diagrams.
- A Copy SVG control only when the reader will paste the figure into another
  document; otherwise it is clutter.

## What the AI default looks like — avoid

- Cards everywhere, rounded and shadowed, on a gray field.
- A gradient hero, frosted glass, animated background.
- Emoji headings, decorative icon dividers.
- Several indigo or violet shades doing no work.
- Everything centered; a logo placeholder where a title belongs.
- Four giant numbers with no baseline, on a page that is not a dashboard.

Three of these in one page: restart the layout.

## Accessibility and print

- Landmarks (`header`, `main`, `aside`, `footer`), one `<h1>`, headings in
  order, `<html lang>`.
- Every control has a name; icon-only buttons get `aria-label`. Anything
  clickable is a button or link, or has keyboard handling for Enter and Space.
  No `outline: none` without a replacement.
- Color is never the only signal. Motion honors
  `prefers-reduced-motion: reduce`. Figures get `role="img"` and `<title>`;
  decoration is `aria-hidden="true"`.
- Counts and status updates use `aria-live="polite"`. Tables are real tables
  with `<th scope>` and a `<caption>`; collapsibles use `<details>`.
- Print: white background, 11pt, hide controls, avoid breaks inside figures
  and rows, print link targets, and open every `<details>` on `beforeprint`.

## Verify before delivering

Validation is not rendering. Run the whole check once; never skip both the
rendered check and the read-through.

1. `cepheus validate --presentation FILE` — spec, bindings, paths, queries.
2. `cepheus scene --presentation FILE` — datasets, coverage, truncation, views.
3. `cepheus serve --presentation FILE` — open the page at the intended embed
   size and walk it.
4. With a browser: screenshot desktop light, desktop dark and the narrow or
   embedded width; read the screenshots, not just the console.

```js
// verify.mjs — node verify.mjs http://127.0.0.1:<port>/p/<token>/<page>
import { chromium } from 'playwright';
const url = process.argv[2];
const shots = [
  { name: 'desktop-light', width: 1280, height: 900, scheme: 'light' },
  { name: 'desktop-dark',  width: 1280, height: 900, scheme: 'dark'  },
  { name: 'embed',         width: 400,  height: 800, scheme: 'light' },
];
const browser = await chromium.launch();
const errors = [];
for (const s of shots) {
  const page = await browser.newPage({
    viewport: { width: s.width, height: s.height }, colorScheme: s.scheme });
  page.on('pageerror', e => errors.push(`${s.name}: ${e.message}`));
  page.on('console', m => m.type() === 'error' && errors.push(`${s.name}: ${m.text()}`));
  await page.goto(url);
  await page.waitForTimeout(3000);
  const wide = await page.evaluate(() =>
    document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  if (wide) errors.push(`${s.name}: horizontal scroll`);
  await page.screenshot({ path: `verify-${s.name}.png`, fullPage: true });
  await page.close();
}
await browser.close();
console.log(errors.length ? errors.join('\n') : 'ok');
process.exit(errors.length ? 1 : 0);
```

Look at, in this order:

1. Nothing overflows or clips at 400px; no horizontal scroll.
2. Dark mode has readable text in prose, tables, `pre`, SVG and the info card.
3. The five-second test passes: title, claim line and the shape of the content
   are visible before scrolling.
4. Selection, hover and pinned info cards, keyboard focus and any export
   respond; the status element is not stuck on "Loading"; stale or partial
   coverage is visible where it changes the reading.
5. The console is clean.

No browser: read through your own output for structure, 400px wrapping, token
usage in both themes, script ids, working controls, real data, and fewer than
three default-AI tells. Fix, re-run, then deliver. Do not install a browser
without asking.

## Data honesty

Facts stay in `.cep`; the page explains consequences. Never copy queried
records into literals, never invent a number to fill a chart, and never let a
prose figure drift from the bound dataset. Where a view is truncated, partial
or uncertain, say so where it changes the interpretation, not only in the
footer.
