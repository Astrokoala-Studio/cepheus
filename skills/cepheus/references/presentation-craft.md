# Presentation craft

This file covers visual craft, typography, data-ink discipline, and verification for **custom views (`*.view.js` bound to a `.cepv` ViewModel)** and **custom HTML presentations** (see [views.md](views.md) and [html presentations](html-presentations.md) for the contracts). Nothing here licenses website chrome, landing pages, decorative headers, or bloated dashboards — Cepheus already provides navigation and theming.

## When to build a custom view

Prefer a **custom `*.view.js` view** (bound via a `.cepv` ViewModel) whenever built-in views would flatten or distort the reader's question — for example:

- A 2×2 tradeoff matrix, waterfall, funnel, gap chart, or before/after diff.
- A domain-specific figure, diagram, or annotated illustration.
- A structured multi-dimension comparison where `table` or `card` hides the deciding contrast.
- An infographic layout combining a claim, 3–5 numbers, and one dominant visual.

Reach for a **custom HTML presentation** only when two or more views must synchronize through one shared selection or the page needs an editorial prose-plus-exhibits layout.

Do **not** fall back to `table` or `kanban` out of convenience when a tailored `*.view.js` view would answer the question more clearly. Two focused views for two claims beat one cluttered view that does both.

## The page

- Five-second test: `<title>`, one `<h1>`, and one framing sentence that
  states the claim or the question. The headline is a proposition, not a topic:
  "Latency doubled after the cache change", not "Latency analysis". The reader
  should know what the page argues before any detail.
- One page, one claim. Sections, annotations and sources serve that claim; a
  second claim gets its own presentation or a `<details>`.
- Across a set of pages, the titles alone should form one argument; a repeated
  or contradictory claim means the set needs work, not the styling.
- Reading order: claim → dominant visual → annotations → evidence. Detail on
  selection, not on the surface.
- Keep the explanation beside the visual it explains. A caption states the
  takeaway ("`/search` is the outlier", "the second stage fails closed"), not
  "Figure 1".
- No hero, logo placeholder, welcome text or repeated title. The title is the
  title.
- Navigation only for a page the reader returns to; then a jump list, not
  site chrome.

## Page forms

Three forms cover most custom HTML pages. Pick one; a page that mixes them
usually holds two claims.

| Form | Shape | Caps |
| --- | --- | --- |
| Poster | Header, one centerpiece at 60–70% of the height, quieter supports, legend, footer takeaway | 1 centerpiece, 4 supports, 18-word tagline |
| Editorial | Claim line, 60–75ch prose column, one or two exhibits, margin notes or glossary | 2 exhibits, 1 sidebar |
| Compact card | Hook line, two or three blocks, source | 3 blocks, 50 words, 5-second read |

- **Poster.** The centerpiece is the thing; supports use hairline panels and
  never accent fills. Put the legend below the stage, not inside the figure.
  The footer states the so-what in one line. Two centerpieces is a different
  page.
- **Editorial.** The argument is the spine. Place each exhibit inside the
  column at the point it is used, and prefer a marginal glossary to a bottom
  one. No cards.
- **Compact card.** The right form when the reader needs one takeaway. If it
  needs a fourth block, it is no longer compact.

## Type and tokens

Documents: serif body at 17px, 60–75 characters per line, one accent; line
height 1.7 by default, 1.75–1.9 for CJK prose.
Dense tools and tables: sans at 14px/1.4, full width, tighter spacing.
Chinese and Latin need their own fallbacks in both stacks. The client applies the reader’s saved palette to the document root. Use `--cp-bg`, `--cp-surface`, `--cp-fg`, `--cp-muted`, `--cp-line` and `--cp-accent-ink` in HTML and SVG. Use `--cp-series-1` through `--cp-series-8` for categories. For Canvas, read `userTheme().colors` from `/cepheus/theme.js` and redraw on the exported `themeChange` event.

```css
:root {
  --serif: "Source Han Serif SC", "Noto Serif CJK SC", Songti SC,
           Charter, Georgia, serif;
  --sans: "Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC",
          Inter, system-ui, sans-serif;
  --mono: ui-monospace, "JetBrains Mono", Menlo, monospace;
}
html { background: var(--cp-bg); color: var(--cp-fg); }
body { font: 17px/1.7 var(--serif); max-width: 70ch; margin: 3rem auto;
       padding: 0 1.25rem; text-wrap: pretty; }
:focus-visible { outline: 2px solid var(--cp-accent); outline-offset: 2px; }
h1 { font-size: 2.1rem; line-height: 1.2; }
h2 { font-size: 1.35rem; margin-top: 2.2em; }
table { border-collapse: collapse; width: 100%; }
th, td { padding: .5rem .75rem; border-bottom: 1px solid var(--cp-line);
         text-align: left; vertical-align: top; }
.nums { font-variant-numeric: tabular-nums; text-align: right; }
```

