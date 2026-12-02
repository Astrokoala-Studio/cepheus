// The table is a paged, sortable index rather than a dumped result set: it
// holds one bounded page, freezes the column labels, and keeps only the rows
// inside the viewport. Paging, sorting and search re-run the view model's own
// query against the runtime, so the model stays the single source of facts.
import { isMissing, renderValue } from '/cepheus/client.js';

const MIN_PAGE = 50, MAX_PAGE = 200, OVERSCAN = 4;

const keyOf = (column) => (column?.meta
  ? `$${column.meta}`
  : (column?.property ?? []).join('.'));

function labelOf(column, labels, index) {
  const supplied = Array.isArray(labels) ? labels[index] : null;
  if (typeof supplied === 'string' && supplied) return supplied;
  return column?.meta ? column.meta : (column?.property ?? []).join(' / ');
}

function plainText(value) {
  if (isMissing(value) || value === null) return '';
  if (Array.isArray(value)) return value.map(plainText).filter(Boolean).join(' · ');
  if (typeof value === 'object') {
    if (typeof value.$ref === 'string') return value.$ref;
    return JSON.stringify(value.$map ?? value);
  }
  return String(value);
}

const STYLE = `
:where(.ct-root){--ct-row:54px;--ct-ink:light-dark(#1f2b30,#e9ecea);--ct-muted:light-dark(#6c7a72,#9aa69f);--ct-faint:light-dark(#93a099,#7d8b83);--ct-line:light-dark(#e3e8e4,#2a3230);--ct-rule:light-dark(#c9d3cd,#3b4541);--ct-tint:light-dark(#e5e9e6,#1f2724);--ct-hover:light-dark(#f4f4ed,#222a27);--ct-stripe:light-dark(#fbfcfb,#191f1d);--ct-accent:light-dark(#a44126,#6fd3b3);--ct-accent-soft:light-dark(#e6f1ec,#1e3a32);--ct-mono:ui-monospace,"Cascadia Mono","JetBrains Mono","SFMono-Regular",Consolas,monospace;--ct-ui:system-ui,-apple-system,"Segoe UI","Microsoft YaHei UI",sans-serif;color-scheme:inherit}
:where(.ct-root){display:flex;flex-direction:column;height:100%;min-height:0;color:var(--ct-ink);font-family:var(--ct-ui)}
:where(.ct-root.dense){--ct-row:38px}
:where(.ct-bar){display:flex;align-items:center;gap:12px;padding:9px 14px;min-height:46px;flex:0 0 auto}
:where(.ct-search){position:relative;display:flex;align-items:center;flex:1 1 260px;max-width:320px;min-width:160px}
:where(.ct-search svg){position:absolute;left:9px;width:13px;height:13px;pointer-events:none;opacity:.55;color:var(--ct-muted)}
:where(.ct-input){width:100%;height:30px;padding:0 26px 0 28px;border:1px solid var(--ct-rule);border-radius:7px;background:light-dark(#fff,#151a18);color:inherit;font:12.5px/1.3 var(--ct-ui);outline:none;transition:border-color .12s ease,box-shadow .12s ease}
:where(.ct-input)::placeholder{color:var(--ct-faint)}
:where(.ct-input):focus{border-color:var(--ct-accent);box-shadow:0 0 0 3px var(--ct-accent-soft)}
:where(.ct-input)::-webkit-search-cancel-button{display:none}
:where(.ct-clear){position:absolute;right:6px;width:18px;height:18px;display:grid;place-items:center;border:0;border-radius:50%;background:var(--ct-tint);color:var(--ct-muted);font:12px/1 var(--ct-ui);cursor:pointer;padding:0}
:where(.ct-clear):hover{color:var(--ct-ink);background:var(--ct-accent-soft)}
:where(.ct-clear[hidden]){display:none!important}
:where(.ct-subline){margin:0;padding:0 14px 8px;font:11.5px/1.55 var(--ct-ui);color:var(--ct-muted);flex:0 0 auto;overflow:hidden;text-overflow:ellipsis}
:where(.ct-subline[hidden]){display:none!important}
:where(.ct-meta){margin-left:auto;display:flex;align-items:baseline;gap:6px;font:11px/1 var(--ct-mono);color:var(--ct-muted);white-space:nowrap}
:where(.ct-meta strong){font-size:13px;font-weight:600;color:var(--ct-ink)}
:where(.ct-viewport){flex:1 1 auto;min-height:0;padding:0 12px;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable;outline:none;border-top:1px solid var(--ct-line)}
:where(.ct-viewport):focus-visible{box-shadow:inset 0 0 0 2px var(--ct-accent-soft)}
:where(.ct-table){width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;text-align:left}
:where(.ct-table caption){caption-side:bottom;text-align:left;padding:8px 14px 10px;font:10.5px/1.5 var(--ct-ui);letter-spacing:.02em;color:var(--ct-faint)}
:where(.ct-table thead th){position:sticky;top:0;z-index:2;padding:0;background:var(--ct-tint);box-shadow:inset 0 -1px 0 var(--ct-rule);vertical-align:middle}
:where(.ct-head){display:flex;align-items:center;gap:6px;width:100%;height:34px;padding:0 14px;border:0;background:none;color:light-dark(#55635b,#a7b3ac);font:600 10.5px/1 var(--ct-ui);letter-spacing:.12em;text-transform:uppercase;text-align:left;cursor:default;overflow:hidden;white-space:nowrap}
:where(.ct-head.sortable){cursor:pointer}
:where(.ct-head.sortable):hover{color:var(--ct-accent);background:var(--ct-accent-soft)}
:where(.ct-head):focus-visible{outline:2px solid var(--ct-accent);outline-offset:-3px}
:where(.ct-head span){overflow:hidden;text-overflow:ellipsis}
:where(.ct-arrow){flex:0 0 auto;width:10px;text-align:center;color:var(--ct-faint);font:10px/1 var(--ct-mono);opacity:.4}
:where(.ct-head[aria-sort]) .ct-arrow{opacity:1;color:var(--ct-accent)}
:where(.ct-row){height:var(--ct-row)}
:where(.ct-row td){padding:6px 14px;vertical-align:middle;border-bottom:1px solid var(--ct-line);overflow:hidden;transition:background-color .12s ease}
:where(.ct-row[data-parity="1"] td){background:var(--ct-stripe)}
:where(.ct-row:hover td){background:var(--ct-hover)}
:where(.ct-row:hover td:first-child){box-shadow:inset 2px 0 0 var(--ct-accent)}
:where(.ct-cell){margin:0;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;max-height:calc(var(--ct-row) - 10px);font:12.5px/1.45 var(--ct-ui);color:var(--ct-ink);overflow-wrap:anywhere}
:where(.ct-cell.empty){color:var(--ct-faint)}
:where(.ct-cell.token){display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.55;max-height:none}
:where(.ct-id){display:inline-block;max-width:100%;padding:0;border:0;background:none;color:var(--ct-accent);font:12px/1.4 var(--ct-mono);letter-spacing:-.01em;text-align:left;text-decoration:underline dotted;text-underline-offset:3px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:top}
:where(.ct-id):hover{text-decoration-style:solid}
:where(.ct-id):focus-visible{outline:2px solid var(--ct-accent);outline-offset:1px;border-radius:3px}
:where(.ct-cell .cepheus-reference){color:var(--ct-accent);font:inherit;text-decoration:underline dotted;text-underline-offset:3px}
:where(.ct-pad td){padding:0;border:0;background:none}
:where(.ct-note){margin:0;padding:0 14px 9px;font:11px/1.6 var(--ct-ui);color:var(--ct-muted);flex:0 0 auto}
:where(.ct-note[data-error="true"]){color:light-dark(#a2462f,#e8a08c)}
:where(.ct-note[hidden]){display:none!important}
:where(.ct-more td){height:var(--ct-row);padding:0 14px;border-bottom:1px solid var(--ct-line);font:10.5px/1 var(--ct-mono);letter-spacing:.08em;text-transform:uppercase;color:var(--ct-faint)}
:where(.ct-more td)::after{content:"";display:inline-block;width:5px;height:5px;margin-left:8px;border-radius:50%;background:var(--ct-accent);animation:ct-pulse 1.1s ease-in-out infinite}
 .ct-root .ct-bar{padding:14px clamp(10px,2.5%,30px);background:light-dark(#f0f1ea,#1e282a);border-bottom:2px solid var(--ct-ink);flex-wrap:wrap}
.ct-root .ct-viewport{padding:0 clamp(10px,2.5%,30px)}.ct-root .ct-head{letter-spacing:.05em;color:var(--ct-ink);font-size:11px}
.ct-root .ct-meta strong{font-size:22px}.ct-root .ct-density{border:1px solid var(--ct-rule);border-radius:4px;padding:5px 8px;background:var(--ct-tint);color:var(--ct-ink);cursor:pointer}.ct-root .ct-density[aria-pressed=true]{background:var(--ct-ink);color:var(--ct-tint)}
.ct-root .ct-cell{font-size:13px}.ct-root .ct-id{font-weight:600}
@keyframes ct-pulse{0%,100%{opacity:.25;transform:scale(.8)}50%{opacity:1;transform:scale(1)}}
:where(.ct-empty-row td){height:calc(var(--ct-row) * 2);padding:0 14px;border-bottom:1px solid var(--ct-line);font:12px/1.5 var(--ct-ui);color:var(--ct-muted)}
@media(prefers-reduced-motion:reduce){:where(.ct-more td)::after{animation:none;opacity:.6}}
`;

