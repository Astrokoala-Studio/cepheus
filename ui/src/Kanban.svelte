<script>
  import { seriesScale, seriesPaint, statusColorRole } from '../../web/themes/series.js';
  import { isSelected, messages } from './data.js';
  import Value from './Value.svelte';
  let { state: view } = $props();
  let query = $state('');
  let priorityFilter = $state([]);
  let assigneeFilter = $state('');
  let collapsed = $state({});
  let sortMode = $state('order');
  let grouping = $state(null);
  const zh = $derived((options.locale ?? document.documentElement.lang).startsWith('zh'));
  const byOwner = $derived((grouping ?? options.boardMode) === 'owners' && Boolean(options.assigneeField));
  let sortInitialized = $state(false);
  const options = $derived(view.props.options ?? {});
  const initialSort = $derived(['order', 'due', 'progress', 'label'].includes(options.sort) ? options.sort : 'order');
  const words = $derived(messages(options));
  const scene = $derived(view.props.scene ?? {});
  const title = $derived(options.title || scene.presentation?.title || words.board);
  const purpose = $derived(options.purpose || scene.presentation?.purpose || '');
  const showHeader = $derived(options.showHeader !== false);
  const collapsible = $derived(options.collapsible !== false);
  const showStats = $derived(options.showStats !== false);
  const showFilters = $derived(options.showFilters !== false);
  const showProgress = $derived(options.showProgress !== false);
  const needle = $derived(query.trim().toLowerCase());
  const selectedId = $derived(view.selection?.id ?? null);
  const priorities = $derived(priorityOrder([...new Set(view.model.items.map((item) => item.priority).filter(Boolean))]).slice(0, 10));
  const assignees = $derived([...new Set(view.model.items.map((item) => item.assignee?.name).filter(Boolean))].slice(0, 30));
  const hasFilter = $derived(Boolean(needle) || priorityFilter.length > 0 || Boolean(assigneeFilter));
  const stats = $derived({
    total: view.model.items.length,
    lanes: view.model.columns.filter((column) => !column.unmapped).length,
    over: view.model.columns.filter((column) => column.overLimit).length,
  });

  $effect(() => {
    if (!sortInitialized && initialSort) {
      sortMode = initialSort;
      sortInitialized = true;
    }
  });

  function cardText(item) {
    return [
      item.label, item.summary, item.statusText, item.statusLabel, item.type, item.due,
      item.assignee?.name,
      ...(item.tags ?? []),
      ...(item.badges ?? []).map((badge) => `${badge.label} ${badge.value}`),
      ...(item.details ?? []).map((detail) => `${detail.label} ${detail.value}`),
    ].filter(Boolean).join(' ').toLowerCase();
  }

  function matches(item) {
    if (needle && !cardText(item).includes(needle)) return false;
    if (priorityFilter.length && !priorityFilter.includes(item.priority)) return false;
    if (assigneeFilter && item.assignee?.name !== assigneeFilter) return false;
    return true;
  }

  function dueCompare(left, right) {
    if (!left.due && !right.due) return 0;
    if (!left.due) return 1;
    if (!right.due) return -1;
    return left.due.localeCompare(right.due, undefined, { numeric: true });
  }

  function priorityOrder(values) {
    const tones = new Map();
    for (const item of view.model.items) {
      if (item.priority && !tones.has(item.priority)) tones.set(item.priority, item.priorityTone);
    }
    const rank = { high: 0, normal: 1, low: 2 };
    return values.sort((left, right) => (rank[tones.get(left)] ?? 1) - (rank[tones.get(right)] ?? 1) || left.localeCompare(right, undefined, { numeric: true }));
  }

  function sortCards(cards) {
    if (sortMode === 'order') return cards;
    const sorted = [...cards];
    if (sortMode === 'due') sorted.sort(dueCompare);
    else if (sortMode === 'progress') sorted.sort((left, right) => (right.progress?.value ?? -1) - (left.progress?.value ?? -1));
    else sorted.sort((left, right) => left.label.localeCompare(right.label, undefined, { numeric: true }));
    return sorted;
  }

  const matching = $derived(view.model.items.filter(matches));
  const columnRoles = $derived(seriesScale(view.model.columns.filter(column => !column.unmapped).map(column => column.id)));
  const board = $derived(view.model.columns.map((column) => ({
    ...column,
    paint: seriesPaint(column.unmapped ? 'muted' : statusColorRole(column.color, columnRoles.get(column.id))),
    collapsed: Boolean(collapsed[column.id]),
    cards: sortCards(column.items.filter(matches)),
  })));

  const ownerRows = $derived.by(() => {
    const owners = new Map();
    for (const column of board) for (const card of column.cards) {
      const name = card.assignee?.name ?? null;
      if (!owners.has(name)) owners.set(name, {name,count:0,cells:new Map()});
      const row = owners.get(name); row.count++;
      if (!row.cells.has(column.id)) row.cells.set(column.id,[]);
      row.cells.get(column.id).push(card);
    }
    return [...owners.values()].sort((a,b)=>(a.name ?? '').localeCompare(b.name ?? ''));
  });

  function toggleColumn(id) {
    collapsed = { ...collapsed, [id]: !collapsed[id] };
  }

  function togglePriority(priority) {
    priorityFilter = priorityFilter.includes(priority)
      ? priorityFilter.filter((value) => value !== priority)
      : [...priorityFilter, priority];
  }

  function clearFilters() {
    query = '';
    priorityFilter = [];
    assigneeFilter = '';
  }

  function searchKey(event) {
    if (event.key === 'Escape') query = '';
  }