Color carries meaning: severity, status, category, series, change. A hue that
carries no meaning is decoration and should be removed. Body text keeps 4.5:1
contrast in both themes; "muted" means lighter weight or size, not gray on
gray. Labels name the entity and the unit.

CJK rules:

- Body text sets 1.75–1.9 line height (Latin 1.55–1.65); left-align, never
  justify Chinese, and never letter-space it.
- Closing punctuation never starts a line: keep `line-break: strict` and let
  `。、）」` hang. When hand-tuning, break at phrase boundaries, not inside a
  term.
- Keep a space between Chinese and Latin or numeric tokens in authored copy,
  and use it consistently.
- No synthetic bold for CJK; use a real weight or a size step.

## Emphasis and ink

Emphasis is ranked: solid fill > outline > accent text > bold > regular.
Reserve the strongest rung for the one element that carries the claim; cap
strong emphasis at one or two elements per page; never stack rungs on the same
element.

Every mark carries information. No decorative bars — no kicker stroke above a
headline, no left-edge accent bar on a card. No fill plus border on one box.
No vertical rule between columns where whitespace separates them. No legend
where a direct label works. No icon that does not encode a category.

## Content compositions

Pick the composition from the reader's task before styling anything.

| Page | Composition |
| --- | --- |
| Infographic | Claim line, 3–5 numbers, one dominant visual, 2–4 annotations, sources |
| Comparison | Columns are options, rows are criteria, one deciding row emphasized |
| Process | Drawn stages, one happy path, exceptions collapsed, a legend |
| Timeline | A real spine with timestamps, detail beside the selected event |
| Status | 3–5 measures, one chart, a detail table, asks separated |
| Explainer | TL;DR, one figure or demo, comparison against the naive approach |

### Analytical forms

Use one only when it answers a question that a table or timeline cannot. Caps
keep the form readable.

| Form | Answers | Cap |
| --- | --- | --- |
| Waterfall | What moved the total, and by how much | 5–7 steps |
| Gap | How far the current state is from the target | 1 measure, 2 markers |
| Before / after | What changed between two states | 2 states, 4 dimensions |
| 2×2 | Which options to prioritize on two criteria | 6 items |
| Gantt | What happens when, and for how long | 8 rows |
| Fishbone | What could cause one effect | 5 branches |
| Funnel | Where stages lose volume | 5 stages |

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
| Callout | One sentence, no card | 2 per page |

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

## Copy budget

- Headline: one proposition, about 20 Chinese characters or 40 Latin
  characters. Never two claims joined by "and".
- Body: one or two lines per block; sub-items one line.
- Compact page: 50 words total; each block at most 12 words.
- When copy does not fit, cut words or split the page. Never shrink reading
  text below 14px or chrome below 12px.

## Charts

Name the comparison before choosing a form. If the reader is not comparing
components, items, time, a distribution or a correlation, a chart is probably
not the answer.

| Comparison | Question |
| --- | --- |
| Component | What makes up the whole? |
| Item | Which is larger? |
| Time series | What changed? |
| Distribution | How is it spread? |
| Correlation | Do two variables move together? |

Then pick the form:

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
- Bars start at zero, with an explicit `0` tick and the unit stated; no
  truncated axis, no gradient fill, no shadow, no rainbow palette.
- Accent carries the argument, grey carries context, red only loss or risk.
  Signed data uses a diverging ramp anchored at zero.
- Label series directly where possible. Six series maximum; vary lightness as
  well as hue. Grid lines stay lighter than the data.
- Draw it as inline SVG: a bar is a `<rect>`, a line is a `<path>`. Include a
  `<title>`, theme ink via `currentColor` or tokens, and a hidden `<table>`
  with the same data.
- Truncated labels end in an ellipsis and keep the full string in a `<title>`.
  Put the source and period under the chart.
- Small multiples repeat one chart across panels with shared axes and scale;
  highlight one panel, not every panel.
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

## Quality gate

Score each page out of 12, two points per dimension. Below 10, revise before
delivering.

| Dimension | Two points when |
| --- | --- |
| Message | The headline answers a decision question and the visual supports one implication. |
| Data integrity | Values, units, sources and assumptions are explicit; missing data is marked. |
| Hierarchy | The eye lands on the claim, the key number, then the implication; at most two strong emphases. |
| Data-ink | Removing any mark would lose information; proportions match the data; zero is marked. |
| Portability | It renders at the embed size with no external CDN or build dependency and no implied feature. |
| Safety | No invented fact, no color-only meaning, no claim of verification that did not happen. |

Blocking gates; fix any regardless of score:

- a number or label that is not from the bound dataset;
- a proportion that contradicts the data — a truncated axis, an area that is
  not proportional, a part-to-whole that does not sum;
- meaning that depends on color alone;
- truncated text without an ellipsis and the full value in a title;
- a chart or table that implies more coverage than the dataset has, without
  saying so;
- the reader or decision is not named; put it in `audience` and `purpose`.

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