export function mount(element, initial) {
  let props = initial;
  const options = initial.options ?? {};
  const zh = String(options.locale ?? document.documentElement.lang ?? '')
    .toLowerCase().startsWith('zh');
  const words = zh
    ? { search: '搜索名称、字段或内容', clear: '清除搜索', empty: '没有匹配的记录', loading: '载入中', rows: '条', partial: '仅显示部分结果' }
    : { search: 'Search names, fields or text', clear: 'Clear search', empty: 'No matching records', loading: 'Loading', rows: 'rows', partial: 'Partial results' };

  const root = document.createElement('div');
  root.className = 'ct-root';
  if (options.density === 'compact') root.classList.add('dense');
  const bar = document.createElement('div'); bar.className = 'ct-bar';
  const searchBox = document.createElement('label'); searchBox.className = 'ct-search';
  searchBox.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10.4 10.4 L14 14" stroke="currentColor" stroke-width="1.6"/></svg>';
  const input = document.createElement('input');
  input.type = 'search'; input.className = 'ct-input'; input.spellcheck = false;
  input.placeholder = options.searchPlaceholder ?? words.search;
  input.setAttribute('aria-label', options.searchPlaceholder ?? words.search);
  const clear = document.createElement('button');
  clear.type = 'button'; clear.className = 'ct-clear'; clear.textContent = '×';
  clear.hidden = true; clear.setAttribute('aria-label', words.clear);
  searchBox.append(input, clear);
  const meta = document.createElement('div'); meta.className = 'ct-meta';
  const density = document.createElement('button');
  density.type = 'button'; density.className = 'ct-density';
  density.textContent = zh ? '紧凑行距' : 'Compact rows';
  density.setAttribute('aria-pressed', String(root.classList.contains('dense')));
  density.addEventListener('click', () => {
    const dense = root.classList.toggle('dense');
    density.setAttribute('aria-pressed', String(dense));
    measure(); lastFirst = -1; renderWindow();
  });
  bar.append(searchBox, meta, density);
  const viewport = document.createElement('div');
  viewport.className = 'ct-viewport'; viewport.tabIndex = 0;
  viewport.setAttribute('role', 'region');
  viewport.setAttribute('aria-label', initial.scene?.presentation?.title ?? 'Table');
  const table = document.createElement('table'); table.className = 'cepheus-table ct-table';
  const caption = document.createElement('caption'); caption.hidden = true;
  const head = document.createElement('thead'), body = document.createElement('tbody');
  table.append(caption, head, body);
  viewport.append(table);
  const note = document.createElement('p');
  note.className = 'ct-note'; note.hidden = true; note.setAttribute('role', 'status');
  const subline = document.createElement('p'); subline.className = 'ct-subline';
  const captionText = typeof options.caption === 'string' ? options.caption.trim() : '';
  subline.textContent = captionText;
  subline.hidden = !captionText;
  root.append(bar, subline, viewport, note);
  const style = document.createElement('style'); style.textContent = STYLE;
  root.prepend(style);
  element.replaceChildren(root);

  const state = {
    columns: [], labels: [], rows: [], cursor: null, origin: null, dataset: null,
    sort: null, search: '', total: null, loading: false, queryable: false, pageSize: MAX_PAGE,
  };
  let pool = [];
  const rendered = new Map();
  let controller = null, searchTimer = 0, rowHeight = 54, headerHeight = 34, generation = 0, lastFirst = -1;
  let resize = null;

  const computed = getComputedStyle(root);
  function measure() {
    rowHeight = parseFloat(computed.getPropertyValue('--ct-row')) || 54;
    headerHeight = head.offsetHeight || 34;
  }

  function request(body) {
    const parameters = new URLSearchParams();
    if (props.project != null) parameters.set('project', props.project);
    return fetch(`/api/query?${parameters}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: controller?.signal,
    }).then(async (response) => {
      const payload = await response.json();
      if (!response.ok || !payload.ok) throw new Error(payload.error?.message ?? 'Query failed.');
      return payload.result;
    });
  }

  function queryBody(cursor) {
    if (!state.queryable) return null;
    // Untouched order reuses the evaluated query verbatim: a cursor is bound to
    // the exact query that produced it, so even an equivalent rewrite breaks it.
    const query = servedOrder() ? { ...state.origin.query } : { ...state.origin.query };
    delete query.aggregate;
    if (!servedOrder()) {
      if (state.sort) {
        query.sort = { [state.sort.key]: state.sort.dir };
        if (state.sort.key !== '$id') query.sort.$id = 1;
      }
      if (state.search) {
        query.where = query.where
          ? { $and: [query.where, { $search: state.search }] }
          : { $search: state.search };
      }
    }
    const body = { query, limit: state.pageSize };
    if (cursor) body.cursor = cursor;
    return body;
  }

  function countBody() {
    const query = state.origin?.query ?? {};
    const count = { from: query.from ?? 'objects' };
    if (query.type) count.type = query.type;
    if (query.where) count.where = query.where;
    if (state.search) {
      count.where = count.where
        ? { $and: [count.where, { $search: state.search }] }
        : { $search: state.search };
    }
    count.aggregate = { op: 'count' };
    return { query: count, limit: MIN_PAGE };
  }

  function servedOrder() {
    if (!state.origin) return false;
    if (state.search) return false;
    const [key, dir] = Object.entries(state.origin.query.sort ?? {})[0] ?? [];
    if (!state.sort) return !key || key === '$id';
    return key === state.sort.key && (dir ?? 1) === state.sort.dir;
  }

  function renderMeta() {
    meta.replaceChildren();
    const strong = document.createElement('strong');
    strong.textContent = String(state.rows.length);
    const rest = document.createElement('span');
    if (!state.queryable) {
      rest.textContent = words.rows;
      meta.append(strong, rest);
      return;
    }
    rest.textContent = state.total == null ? words.rows : `/ ${state.total} ${words.rows}`;
    meta.append(strong, rest);
  }

  // Widths follow what the columns actually hold: an identifier column stays
  // narrow, prose columns get room. Only a small sample is measured, so a
  // 100k-row model costs the same as a 50-row page.
  function widths() {
    if (Array.isArray(options.columnWidths) && options.columnWidths.length) {
      return options.columnWidths.map((width) =>
        width == null ? null : (typeof width === 'number' ? `${width}px` : String(width)));
    }
    const sample = state.rows.slice(0, 24);
    const weights = state.columns.map((_, index) => {
      const lengths = sample
        .map((row) => plainText(row?.[index]).length)
        .filter((length) => length > 0)
        .sort((a, b) => a - b);
      const middle = lengths.length ? lengths[Math.floor(lengths.length / 2)] : 10;
      return Math.max(7, Math.min(46, middle));
    });
    const sum = weights.reduce((total, weight) => total + weight, 0) || 1;
    const raw = weights.map((weight) => (weight / sum) * 100);
    const first = Math.max(22, Math.min(34, raw[0]));
    const restSum = raw.slice(1).reduce((total, value) => total + value, 0) || 1;
    const rest = raw.slice(1).map((value) => Math.max(13, (value / restSum) * (100 - first)));
    const scale = (100 - first) / (rest.reduce((total, value) => total + value, 0) || 1);
    return [`${first}%`, ...rest.map((value) => `${value * scale}%`)];
  }

  function renderHead() {
    head.replaceChildren();
    if (!state.columns.length) return;
    const tr = document.createElement('tr');
    const layout = widths();
    state.columns.forEach((column, index) => {
      const th = document.createElement('th');
      th.scope = 'col';
      if (layout[index]) th.style.width = layout[index];
      const sortable = Boolean(state.queryable && keyOf(column));
      const button = document.createElement('button');
      button.type = 'button';
      button.className = sortable ? 'ct-head sortable' : 'ct-head';
      button.disabled = !sortable;
      const text = document.createElement('span');
      text.textContent = labelOf(column, state.labels, index);
      const arrow = document.createElement('i');
      arrow.className = 'ct-arrow'; arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '↕';
      button.append(text, arrow);
      if (sortable) button.addEventListener('click', () => toggleSort(column));
      if (state.sort?.key === keyOf(column)) {
        th.setAttribute('aria-sort', state.sort.dir === 1 ? 'ascending' : 'descending');
        arrow.textContent = state.sort.dir === 1 ? '↑' : '↓';
      } else {
        th.setAttribute('aria-sort', 'none');
      }
      th.append(button);
      tr.append(th);
    });
    head.append(tr);
    measure();
  }

  function makeRow() {
    const tr = document.createElement('tr');
    tr.className = 'ct-row';
    const cells = state.columns.map(() => {
      const td = document.createElement('td');
      const cell = document.createElement('div');
      cell.className = 'ct-cell';
      td.append(cell);
      tr.append(td);
      return { td, cell };
    });
    tr.ctCells = cells;
    return tr;
  }

  function fillRow(tr, index) {
    const row = state.rows[index];
    tr.dataset.parity = index % 2 ? '1' : '0';
    tr.ctCells.forEach(({ td, cell }, columnIndex) => {
      const value = row?.[columnIndex];
      cell.classList.remove('empty');
      cell.replaceChildren();
      td.removeAttribute('title');
      if (isMissing(value) || value == null || (Array.isArray(value) && value.length === 0)) {
        cell.textContent = '—';
        cell.classList.add('empty');
        return;
      }
      if (state.columns[columnIndex]?.meta === 'id' && typeof value === 'string') {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'ct-id'; button.textContent = value;
        button.addEventListener('click', () => props.context.select({ id: value }));
        cell.append(button);
      } else {
        renderValue(cell, value);
      }
      const text = plainText(value);
      // Identifier-shaped values (module ids, punctuation-free tokens) stay on
      // one line and ellipsize; prose keeps its two-line clamp.
      const token = text.length <= 56 && /^[\w@$:.\-]+$/.test(text);
      cell.classList.toggle('token', token);
      if (token || text.length > 120 || text.includes('\n')) td.title = text;
    });
  }

  function padRow(height) {
    const tr = document.createElement('tr');
    tr.className = 'ct-pad';
    const td = document.createElement('td');
    td.colSpan = Math.max(1, state.columns.length);
    td.style.height = `${height}px`;
    tr.append(td);
    return tr;
  }

  function messageRow(text, className) {
    const tr = document.createElement('tr');
    tr.className = className;
    const td = document.createElement('td');
    td.colSpan = Math.max(1, state.columns.length);
    td.textContent = text;
    tr.append(td);
    return tr;
  }

  // The window is a pure function of scroll position, so a scroll only needs a
  // repaint when it crosses a row boundary: one render per row, synchronously,
  // so a fast scroll or a parked animation frame never leaves a blank body.
  function bounds() {
    const count = state.rows.length;
    const visible = Math.ceil((viewport.clientHeight || rowHeight) / rowHeight) + 1;
    const scroll = viewport.scrollTop - headerHeight;
    const first = Math.max(0, Math.floor(Math.max(0, scroll) / rowHeight) - OVERSCAN);
    return { first, last: Math.min(count, first + visible + OVERSCAN * 2), count };
  }

  function renderWindow() {
    const { first, last, count } = bounds();
    for (const [index, tr] of [...rendered]) {
      if (index < first || index >= last) {
        tr.remove(); pool.push(tr); rendered.delete(index);
      }
    }
    const rows = [padRow(first * rowHeight)];
    for (let index = first; index < last; index++) {
      let tr = rendered.get(index);
      if (!tr) {
        tr = pool.pop() ?? makeRow();
        rendered.set(index, tr);
        fillRow(tr, index);
      }
      rows.push(tr);
    }
    if (state.loading) rows.push(messageRow(`${words.loading}…`, 'ct-more'));
    else if (count === 0) rows.push(messageRow(words.empty, 'ct-empty-row'));
    rows.push(padRow(Math.max(0, count - last) * rowHeight));
    body.replaceChildren(...rows);
    lastFirst = first;
  }

  function paint() {
    if (bounds().first !== lastFirst || !rendered.size) renderWindow();
  }

  function setNote(text, error = false) {
    note.textContent = text;
    note.hidden = !text;
    note.dataset.error = String(error);
  }

  async function load(reset) {
    const ticket = ++generation;
    controller?.abort();
    controller = new AbortController();
    setNote('');
    try {
      if (reset) {
        state.rows = [];
        state.cursor = null;
        state.total = null;
        pool = [];
        rendered.clear();
        state.loading = true;
        renderWindow();
      }
      let page = null;
      if (reset && state.origin && servedOrder()) {
        // The scene already ran this exact query: reuse its page and its cursor.
        state.rows = state.origin.rows ?? [];
        state.cursor = state.origin.nextCursor ?? null;
        state.loading = false;
        renderWindow();
      } else {
        page = await request(queryBody(reset ? null : state.cursor));
        if (ticket !== generation) return;
        state.loading = false;
        state.rows = reset ? (page.rows ?? []) : state.rows.concat(page.rows ?? []);
        // Only a cursor issued for this body may continue it.
        state.cursor = page.nextCursor ?? null;
      }
      if (reset) {
        const count = await request(countBody()).catch(() => null);
        if (ticket !== generation) return;
        if (count && typeof count.count === 'number') state.total = count.count;
      }
      renderMeta();
      if (reset) renderHead();
      renderWindow();
      // A short page inside a tall viewport never scrolls: keep pulling until
      // the table can actually scroll or the query runs out.
      if (state.cursor && !state.loading
          && viewport.scrollHeight <= viewport.clientHeight + rowHeight) load(false);
    } catch (error) {
      if (error.name === 'AbortError') return;
      if (ticket !== generation) return;
      state.loading = false;
      // A cursor dies with the model revision; restart from its first page.
      if (/REVISION_CHANGED|expired/i.test(error.message)) {
        state.origin = null;
        return load(true);
      }
      setNote(error.message, true);
      renderWindow();
    }
  }

  function maybeMore() {
    if (!state.queryable || state.loading || !state.cursor) return;
    const remaining = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    if (remaining < rowHeight * 6) load(false);
  }

  function toggleSort(column) {
    const key = keyOf(column);
    if (!key || !state.queryable) return;
    state.sort = state.sort?.key === key && state.sort.dir === 1
      ? { key, dir: -1 }
      : { key, dir: 1 };
    load(true);
  }

  function applySearch(value) {
    const next = value.trim();
    clear.hidden = !next;
    if (next === state.search) return;
    state.search = next;
    viewport.scrollTop = 0;
    load(true);
  }

  function adopt(dataset) {
    state.dataset = dataset ?? null;
    state.columns = dataset?.columns ?? [];
    state.labels = Array.isArray(options.labels) ? options.labels : [];
    state.queryable = Boolean(dataset?.query?.from);
    state.origin = state.queryable ? dataset : null;
    state.pageSize = Math.min(MAX_PAGE,
      Math.max(MIN_PAGE, Number(options.pageSize ?? dataset?.limit ?? MAX_PAGE) || MAX_PAGE));
    const [key, direction] = state.queryable
      ? Object.entries(dataset.query.sort ?? {})[0] ?? []
      : [];
    state.sort = key && key !== '$id' ? { key, dir: direction === -1 ? -1 : 1 } : null;
    const partial = !state.queryable && (dataset?.truncated === true || dataset?.coverage === 'page');
    caption.hidden = !partial;
    caption.textContent = partial
      ? `${words.partial} · ${dataset?.rows?.length ?? 0} ${words.rows}`
      : '';
  }

  function bind() {
    viewport.addEventListener('scroll', () => { paint(); maybeMore(); }, { passive: true });
    viewport.addEventListener('wheel', () => maybeMore(), { passive: true });
    input.addEventListener('input', (event) => {
      if (event.isComposing) return;
      clear.hidden = !input.value.trim();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => applySearch(input.value), 280);
    });
    input.addEventListener('keydown', (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter') { clearTimeout(searchTimer); applySearch(input.value); }
      else if (event.key === 'Escape' && input.value) {
        event.stopPropagation();
        input.value = ''; clearTimeout(searchTimer); applySearch('');
      }
    });
    clear.addEventListener('click', () => {
      input.value = ''; clear.hidden = true; applySearch(''); input.focus();
    });
    resize = new ResizeObserver(() => { measure(); renderWindow(); });
    resize.observe(viewport);
  }

  function unbind() {
    clearTimeout(searchTimer);
    controller?.abort();
    resize?.disconnect();
  }

  adopt(props.data?.rows);
  searchBox.hidden = !state.queryable;
  measure();
  bind();
  renderHead();
  renderWindow();
  load(true);

  return {
    update(next) {
      props = next;
      const dataset = next.data?.rows;
      if (!dataset || dataset === state.dataset) return;
      adopt(dataset);
      searchBox.hidden = !state.queryable;
      renderHead();
      load(true);
    },
    dispose() {
      unbind();
      element.replaceChildren();
      rendered.clear();
      pool = [];
    },
  };
}