</script>

{#snippet card(item)}
  <article class="card" data-id={item.id} data-selected={isSelected(item, view.selection)}>
    <button type="button" class="card-main" onclick={() => view.select(selectedId === item.id ? null : item.id)} aria-pressed={isSelected(item, view.selection)}>
      <span class="card-top">
        {#if item.assignee}<span class="avatar" title={item.assignee.name} aria-hidden="true">{item.assignee.initials}</span>{/if}
        <span class="card-label">{item.label}</span>
        {#if item.priority}<span class="priority" data-tone={item.priorityTone}>{item.priority}</span>{/if}
      </span>
      {#if item.summary}<span class="card-summary">{item.summary}</span>{/if}
      {#if item.tags.length}
        <span class="tags">
          {#each item.tags.slice(0, 3) as tag}<span class="tag">{tag}</span>{/each}
          {#if item.tags.length > 3}<span class="tag more">+{item.tags.length - 3}</span>{/if}
        </span>
      {/if}
      {#if item.type || item.due || item.badges.length}
        <span class="card-meta">
          {#if item.type}<span class="pill type"><Value value={item.type} /></span>{/if}
          {#each item.badges.slice(0, 2) as badge}<span class="pill badge">{badge.label} <strong>{badge.value}</strong></span>{/each}
          {#if item.due}<span class="pill due">{words.due} {item.due}</span>{/if}
        </span>
      {/if}
      {#if showProgress && item.progress}
        <span class="progress" aria-label={`${words.progress} ${item.progress.text}`}>
          <span class="progress-track"><span class="progress-fill" style={`width:${item.progress.percent}%`}></span></span>
          <span class="progress-text">{item.progress.text}</span>
        </span>
      {/if}
    </button>
    {#if isSelected(item, view.selection)}
      <div class="card-details">
        <div class="detail-head"><span>{words.details}</span><button type="button" class="detail-close" aria-label={words.close} onclick={() => view.select(null)}>×</button></div>
        <dl>
          {#if item.type}<dt>{words.type}</dt><dd><Value value={item.type} /></dd>{/if}
          {#if item.statusText}<dt>{words.status}</dt><dd title={item.statusLabel !== item.statusText ? item.statusText : null}>{item.statusLabel || item.statusText}</dd>{/if}
          {#if item.assignee}<dt>{words.assignee}</dt><dd>{item.assignee.name}</dd>{/if}
          {#if item.priority}<dt>{words.priority}</dt><dd><span class="priority inline" data-tone={item.priorityTone}>{item.priority}</span></dd>{/if}
          {#if item.progress}<dt>{words.progress}</dt><dd>{item.progress.text}</dd>{/if}
          {#if item.due}<dt>{words.due}</dt><dd>{item.due}</dd>{/if}
          {#if item.tags.length}<dt>{words.tags}</dt><dd class="tag-list">{#each item.tags as tag}<span class="tag">{tag}</span>{/each}</dd>{/if}
          {#each item.badges as badge}<dt>{badge.label}</dt><dd>{badge.value}</dd>{/each}
          {#each item.details as detail}<dt>{detail.label}</dt><dd><Value value={detail.raw} /></dd>{/each}
        </dl>
        {#if item.links.length}<div class="sources">{#each item.links as url, index}<a href={url} target="_blank" rel="noopener noreferrer">{words.source}{item.links.length > 1 ? ` ${index + 1}` : ''} ↗</a>{/each}</div>{/if}
      </div>
    {/if}
  </article>
{/snippet}

<section class="kanban-view" class:compact={options.compact} aria-label={title}>
  {#if showHeader}
    <header class="board-head">
      <div class="board-heading">

        <h2>{title}</h2>
        {#if purpose}<p class="purpose">{purpose}</p>{/if}
      </div>
      {#if showStats}
        <div class="stats" role="status" aria-label={`${matching.length} ${words.items}, ${stats.lanes} ${words.lanes}`}>
          <span class="stat"><strong>{matching.length}</strong>{#if hasFilter}<span class="stat-total"> / {stats.total}</span>{/if} {words.items}</span>
          <span class="stat"><strong>{stats.lanes}</strong> {words.lanes}</span>
          {#if stats.over}<span class="stat alert"><strong>{stats.over}</strong> {words.overLimit}</span>{/if}
        </div>
      {/if}
    </header>
    {#if stats.total && showStats}
      <div class="status-strip" aria-hidden="true">
        {#each board as column}<i style:flex-grow={column.cards.length} style:background={column.paint}></i>{/each}
      </div>
    {/if}
    <div class="toolbar">
      {#if options.assigneeField}<div class="group-switch">
        <button aria-pressed={!byOwner} onclick={()=>grouping='status'}>{zh?'状态列':'Status columns'}</button>
        <button aria-pressed={byOwner} onclick={()=>grouping='owners'}>{zh?'负责人泳道':'Owner lanes'}</button>
      </div>{/if}
      <label class="search">
        <svg class="search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"></circle><path d="m15.5 15.5 4 4"></path></svg>
        <input type="search" aria-label={options.searchPlaceholder || words.search} placeholder={options.searchPlaceholder || words.search} bind:value={query} onkeydown={searchKey} />
        {#if query}<button type="button" class="search-clear" aria-label={words.clearSearch} onclick={() => query = ''}>×</button>{/if}
      </label>
      {#if showFilters && priorities.length}
        <div class="filters" aria-label={words.priority}>
          <span class="filter-label">{words.priority}</span>
          {#each priorities as priority}
            <button type="button" class="filter-chip" class:active={priorityFilter.includes(priority)} aria-pressed={priorityFilter.includes(priority)} onclick={() => togglePriority(priority)}>{priority}</button>
          {/each}
        </div>
      {/if}
      {#if showFilters && assignees.length}
        <label class="select-wrap">
          <span class="select-label">{words.assignee}</span>
          <select bind:value={assigneeFilter} aria-label={words.assignee}>
            <option value="">{words.allAssignees}</option>
            {#each assignees as name}<option value={name}>{name}</option>{/each}
          </select>
        </label>
      {/if}
      <label class="select-wrap sort-wrap">
        <span class="select-label">{words.sort}</span>
        <select bind:value={sortMode} aria-label={words.sort}>
          <option value="order">{words.sortOrder}</option>
          <option value="due">{words.sortDue}</option>
          <option value="progress">{words.sortProgress}</option>
          <option value="label">{words.sortLabel}</option>
        </select>
      </label>
      {#if hasFilter}<button type="button" class="clear-filters" onclick={clearFilters}>{words.clearFilters}</button>{/if}
    </div>
  {/if}

  {#if view.model.partial || view.model.invalid || view.model.omitted || view.model.ruleErrors.length}
    <div class="notices" role="status">
      {#if view.model.partial}<p>{words.partial}</p>{/if}
      {#if view.model.invalid}<p>{view.model.invalid} {words.invalid}</p>{/if}
      {#if view.model.omitted}<p>{view.model.omitted} {words.omittedCards}</p>{/if}
      {#if view.model.ruleErrors.length}<p class="rule-error">{words.ruleInvalid}: {#each view.model.ruleErrors as failure, index}{#if index}s; {/if}{failure.column} — {failure.message}{/each}</p>{/if}
    </div>
  {/if}

  {#if !view.model.items.length}
    <div class="empty">
      <div class="empty-art" aria-hidden="true"><i></i><i></i><i></i></div>
      <strong>{words.noCards}</strong>
    </div>
  {:else}
    {#if !matching.length}
      <div class="no-match">
        <span>{words.noMatch}</span>
        {#if hasFilter}<button type="button" class="action" onclick={clearFilters}>{words.clearFilters}</button>{/if}
      </div>
    {/if}
    {#if byOwner}
      <div class="owner-board">
        <table><thead><tr><th scope="col">{words.assignee}</th>
          {#each board as column}<th scope="col" style={`--lane-color:${column.paint}`}><span class="owner-column">{column.label} <b>{column.cards.length}</b></span>
            {#if column.wipLimit!=null}<span class="wip" class:over={column.overLimit}>WIP {column.total}/{column.wipLimit}</span>{/if}
          </th>{/each}</tr></thead>
          <tbody>{#each ownerRows as row}<tr><th scope="row">{row.name ?? (zh?'未指派':'Unassigned')} <small>{row.count}</small></th>
            {#each board as column}<td style={`--lane-color:${column.paint}`}>
              {#each row.cells.get(column.id) ?? [] as item (item.id)}{@render card(item)}{:else}<span class="vacant">—</span>{/each}
            </td>{/each}</tr>{/each}</tbody>
        </table>
      </div>
    {:else}
    <div class="board" role="list" aria-label={words.board}>
      {#each board as column (column.id)}
        <section class="lane" class:collapsed={column.collapsed} role="listitem" data-column={column.id} style={`--lane-color:${column.paint}`} aria-label={`${column.label}: ${column.cards.length} ${words.cards}`}>
          {#if column.collapsed}
            <button type="button" class="collapsed-lane" aria-expanded="false" aria-label={`${words.expand} ${column.label}`} onclick={() => toggleColumn(column.id)}>
              <span class="lane-dot" aria-hidden="true"></span>
              <span class="collapsed-label">{column.label}</span>
              <span class="collapsed-count">{column.cards.length}</span>
              {#if column.wipLimit != null}<span class="collapsed-wip" class:over={column.overLimit}>WIP {column.total}/{column.wipLimit}</span>{/if}
            </button>
          {:else}
            <header class="lane-header">
              <span class="lane-dot" aria-hidden="true"></span>
              <h3>{column.label}</h3>
              <span class="lane-count" role="status">{column.cards.length}{#if hasFilter && column.cards.length !== column.total} / {column.total}{/if}</span>
              {#if column.wipLimit != null}<span class="wip" class:over={column.overLimit} title={`${words.wipLimit} ${column.wipLimit}`}>WIP {column.total}/{column.wipLimit}</span>{/if}
              {#if collapsible}<button type="button" class="collapse" aria-label={`${words.collapse} ${column.label}`} aria-expanded="true" onclick={() => toggleColumn(column.id)}>‹</button>{/if}
            </header>
            {#if column.description}<p class="lane-note">{column.description}</p>{/if}
            <div class="cards">
              {#if !column.cards.length}<p class="lane-empty">{column.total && hasFilter ? words.noMatch : words.noCards}</p>{/if}
              {#each column.cards as item (item.id)}
                {@render card(item)}
              {/each}
            </div>
          {/if}
        </section>
      {/each}
    </div>
    {/if}
  {/if}
  {#if options.caption}<footer class="caption">{options.caption}</footer>{/if}
</section>

<style>
  .kanban-view{display:flex;flex-direction:column;min-height:100%;color:var(--cp-fg);background:radial-gradient(1100px 460px at -10% -20%,var(--cp-bg) 0%,transparent 62%),linear-gradient(180deg,var(--cp-bg) 0%,var(--cp-bg) 100%);border:1px solid var(--cp-line);border-radius:15px;overflow:hidden;box-shadow:0 16px 40px var(--cp-shadow)}
  .compact{border:0;border-radius:0;box-shadow:none}
  .board-head{display:flex;align-items:flex-end;justify-content:space-between;gap:20px;flex-wrap:wrap;padding:24px 24px 14px}
  .board-heading{min-width:0;flex:1 1 320px}
  h2{margin:0;font-size:21px;line-height:1.18;font-weight:720;letter-spacing:-.015em;color:var(--cp-fg)}
  .purpose{max-width:72ch;margin:7px 0 0;font-size:12px;line-height:1.55;color:var(--cp-muted)}
  .stats{display:flex;align-items:center;gap:7px;flex-wrap:wrap;padding-bottom:2px}
  .stat{display:inline-flex;align-items:baseline;gap:4px;padding:5px 10px;border:1px solid var(--cp-line);border-radius:999px;background:color-mix(in srgb,var(--cp-surface) 79%,transparent);color:var(--cp-muted);font-size:10px;line-height:1.4;white-space:nowrap;box-shadow:0 1px 2px var(--cp-shadow)}
  .stat strong{font-size:12px;font-weight:720;color:var(--cp-fg);font-variant-numeric:tabular-nums}
  .stat-total{color:var(--cp-muted);font-size:9px}
  .stat.alert{border-color:var(--cp-danger);background:var(--cp-danger-soft);color:var(--cp-danger-ink)}
  .stat.alert strong{color:var(--cp-danger-ink)}
  .toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:0 24px 16px}
  .search{position:relative;display:flex;align-items:center;flex:1 1 240px;max-width:350px}
  .search-icon{position:absolute;left:12px;width:14px;height:14px;fill:none;stroke:var(--cp-muted);stroke-width:1.7;stroke-linecap:round;pointer-events:none}
  .search input{width:100%;height:34px;padding:0 33px 0 33px;border:1px solid var(--cp-line);border-radius:9px;background:color-mix(in srgb,var(--cp-surface) 87%,transparent);color:var(--cp-fg);font-size:12px;box-shadow:0 1px 2px var(--cp-shadow);outline:none}
  .search input::placeholder{color:var(--cp-muted)}
  .search input:focus{border-color:var(--cp-accent);box-shadow:0 0 0 3px var(--cp-shadow)}
  .search-clear{position:absolute;right:5px;display:flex;align-items:center;justify-content:center;width:24px;height:24px;border:0;border-radius:50%;background:transparent;color:var(--cp-muted);font-size:13px;line-height:1}
  .search-clear:hover{background:var(--cp-hover);color:var(--cp-accent-ink)}
  .filters{display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0}
  .filter-label,.select-label{font-size:9px;font-weight:620;letter-spacing:.05em;text-transform:uppercase;color:var(--cp-muted);white-space:nowrap}
  .filter-chip{padding:5px 8px;border:1px solid var(--cp-line);border-radius:999px;background:var(--cp-surface);color:var(--cp-muted);font-size:10px;line-height:1.4}
  .filter-chip:hover{border-color:var(--cp-line);background:var(--cp-hover)}
  .filter-chip.active{border-color:var(--cp-accent);background:var(--cp-selected);color:var(--cp-accent-ink);font-weight:650}
  .select-wrap{display:flex;align-items:center;gap:5px}
  .select-wrap select{height:32px;max-width:150px;padding:0 8px;border:1px solid var(--cp-line);border-radius:8px;background:var(--cp-surface);color:var(--cp-muted);font-size:10px;outline:none}
  .select-wrap select:focus{border-color:var(--cp-accent);box-shadow:0 0 0 3px var(--cp-shadow)}
  .sort-wrap{margin-left:auto}
  .clear-filters{padding:5px 9px;border:1px solid var(--cp-line);border-radius:8px;background:var(--cp-surface);color:var(--cp-muted);font-size:10px}
  .clear-filters:hover{background:var(--cp-hover)}
  .notices{display:grid;gap:4px;margin:0 24px 10px;padding:8px 11px;border:1px solid var(--cp-warning);border-radius:8px;background:var(--cp-warning-soft);color:var(--cp-warning-ink);font-size:10px;line-height:1.5}
  .notices p{margin:0}.notices .rule-error{color:var(--cp-danger-ink)}
  .board{display:flex;flex:1;align-items:stretch;gap:14px;min-height:0;padding:0 24px 24px;overflow-x:auto;scrollbar-width:thin;scrollbar-color:var(--cp-line-strong) transparent}
  .lane{position:relative;display:flex;flex:1 1 280px;flex-direction:column;min-width:260px;max-width:440px;min-height:0;border:1px solid var(--cp-line);border-radius:13px;background:var(--cp-surface);box-shadow:0 10px 26px var(--cp-shadow),0 1px 2px var(--cp-shadow);overflow:hidden}
  .lane::before{content:"";position:absolute;z-index:2;top:0;left:0;right:0;height:3px;background:linear-gradient(90deg,var(--lane-color,var(--cp-accent)),transparent)}
  .lane.collapsed{flex:0 0 52px;min-width:52px;max-width:52px}
  .lane-header{position:sticky;z-index:1;top:0;display:flex;align-items:center;gap:7px;padding:14px 13px 10px;border-bottom:1px solid var(--cp-line);background:linear-gradient(180deg,var(--cp-surface) 0%,var(--cp-surface) 100%)}
  .lane-dot{width:8px;height:8px;flex:none;border-radius:50%;background:var(--lane-color,var(--cp-accent));box-shadow:0 0 0 3px var(--cp-shadow)}
  .lane-header h3{flex:1;min-width:0;margin:0;font-size:13px;font-weight:680;line-height:1.35;letter-spacing:-.005em;color:var(--cp-fg);overflow-wrap:anywhere}
  .lane-count{padding:3px 6px;border-radius:6px;background:var(--cp-hover);color:var(--cp-muted);font-size:9px;font-variant-numeric:tabular-nums;white-space:nowrap}
  .wip{padding:3px 6px;border-radius:6px;background:var(--cp-bg);color:var(--cp-muted);font-size:8px;font-weight:650;letter-spacing:.04em;white-space:nowrap}
  .wip.over{background:var(--cp-danger-soft);color:var(--cp-danger-ink)}
  .collapse{display:flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--cp-muted);font-size:13px;line-height:1;flex:none}
  .collapse:hover{background:var(--cp-hover);color:var(--cp-accent-ink)}
  .lane-note{margin:0;padding:9px 13px 0;color:var(--cp-muted);font-size:10px;line-height:1.5}
  .cards{display:flex;flex:1;flex-direction:column;gap:9px;min-height:0;padding:10px 10px 12px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--cp-line-strong) transparent}
  .card{border:1px solid var(--cp-line);border-radius:10px;background:var(--cp-surface);box-shadow:0 1px 2px var(--cp-shadow);transition:border-color .15s ease,box-shadow .15s ease,transform .15s ease}
  .card:hover{border-color:var(--cp-line);box-shadow:0 5px 14px var(--cp-shadow);transform:translateY(-1px)}
  .card[data-selected=true]{border-color:var(--lane-color,var(--cp-accent));box-shadow:0 0 0 2px var(--cp-accent-soft),0 7px 18px var(--cp-shadow)}
  .card-main{display:block;width:100%;padding:11px 12px;border:0;background:transparent;text-align:left;color:inherit;font:inherit}
  .card-main:hover{background:var(--cp-hover)}
  .card-top{display:flex;align-items:flex-start;gap:8px}
  .avatar{display:flex;align-items:center;justify-content:center;flex:none;width:23px;height:23px;border-radius:50%;background:linear-gradient(135deg,var(--cp-hover),var(--cp-hover));color:var(--cp-muted);font-size:8px;font-weight:720;letter-spacing:.01em;box-shadow:0 0 0 1px var(--cp-line) inset}
  .card-label{flex:1;min-width:0;color:var(--cp-fg);font-size:13px;font-weight:650;line-height:1.4;letter-spacing:-.005em;overflow-wrap:anywhere;white-space:pre-line}
  .priority{flex:none;max-width:74px;padding:2px 6px;border-radius:5px;background:var(--cp-hover);color:var(--cp-muted);font-size:8px;font-weight:700;line-height:1.6;letter-spacing:.03em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .priority.inline{display:inline-block;max-width:none;font-size:9px}
  .priority[data-tone=high]{background:var(--cp-danger-soft);color:var(--cp-danger-ink)}
  .priority[data-tone=low]{background:var(--cp-success-soft);color:var(--cp-success-ink)}
  .card-summary{display:-webkit-box;margin-top:5px;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;color:var(--cp-muted);font-size:11px;line-height:1.6;white-space:pre-line}
  .card[data-selected=true] .card-summary{-webkit-line-clamp:unset}
  .tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:7px}
  .tag{display:inline-block;max-width:100%;padding:2px 6px;border-radius:4px;background:var(--cp-surface);color:var(--cp-muted);font-size:8px;line-height:1.55;overflow-wrap:anywhere}
  .tag.more{background:var(--cp-bg);color:var(--cp-muted)}
  .card-meta{display:flex;flex-wrap:wrap;gap:5px;margin-top:8px}
  .pill{display:inline-block;max-width:100%;padding:2px 6px;border-radius:4px;background:var(--cp-surface);color:var(--cp-muted);font-size:8px;line-height:1.55;overflow-wrap:anywhere}
  .pill.type{background:var(--cp-hover);color:var(--cp-muted)}
  .pill.badge strong{color:var(--cp-muted);font-weight:650}
  .pill.due{background:var(--cp-warning-soft);color:var(--cp-warning-ink)}
  .progress{display:flex;align-items:center;gap:7px;margin-top:9px}
  .progress-track{height:5px;flex:1;border-radius:999px;background:var(--cp-bg);overflow:hidden}
  .progress-fill{display:block;height:100%;border-radius:inherit;background:var(--lane-color,var(--cp-accent))}
  .progress-text{flex:none;color:var(--cp-muted);font-size:9px;font-variant-numeric:tabular-nums}
  .card-details{border-top:1px solid var(--cp-line);background:linear-gradient(180deg,var(--cp-surface),var(--cp-surface));padding:9px 12px 11px}
  .detail-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}
  .detail-head>span{color:var(--cp-muted);font-size:8px;font-weight:650;letter-spacing:.08em;text-transform:uppercase}
  .detail-close{display:flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--cp-muted);font-size:13px;line-height:1}
  .detail-close:hover{background:var(--cp-hover);color:var(--cp-accent-ink)}
  dl{display:grid;grid-template-columns:72px 1fr;gap:4px 10px;margin:0}
  dt{padding-top:1px;color:var(--cp-muted);font-size:9px;line-height:1.55}
  dd{margin:0;color:var(--cp-muted);font-size:10.5px;line-height:1.55;overflow-wrap:anywhere;white-space:pre-line}
  dd.tag-list{display:flex;flex-wrap:wrap;gap:4px}
  .sources{display:flex;flex-wrap:wrap;gap:11px;margin-top:8px;font-size:9px}
  .sources a{color:var(--cp-accent-ink);text-underline-offset:3px}
  .lane-empty{margin:0;padding:20px 8px;border:1px dashed var(--cp-line);border-radius:8px;background:var(--cp-surface);color:var(--cp-muted);font-size:10px;text-align:center}
  .empty,.no-match{display:flex;flex:1;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:30px;color:var(--cp-warning-ink);font-size:12px;text-align:center}
  .empty strong{color:var(--cp-muted);font-size:13px;font-weight:650}
  .empty-art{display:flex;gap:4px;margin-bottom:4px}
  .empty-art i{display:block;width:18px;height:28px;border:1px solid var(--cp-line);border-radius:5px;background:var(--cp-surface);box-shadow:0 2px 4px var(--cp-shadow)}
  .empty-art i:nth-child(2){transform:translateY(-3px)}
  .no-match{flex:none;flex-direction:row;justify-content:space-between;margin:0 24px 10px;padding:9px 12px;border:1px solid var(--cp-warning);border-radius:8px;background:var(--cp-warning-soft);color:var(--cp-warning-ink);font-size:10px;text-align:left}
  .action{padding:5px 9px;border:1px solid var(--cp-line);border-radius:7px;background:var(--cp-surface);color:var(--cp-muted);font-size:10px;white-space:nowrap}
  .action:hover{background:var(--cp-hover)}
  .sources a:hover{color:var(--cp-accent-ink)}
  .caption{padding:9px 24px;border-top:1px solid var(--cp-line);background:var(--cp-surface);color:var(--cp-muted);font-size:10px;line-height:1.5}
  .collapsed-lane{display:flex;flex:1;flex-direction:column;align-items:center;gap:9px;width:100%;height:100%;padding:15px 0 12px;border:0;background:linear-gradient(180deg,var(--cp-surface),var(--cp-surface));color:inherit}
  .collapsed-lane:hover{background:var(--cp-hover)}
  .collapsed-label{writing-mode:vertical-rl;text-orientation:upright;color:var(--cp-muted);font-size:10px;font-weight:650;letter-spacing:.08em;white-space:nowrap}
  .collapsed-count{display:flex;align-items:center;justify-content:center;min-width:19px;height:19px;padding:0 4px;border-radius:6px;background:var(--cp-hover);color:var(--cp-muted);font-size:9px;font-variant-numeric:tabular-nums}
  .collapsed-wip{writing-mode:vertical-rl;text-orientation:upright;color:var(--cp-muted);font-size:7px;font-weight:650;letter-spacing:.05em}
  .collapsed-wip.over{color:var(--cp-danger-ink)}
  .compact .board-head{padding:16px 15px 9px;gap:10px}
  .compact h2{font-size:16px}
  .compact .purpose{display:block;max-width:62ch;margin-top:4px;font-size:9px;line-height:1.45;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .compact .stats{gap:5px}
  .compact .stat{padding:4px 8px;font-size:9px}
  .compact .stat strong{font-size:10px}
  .compact .toolbar{padding:0 15px 10px;gap:6px}
  .compact .search{max-width:310px}
  .compact .search input{height:30px;font-size:11px}
  .compact .select-wrap select{height:29px;max-width:135px;font-size:9px}
  .compact .filter-label,.compact .select-label{display:none}
  .compact .filter-chip{font-size:9px;padding:4px 7px}
  .compact .board{padding:0 12px 12px;gap:10px}
  .compact .lane{flex-basis:244px;min-width:232px;border-radius:11px}
  .compact .lane-header{padding:10px 10px 8px;gap:6px}
  .compact .lane-header h3{font-size:12px}
  .compact .lane-note{font-size:9px;padding:7px 10px 0}
  .compact .cards{gap:7px;padding:8px 8px 10px}
  .compact .card-main{padding:9px 10px}
  .compact .card-label{font-size:12px}
  .compact .card-summary{-webkit-line-clamp:2;font-size:10px;margin-top:3px}
  .compact .avatar{width:21px;height:21px;font-size:7px}
  .compact .priority{max-width:62px;font-size:7px}
  .compact .tags{margin-top:5px}
  .compact .card-meta{margin-top:6px}
  .compact .progress{margin-top:7px}
  .compact .progress-track{height:4px}
  .compact .card-details{padding:7px 9px 9px}
  .compact .notices{margin:0 12px 7px;padding:6px 8px;font-size:9px}
  .compact .no-match{margin:0 12px 8px;padding:7px 9px;font-size:9px}
  .compact .caption{padding:6px 12px;font-size:9px}
  .compact .collapsed-lane{padding:11px 0 9px;gap:7px}
  @container(max-width:720px){.board-head{padding:16px 16px 10px}.toolbar{padding:0 16px 11px}.board{padding:0 14px 14px;gap:10px}.lane{flex-basis:244px;min-width:232px}.notices,.no-match{margin-left:14px;margin-right:14px}.sort-wrap{margin-left:0}.caption{padding:8px 16px}}
  @container(max-width:520px){.board-head{padding:14px 12px 8px}.toolbar{padding:0 12px 9px}.search{flex-basis:100%;max-width:none}.board{padding:0 10px 10px;gap:9px}.lane{flex-basis:232px;min-width:218px}.notices,.no-match{margin-left:10px;margin-right:10px}}
  @media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important}}
  .kanban-view,.kanban-view.compact{background:var(--cp-bg);border:0;border-radius:0;color:var(--cp-fg)}
  .board-head,.compact .board-head{background:var(--cp-surface);color:var(--cp-fg);padding:clamp(14px,2.6cqw,32px);align-items:end}
  .board-head h2,.compact h2{font-size:clamp(20px,3cqw,36px);line-height:1.2;color:var(--cp-fg);letter-spacing:-.04em}
  .board-head .purpose{color:var(--cp-muted);font-size:12px}
  .stats .stat{background:transparent;border:0;border-radius:0;border-left:1px solid var(--cp-line);color:var(--cp-muted);box-shadow:none}.stats .stat strong{font:600 20px monospace;color:var(--cp-fg)}
  .status-strip{display:flex;height:3px;gap:2px}.status-strip i{flex-basis:0}
  .toolbar,.compact .toolbar{background:var(--cp-surface);padding:12px clamp(12px,2.6cqw,32px);border-bottom:1px solid var(--cp-line)}
  .board,.compact .board{padding:18px clamp(12px,2.6cqw,32px);gap:18px}
  .lane,.compact .lane{border:0;border-radius:0;box-shadow:none;background:transparent}
  .lane::before{height:3px;background:var(--lane-color)}
  .lane-header,.compact .lane-header{padding:12px 0;background:transparent;border-bottom:1px solid var(--cp-line)}
  .lane-header h3,.compact .lane-header h3{font-size:15px;color:var(--cp-fg)}.lane-header .lane-dot{display:none}
  .cards,.compact .cards{padding:10px 1px;gap:8px}.card{border:1px solid var(--cp-line);border-radius:4px;box-shadow:0 2px 0 var(--cp-shadow)}
  .card-main,.compact .card-main{padding:14px}.card-label,.compact .card-label{font-size:15px;color:var(--cp-fg)}
  .card-summary,.compact .card-summary{font-size:12px;color:var(--cp-muted)}.avatar{order:1}.lane-count{font:600 16px monospace;background:none;color:var(--cp-muted)}
  .compact .lane.collapsed{min-width:46px;flex-basis:46px}
  .group-switch{display:flex;gap:2px;border:1px solid var(--cp-line);border-radius:5px;padding:3px;background:var(--cp-surface)}.group-switch button{border:0;border-radius:3px;padding:4px 9px;background:transparent;color:var(--cp-muted);font-size:12px}.group-switch button[aria-pressed=true]{background:var(--cp-accent);color:var(--cp-on-accent)}
  .owner-board{overflow:auto;max-height:70vh;margin:18px clamp(10px,2.6cqw,32px);border:1px solid var(--cp-line);border-radius:7px;background:var(--cp-surface)}.owner-board table{min-width:100%;border-collapse:separate;border-spacing:0;text-align:left;font-size:13px}
  .owner-board th,.owner-board td{padding:9px;border-bottom:1px solid var(--cp-line);border-right:1px solid var(--cp-line)}.owner-board thead th{position:sticky;top:0;background:var(--cp-bg);z-index:2;padding:10px 12px}.owner-board tr th:first-child{position:sticky;left:0;z-index:1;min-width:105px;max-width:160px;background:var(--cp-bg);overflow-wrap:anywhere}.owner-board thead th:first-child{z-index:3}
  .owner-board td{min-width:180px;max-width:300px;vertical-align:top}.owner-board tbody th small,.owner-column b{font:11px ui-monospace,monospace;color:var(--cp-muted)}.owner-column{border-left:4px solid var(--lane-color);padding-left:7px}.owner-board .vacant{color:var(--cp-muted)}.owner-board .card+.card{margin-top:5px}.owner-board .card-main{padding:7px 9px}.owner-board .card-summary,.owner-board .avatar,.owner-board .type{display:none}.owner-board .card-label{font-size:13px}
</style>
