// The table is a paged, sortable index rather than a dumped result set: it
// holds one bounded page, freezes the column labels, and keeps only the rows
// inside the viewport. Paging, sorting and search re-run the view model's own
// query against the runtime, so the model stays the single source of facts.
import { isMissing, renderValue } from '/cepheus/client.js';

const MIN_PAGE = 50, MAX_PAGE = 200, OVERSCAN = 4;

const keyOf = (column) => (column?.meta
  ? `$${column.meta}`
  : (column?.property ?? []).join('.'));

function labelOf(column, labels, index, zh) {
  const supplied = Array.isArray(labels) ? labels[index] : null;
  if (typeof supplied === 'string' && supplied) return supplied;
  if (!column?.meta) return (column?.property ?? []).join(' / ');
  const names = zh
    ? {id:'标识', type:'类型', source:'起点', target:'终点', members:'成员'}
    : {id:'ID', type:'Type', source:'Source', target:'Target', members:'Members'};
  return names[column.meta] ?? column.meta;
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
:where(.ct-root){--ct-row:46px;--ct-ui:Inter,"Noto Sans CJK SC",system-ui,sans-serif;--ct-mono:"IBM Plex Mono",ui-monospace,monospace;--cepheus-reference-color:var(--cp-accent-ink);display:flex;flex-direction:column;height:100%;min-height:0;min-width:0;container-type:inline-size;color-scheme:inherit;background:var(--cp-surface);color:var(--cp-fg);font:13px/1.5 var(--ct-ui)}
:where(.ct-root.dense){--ct-row:34px}
.ct-root *,.ct-root *::before,.ct-root *::after{box-sizing:border-box}
.ct-root [hidden]{display:none!important}
.ct-heading,.ct-bar,.ct-search,.ct-meta,.ct-density,.ct-heading-icon{display:flex;align-items:center}
.ct-heading{gap:12px;padding:18px clamp(14px,2.5%,36px) 13px;background:var(--cp-surface)}
.ct-heading-icon{justify-content:center;flex:none;width:33px;height:33px;border:1px solid var(--cp-line);border-radius:7px;color:var(--cp-accent-ink)}
.ct-root svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.55;stroke-linecap:round;stroke-linejoin:round;flex:none}
.ct-heading h2{margin:0;font:650 clamp(19px,2cqw,27px)/1.22 var(--ct-ui);letter-spacing:-.035em;color:var(--cp-fg)}
.ct-heading p,.ct-subline{margin:4px 0 0;color:var(--cp-muted);font:12px/1.6 var(--ct-ui)}
.ct-subline{padding:0 clamp(12px,2.5%,36px) 8px}
.ct-bar{flex:none;flex-wrap:wrap;gap:8px 12px;padding:9px clamp(12px,2.5%,36px);background:var(--cp-surface);border-bottom:1px solid var(--cp-line)}
.ct-search{position:relative;flex:0 1 275px;min-width:130px;max-width:100%;color:var(--cp-muted)}
.ct-search svg{position:absolute;left:10px;pointer-events:none;width:14px;height:14px}
.ct-input{width:100%;height:32px;padding:0 30px 0 32px;border:1px solid var(--cp-line);border-radius:6px;color:var(--cp-fg);background:var(--cp-bg);font:12px var(--ct-ui)}
.ct-input::placeholder{color:var(--cp-muted)}.ct-input::-webkit-search-cancel-button{display:none}
.ct-root button{cursor:pointer}.ct-root :is(button,input,[tabindex]):focus-visible{outline:2px solid var(--cp-accent-ink);outline-offset:1px}
.ct-root .ct-viewport:focus-visible,.ct-root .ct-head:focus-visible{outline-offset:-2px}
.ct-clear{position:absolute;right:5px;width:23px;height:23px;padding:0;border:0;border-radius:4px;background:transparent;color:var(--cp-muted);font:16px/1 var(--ct-ui)}
.ct-clear:hover,.ct-density:hover{background:var(--cp-hover)}
.ct-meta{gap:4px;margin-left:auto;white-space:nowrap;color:var(--cp-muted);font-size:12px;font-variant-numeric:tabular-nums}
.ct-meta strong{color:var(--cp-fg);font-weight:630}
.ct-density{justify-content:center;gap:6px;min-height:30px;padding:4px 9px;border:1px solid var(--cp-line);border-radius:6px;background:var(--cp-surface);color:var(--cp-fg);font:12px var(--ct-ui)}
.ct-density[aria-pressed=true]{background:var(--cp-selected);color:var(--cp-accent-ink);border-color:var(--cp-accent-ink)}
.ct-viewport{flex:1 1 auto;min-height:0;min-width:0;overflow:auto;overscroll-behavior:contain;isolation:isolate}
.ct-table{width:100%;min-width:var(--ct-min-grid,0px);border-spacing:0;border-collapse:separate;table-layout:fixed;text-align:start}
.ct-table caption{caption-side:bottom;text-align:start;padding:7px 16px;color:var(--cp-muted);font-size:11px}
.ct-table thead th{position:sticky;top:0;z-index:2;padding:0;vertical-align:middle;border-bottom:1px solid var(--cp-line-strong);background:var(--cp-panel)}
.ct-head{display:flex;align-items:center;gap:7px;width:100%;height:35px;padding:0 12px;border:0;background:transparent;text-align:start;color:var(--cp-muted);font:580 12px var(--ct-ui);white-space:nowrap;overflow:hidden}
.ct-head:disabled{opacity:1;cursor:default}.ct-head.sortable:hover{background:var(--cp-hover);color:var(--cp-fg)}
.ct-head span{overflow:hidden;text-overflow:ellipsis}.ct-head .ct-field-icon{width:13px;height:13px;opacity:.85}.ct-arrow{margin-left:auto;font:13px var(--ct-mono);color:var(--cp-muted);opacity:0}
th:is([aria-sort=ascending],[aria-sort=descending]) .ct-arrow,.ct-head:hover .ct-arrow,.ct-head:focus-visible .ct-arrow{opacity:1}th:is([aria-sort=ascending],[aria-sort=descending]) .ct-head{color:var(--cp-accent-ink)}
.ct-row{height:var(--ct-row)}.ct-row td{padding:0 12px;vertical-align:middle;border-bottom:1px solid var(--cp-line-soft);overflow:hidden;background:var(--cp-surface)}
.ct-row:hover td{background:var(--cp-hover)}.ct-row[data-selected=true] td{background:var(--cp-selected)}
.ct-table th[data-primary],.ct-table td[data-primary]{position:sticky;left:0;box-shadow:inset -1px 0 var(--cp-line)}.ct-table th[data-primary]{z-index:3}.ct-table td[data-primary]{z-index:1}
.ct-cell{margin:0;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;max-height:calc(var(--ct-row) - 6px);overflow:hidden;font:13px/1.45 var(--ct-ui);overflow-wrap:anywhere}
.ct-cell:is(.token,.fixed),.ct-root.dense .ct-cell{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.ct-cell.fixed{font:12px/1.5 var(--ct-mono);font-variant-numeric:tabular-nums}.ct-cell.empty{color:var(--cp-muted)}
.ct-row td[data-format=number]{text-align:end}.ct-head[data-format=number]{justify-content:flex-end}.ct-head[data-format=number] .ct-arrow{margin-left:0}
.ct-id{display:inline-flex;align-items:center;gap:7px;max-width:100%;padding:2px 0;border:0;border-radius:3px;background:transparent;color:var(--cp-fg);font:580 13px/1.5 var(--ct-ui);text-align:start}
.ct-id span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ct-id:hover,.ct-row[data-selected=true] .ct-id{color:var(--cp-accent-ink)}.ct-id svg{width:14px;height:14px;color:var(--cp-muted)}
.ct-cell .cepheus-reference{color:var(--cp-accent-ink)}
.ct-pad td{padding:0;border:0}.ct-note,.ct-more td,.ct-empty-row td{margin:0;padding:8px 16px;font:12px/1.6 var(--ct-ui);color:var(--cp-muted)}.ct-note[data-error=true]{color:var(--cp-danger-ink)}
.ct-empty-row td{height:calc(var(--ct-row)*2);text-align:center}.ct-more td{height:var(--ct-row)}
@container(max-width:540px){.ct-heading{padding:12px;gap:8px}.ct-heading-icon{width:28px;height:28px}.ct-heading h2{font-size:18px}.ct-bar{padding:7px 10px;gap:6px}.ct-search{flex:1 1 120px}.ct-density{width:32px;padding:5px}.ct-density span{display:none}.ct-heading p{font-size:11px}.ct-head,.ct-row td{padding-inline:9px}}
`;

const icons = {
  table: '<rect x="2" y="3" width="16" height="14" rx="2"/><path d="M2 8h16M8 8v9"/>',
  record: '<path d="M5 2.5h6.5l3.5 3.7v11.3H5zM11 3v4h4M8 11h4"/>',
  search: '<circle cx="8.5" cy="8.5" r="5.8"/><path d="m13 13 4 4"/>',
  density: '<path d="M3 5h14M3 10h14M3 15h14"/>',
  date: '<rect x="2.5" y="4.5" width="15" height="13" rx="2"/><path d="M6.5 2.5v4m7-4v4m-11 3h15"/>',
  number: '<path d="m8 3-2 14m8-14-2 14M4 8h13M3 12h13"/>',
  reference: '<path d="m8 12 4-4m-4-1L6 9a3 3 0 0 0 4 4l2-2m0-4 2-2a3 3 0 0 1 4 4l-2 2"/>',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = icons[name];
  return svg;
}

function valueFormat(value) {
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value)) return 'date';
  if (value && typeof value.$ref === 'string') return 'reference';
  return 'text';
}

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
  searchBox.append(icon('search'));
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
  const densityText = document.createElement('span');
  densityText.textContent = zh ? '紧凑行距' : 'Compact rows';
  density.title = densityText.textContent;
  density.setAttribute('aria-label', densityText.textContent);
  density.append(icon('density'), densityText);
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
  const heading = document.createElement('header');
  heading.className = 'ct-heading';
  const standalone = location.pathname === '/present.html' && window.self === window.top;
  const single = initial.scene?.views?.length === 1 ? initial.scene.presentation : null;
  const title = options.title || single?.title;
  heading.hidden = !title || options.showTitle === false || !(standalone || options.showTitle);
  if (!heading.hidden) {
    const mark = document.createElement('span'); mark.className = 'ct-heading-icon';
    mark.append(icon('table'));
    const copy = document.createElement('div'), titleElement = document.createElement('h2');
    titleElement.textContent = title;
    copy.append(titleElement);
    const description = options.purpose || single?.purpose;
    if (description) {
      const subtitle = document.createElement('p');
      subtitle.textContent = description;
      copy.append(subtitle);
      if (description === captionText) subline.hidden = true;
    }
    heading.append(mark, copy);
  }
  root.append(heading, bar, subline, viewport, note);
  const style = document.createElement('style'); style.textContent = STYLE;
  root.prepend(style);
  element.replaceChildren(root);

  const state = {
    columns: [], labels: [], rows: [], cursor: null, origin: null, dataset: null,
    sort: null, search: '', total: null, loading: false, queryable: false, pageSize: MAX_PAGE,
  };
  let pool = [];
  const rendered = new Map();
  let controller = null, searchTimer = 0, rowHeight = 46, headerHeight = 35, generation = 0, lastFirst = -1;
  let resize = null;

  const computed = getComputedStyle(root);
  function measure() {
    rowHeight = parseFloat(computed.getPropertyValue('--ct-row')) || 46;
    headerHeight = head.offsetHeight || 35;
  }

  function request(body) {
    const parameters = new URLSearchParams();
    if (props.project != null) parameters.set('project', props.project);
    return fetch(`/api/query?${parameters}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: controller?.signal,
    }).then(async (response) => {
      const payload = await response.json();
      if (!response.ok || !payload.ok) {
        const error = new Error(payload.error?.message ?? 'Query failed.');
        error.code = payload.error?.code;
        throw error;
      }
      return payload.result;
    });
  }

  function queryBody(cursor) {
    if (!state.queryable) return null;
    // Untouched order reuses the evaluated query verbatim: a cursor is bound to
    // the exact query that produced it, so even an equivalent rewrite breaks it.
    const query = { ...state.origin.query };
    delete query.aggregate;
    if (!servedOrder()) {
      if (state.sort) {
        query.sort = { [state.sort.key]: state.sort.dir };
        if (state.sort.key !== '$id' && query.from !== 'relations') query.sort.$id = 1;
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
    const total = state.total;
    rest.textContent = total == null || total === state.rows.length ? words.rows : `/ ${total} ${words.rows}`;
    meta.append(strong, rest);
  }

  // Widths follow what the columns actually hold: an identifier column stays
  // narrow, prose columns get room. Only a small sample is measured, so a
  // 100k-row model costs the same as a 50-row page.
  function widths() {
    const sample = state.rows.slice(0, 24);
    // A full-width CJK character takes roughly twice the space of a Latin letter.
    const textWidth = value => Array.from(value).reduce((n, char) => n + (char.codePointAt(0) > 255 ? 13 : 7), 0);
    const minimums = state.columns.map((column, index) => {
      const lengths = sample.map(row => textWidth(plainText(row[index]))).sort((a,b) => a-b);
      const median = lengths[Math.floor(lengths.length / 2)] ?? 0;
      const heading = textWidth(labelOf(column, state.labels, index, zh)) + 60;
      return Math.max(column.meta === 'id' ? 144 : 102, Math.min(360, median + 36), heading);
    });
    const supplied = Array.isArray(options.columnWidths) ? options.columnWidths : [];
    const fixedWidth = value => typeof value === 'number' ? value : (/^\d+(?:\.\d+)?px$/.test(value) ? parseFloat(value) : null);
    const minimum = minimums.reduce((sum,w,i) => sum + (fixedWidth(supplied[i]) ?? w), 0);
    table.style.setProperty('--ct-min-grid', minimum + 'px');
    if (supplied.length) return state.columns.map((_, i) =>
      typeof supplied[i] === 'number' ? supplied[i] + 'px' : supplied[i] ?? null);
    return minimums.map(w => (100 * w / minimum) + '%');
  }

  function columnFormat(column, index) {
    if (column.meta === 'id') return 'record';
    const sample = state.rows.slice(0, 24).map(row => row[index]).filter(value => value != null && !isMissing(value));
    if (!sample.length) return 'text';
    const format = valueFormat(sample[0]);
    return sample.every(value => valueFormat(value) === format) ? format : 'text';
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
      text.textContent = labelOf(column, state.labels, index, zh);
      const format = columnFormat(column, index);
      if (index === 0 && column.meta === 'id') th.dataset.primary = '';
      button.dataset.format = format;
      if (icons[format]) {
        const mark = icon(format);
        mark.classList.add('ct-field-icon');
        button.append(mark);
      }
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
    const id = row?.[state.idColumn];
    if (typeof id === 'string') tr.dataset.record = id; else delete tr.dataset.record;
    tr.dataset.selected = String(typeof id === 'string' && props.context.selection?.id === id);
    tr.ctCells.forEach(({ td, cell }, columnIndex) => {
      const value = row?.[columnIndex];
      cell.className = 'ct-cell';
      const format = valueFormat(value);
      td.dataset.format = format;
      td.toggleAttribute('data-primary', columnIndex === 0 && state.columns[columnIndex].meta === 'id');
      cell.classList.toggle('fixed', format === 'number' || format === 'date');
      cell.replaceChildren();
      td.removeAttribute('title');
      if (isMissing(value) || value == null || (Array.isArray(value) && value.length === 0)) {
        cell.textContent = '—';
        cell.classList.add('empty');
        return;
      }
      if (state.columns[columnIndex]?.meta === 'id' && typeof value === 'string') {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'ct-id';
        const name = document.createElement('span'); name.textContent = value;
        button.append(icon('record'), name);
        button.addEventListener('click', () => {
          props.context.select({ id: value });
          if (standalone && state.dataset?.query?.from === 'objects') props.context.inspect?.(value, button);
        });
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

  async function load(reset, reusePage = true) {
    if (!state.queryable) {
      controller?.abort();
      generation++;
      state.rows = state.dataset?.rows ?? [];
      state.cursor = null; state.loading = false; state.total = null;
      pool = []; rendered.clear(); setNote('');
      renderHead(); renderMeta(); renderWindow();
      return;
    }
    if (!reset && state.loading) return;
    const ticket = ++generation;
    controller?.abort();
    controller = new AbortController();
    setNote('');
    state.loading = true;
    try {
      if (reset) {
        state.rows = [];
        state.cursor = null;
        state.total = null;
        pool = [];
        rendered.clear();
        viewport.scrollTop = 0;
        renderWindow();
      }
      let page = null;
      if (reset && reusePage && state.origin && servedOrder()) {
        // The scene already ran this exact query: reuse its page and its cursor.
        state.rows = state.origin.rows ?? [];
        state.cursor = state.origin.nextCursor ?? null;
        renderWindow();
      } else {
        page = await request(queryBody(reset ? null : state.cursor));
        if (ticket !== generation) return;
        state.rows = reset ? (page.rows ?? []) : state.rows.concat(page.rows ?? []);
        // Only a cursor issued for this body may continue it.
        state.cursor = page.nextCursor ?? null;
      }
      if (reset) {
        const count = await request(countBody()).catch(() => null);
        if (ticket !== generation) return;
        if (count && typeof count.count === 'number') state.total = count.count;
      }
      state.loading = false;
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
      if (!reset && /REVISION_CHANGED|expired/i.test((error.code ?? '') + ' ' + error.message)) {
        return load(true, false);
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
    state.idColumn = state.columns.findIndex(column => column.meta === 'id');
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

  const syncSelection = () => {
    for (const tr of rendered.values()) {
      tr.dataset.selected = String(tr.dataset.record != null && tr.dataset.record === props.context.selection?.id);
    }
  };
  let unsubscribe = props.context.subscribe?.(syncSelection);
  adopt(props.data?.rows);
  searchBox.hidden = !state.queryable;
  measure();
  bind();
  renderHead();
  renderWindow();
  load(true);

  return {
    update(next) {
      if (next.context !== props.context) {
        unsubscribe?.();
        unsubscribe = next.context.subscribe?.(syncSelection);
      }
      props = next; syncSelection();
      const dataset = next.data?.rows;
      if (!dataset || dataset === state.dataset) return;
      adopt(dataset);
      searchBox.hidden = !state.queryable;
      renderHead();
      load(true);
    },
    dispose() {
      generation++;
      unsubscribe?.(); unbind();
      element.replaceChildren();
      rendered.clear();
      pool = [];
    },
  };
}
