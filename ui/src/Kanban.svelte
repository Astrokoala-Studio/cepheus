<script>
  import { seriesScale, seriesPaint, statusColorRole } from '../../web/themes/series.js';
  import { isSelected, messages } from './data.js';
  import Value from './Value.svelte';
  let { state: view } = $props();
  let query = $state('');
  let priorityFilter = $state([]);
  let assigneeFilter = $state('');
  let collapsed = $state({});
  let collapsedRows = $state({});
  let sortMode = $state('order');
  let grouping = $state(null);
  let cardLayoutOverride = $state(null);
  let sortInitialized = $state(false);
  let popupAnchor = $state(null);
  let popupRect = $state(null);
  let rootEl = $state(null);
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
  const hasSwimlanes = $derived(Boolean(view.model.rowField) && (view.model.rows?.length ?? 0) > 0);
  const swimlaneMode = $derived((grouping ?? view.model.defaultBoardMode ?? 'columns') === 'swimlanes' && hasSwimlanes);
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

  function effectiveCardColumns(column) {
    if (cardLayoutOverride === 'stack') return 1;
    if (cardLayoutOverride === 'grid') {
      if (column.cardColumns && column.cardColumns !== 1) return column.cardColumns;
      if (view.model.cardColumns && view.model.cardColumns !== 1) return view.model.cardColumns;
      return 'auto';
    }
    return column.cardColumns ?? view.model.cardColumns ?? 1;
  }

  function isMultiColumn(cardCols) {
    return cardCols === 'auto' || (typeof cardCols === 'number' && cardCols > 1);
  }

  function cardsGridStyle(cardCols) {
    if (cardCols === 'auto') return 'grid-template-columns:repeat(auto-fill,minmax(190px,1fr))';
    if (typeof cardCols === 'number' && cardCols > 1) return `grid-template-columns:repeat(${cardCols},minmax(0,1fr))`;
    return '';
  }

  function laneMinWidth(cardCols) {
    if (typeof cardCols === 'number' && cardCols > 1) return Math.min(cardCols * 195 + 24, 960);
    if (cardCols === 'auto') return 320;
    return 260;
  }

  // An empty column keeps a thin, readable well instead of absorbing a flexible share.
  const emptyTrackWidth = 150;

  function trackWidth(column) {
    if (column.collapsed) return 52;
    return column.total ? laneMinWidth(column.cardCols) : emptyTrackWidth;
  }

  const matching = $derived(view.model.items.filter(matches));
  const columnRoles = $derived(seriesScale(view.model.columns.filter(column => !column.unmapped).map(column => column.id)));
  const board = $derived(view.model.columns.map((column) => {
    const cardCols = effectiveCardColumns(column);
    return {
      ...column,
      cardCols,
      multiCol: isMultiColumn(cardCols),
      paint: seriesPaint(column.unmapped ? 'muted' : statusColorRole(column.color, columnRoles.get(column.id))),
      collapsed: Boolean(collapsed[column.id]),
      cards: sortCards(column.items.filter(matches)),
    };
  }));
  const isGridActive = $derived(board.some((column) => column.multiCol));
  const rowRoles = $derived(seriesScale((view.model.rows ?? []).filter((row) => !row.ungrouped).map((row) => row.id)));

  const swimlaneRows = $derived.by(() => {
    const allRows = view.model.rows ?? [];
    if (!allRows.length) return [];
    const byId = new Map();
    for (const row of allRows) {
      byId.set(row.id, {
        ...row,
        paint: row.color ? seriesPaint(statusColorRole(row.color, rowRoles.get(row.id))) : null,
        collapsed: row.id in collapsedRows ? Boolean(collapsedRows[row.id]) : Boolean(row.collapsed),
        totalCount: 0,
        matchingCount: 0,
        cells: new Map(),
      });
    }
    for (const column of board) {
      for (const item of column.items) {
        const entry = byId.get(item.row);
        if (entry) entry.totalCount++;
      }
      for (const item of column.cards) {
        const entry = byId.get(item.row);
        if (!entry) continue;
        entry.matchingCount++;
        if (!entry.cells.has(column.id)) entry.cells.set(column.id, []);
        entry.cells.get(column.id).push(item);
      }
    }
    return [...byId.values()].filter((row) => !hasFilter || row.matchingCount > 0 || !row.inferred);
  });

  const swimlaneGridTemplate = $derived(
    board.map((column) => {
      if (column.collapsed) return '52px';
      if (!column.total) return `${emptyTrackWidth}px`;
      const minW = laneMinWidth(column.cardCols);
      const weight = typeof column.cardCols === 'number' && column.cardCols > 1 ? column.cardCols : 1;
      return `minmax(${minW}px,${weight}fr)`;
    }).join(' ')
  );

  // The row wells must span the whole track grid so their backgrounds do not stop at the viewport edge.
  const swimlaneMinWidth = $derived(
    board.reduce((width, column) => width + trackWidth(column), 0) + Math.max(0, board.length - 1) * 10
  );

  function toggleColumn(id) {
    collapsed = { ...collapsed, [id]: !collapsed[id] };
  }

  function toggleRow(id, currentCollapsed) {
    collapsedRows = { ...collapsedRows, [id]: !currentCollapsed };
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

  const selectedItem = $derived(selectedId ? view.model.items.find((item) => item.id === selectedId) ?? null : null);
  const selectedPaint = $derived(selectedItem ? board.find((column) => column.id === selectedItem.column)?.paint ?? null : null);

  function computePopupRect(el) {
    if (!el || !el.isConnected) return null;
    const rect = el.getBoundingClientRect();
    const popupW = Math.min(340, window.innerWidth - 24);
    const gap = 10;
    let left = rect.right + gap;
    if (left + popupW > window.innerWidth - 12) {
      const altLeft = rect.left - popupW - gap;
      left = altLeft >= 12 ? altLeft : Math.max(12, window.innerWidth - popupW - 12);
    }
    const maxTop = Math.max(12, window.innerHeight - 280);
    const top = Math.max(12, Math.min(rect.top, maxTop));
    return { left: Math.round(left), top: Math.round(top), width: Math.round(popupW) };
  }

  function selectCard(item, event) {
    if (selectedId === item.id) {
      view.select(null);
      popupAnchor = null;
      popupRect = null;
      return;
    }
    const cardEl = event?.currentTarget?.closest('.card') ?? null;
    popupAnchor = cardEl;
    popupRect = computePopupRect(cardEl);
    view.select(item.id);
  }

  function closePopup() {
    view.select(null);
    popupAnchor = null;
    popupRect = null;
  }

  $effect(() => {
    if (!selectedItem) {
      popupAnchor = null;
      popupRect = null;
      return;
    }
    const anchor = popupAnchor?.isConnected
      ? popupAnchor
      : rootEl?.querySelector(`.card[data-id="${CSS.escape(selectedItem.id)}"]`) ?? null;
    popupRect = computePopupRect(anchor) ?? { left: Math.max(12, Math.round(window.innerWidth - 360)), top: 80, width: 340 };
    const reposition = () => {
      const target = anchor?.isConnected ? anchor : rootEl?.querySelector(`.card[data-id="${CSS.escape(selectedItem.id)}"]`);
      if (target) popupRect = computePopupRect(target);
    };
    const onKey = (event) => { if (event.key === 'Escape') closePopup(); };
    const onPointerDown = (event) => {
      const path = event.composedPath?.() ?? [];
      if (path.some((node) => node?.classList?.contains?.('card-popup') || node?.classList?.contains?.('card'))) return;
      closePopup();
    };
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  });
</script>

{#snippet card(item)}
  <article class="card" data-id={item.id} data-selected={isSelected(item, view.selection)}>
    <button type="button" class="card-main" onclick={(event) => selectCard(item, event)} aria-pressed={isSelected(item, view.selection)}>
      <span class="card-top">
        {#if item.assignee}<span class="avatar" title={item.assignee.name} aria-hidden="true">{item.assignee.initials}</span>{/if}
        <span class="card-label">{item.label}</span>
        {#if item.priority}<span class="priority" data-tone={item.priorityTone}>{item.priority}</span>{/if}
      </span>
      {#if item.summary}<span class="card-summary">{item.summary}</span>{/if}
      {#if item.tags.length || item.type || item.due || item.badges.length}
        <span class="card-meta">
          {#if item.type}<span class="pill type"><Value value={item.type} /></span>{/if}
          {#each item.tags.slice(0, 3) as tag}<span class="tag">{tag}</span>{/each}
          {#if item.tags.length > 3}<span class="tag more">+{item.tags.length - 3}</span>{/if}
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
  </article>
{/snippet}

<section class="kanban-view" class:compact={options.compact} bind:this={rootEl} aria-label={title}>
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
          {#if swimlaneMode}<span class="stat"><strong>{swimlaneRows.length}</strong> {words.swimlanes}</span>{/if}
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
      {#if hasSwimlanes}<div class="group-switch" role="group" aria-label={words.swimlanes}>
        <button type="button" aria-pressed={!swimlaneMode} onclick={() => grouping = 'columns'}>{words.columnsMode}</button>
        <button type="button" aria-pressed={swimlaneMode} onclick={() => grouping = 'swimlanes'}>{words.swimlanesMode}</button>
      </div>{/if}
      <div class="group-switch" role="group" aria-label={words.cardLayout}>
        <button type="button" aria-pressed={!isGridActive} onclick={() => cardLayoutOverride = 'stack'}>{words.cardStack}</button>
        <button type="button" aria-pressed={isGridActive} onclick={() => cardLayoutOverride = 'grid'}>{words.cardGrid}</button>
      </div>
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
    {#if swimlaneMode}
      <div class="swimlane-board" role="region" aria-label={words.board}>
        <div class="swimlane-scroll" style={`min-width:max(100%,${swimlaneMinWidth}px)`}>
          <div class="swimlane-col-head" style={`grid-template-columns:${swimlaneGridTemplate}`}>
            {#each board as column (column.id)}
              {#if column.collapsed}
                <button type="button" class="swimlane-col-collapsed" data-column={column.id} style={`--lane-color:${column.paint}`} aria-expanded="false" aria-label={`${words.expand} ${column.label}`} title={`${column.label} (${column.cards.length})`} onclick={() => toggleColumn(column.id)}>
                  <span class="collapsed-count">{column.cards.length}</span>
                </button>
              {:else}
                <div class="swimlane-col" data-column={column.id} style={`--lane-color:${column.paint}`}>
                  <h3>{column.label}</h3>
                  <span class="lane-count" role="status">{column.cards.length}{#if hasFilter && column.cards.length !== column.total} / {column.total}{/if}</span>
                  {#if column.wipLimit != null}<span class="wip" class:over={column.overLimit} title={`${words.wipLimit} ${column.wipLimit}`}>WIP {column.total}/{column.wipLimit}</span>{/if}
                  {#if collapsible}<button type="button" class="collapse" aria-label={`${words.collapse} ${column.label}`} aria-expanded="true" onclick={() => toggleColumn(column.id)}>‹</button>{/if}
                </div>
              {/if}
            {/each}
          </div>
          {#each swimlaneRows as row (row.id)}
            <section class="swimlane-group" class:collapsed={row.collapsed} data-row={row.id} aria-label={`${row.label}: ${row.matchingCount} ${words.cards}`}>
              <button type="button" class="swimlane-bar" aria-expanded={!row.collapsed} onclick={() => toggleRow(row.id, row.collapsed)}>
                <span class="swimlane-bar-inner">
                  <span class="swimlane-chevron" aria-hidden="true">{row.collapsed ? '▸' : '▾'}</span>
                  {#if row.paint}<span class="swimlane-dot" style={`background:${row.paint}`} aria-hidden="true"></span>{/if}
                  <span class="swimlane-title">{row.label}</span>
                  <span class="swimlane-count">{row.matchingCount}{#if hasFilter && row.matchingCount !== row.totalCount} / {row.totalCount}{/if}</span>
                  {#if row.description}<span class="swimlane-desc">{row.description}</span>{/if}
                </span>
              </button>
              {#if !row.collapsed}
                <div class="swimlane-cells" style={`grid-template-columns:${swimlaneGridTemplate}`}>
                  {#each board as column (column.id)}
                    {@const cellCards = row.cells.get(column.id) ?? []}
                    {#if column.collapsed}
                      <div class="swimlane-cell collapsed-cell" data-column={column.id} style={`--lane-color:${column.paint}`}>
                        {#if cellCards.length}<span class="collapsed-count">{cellCards.length}</span>{/if}
                      </div>
                    {:else}
                      <div class="swimlane-cell" class:card-grid={column.multiCol} class:is-empty={!cellCards.length} data-column={column.id} style={`--lane-color:${column.paint};${cardsGridStyle(column.cardCols)}`}>
                        {#each cellCards as item (item.id)}
                          {@render card(item)}
                        {/each}
                      </div>
                    {/if}
                  {/each}
                </div>
              {/if}
            </section>
          {/each}
        </div>
      </div>
    {:else}
    <div class="board" class:grid-board={isGridActive} role="list" aria-label={words.board}>
      {#each board as column (column.id)}
        <section class="lane" class:collapsed={column.collapsed} class:grid-lane={!column.collapsed && column.multiCol} class:is-empty={!column.collapsed && !column.total} role="listitem" data-column={column.id} style={`--lane-color:${column.paint}${!column.collapsed && column.multiCol ? `;--lane-min:${laneMinWidth(column.cardCols)}px;--lane-grow:${typeof column.cardCols === 'number' ? column.cardCols : 1}` : ''}`} aria-label={`${column.label}: ${column.cards.length} ${words.cards}`}>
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
            <div class="cards" class:card-grid={column.multiCol} style={cardsGridStyle(column.cardCols)}>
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
  {#if selectedItem && popupRect}
    <div class="card-popup" role="dialog" aria-label={selectedItem.label} style={`left:${popupRect.left}px;top:${popupRect.top}px;width:${popupRect.width}px;${selectedPaint ? `--lane-color:${selectedPaint}` : ''}`}>
      <div class="popup-head">
        <div class="popup-title-row">
          {#if selectedItem.priority}<span class="priority inline" data-tone={selectedItem.priorityTone}>{selectedItem.priority}</span>{/if}
          <h3>{selectedItem.label}</h3>
        </div>
        <button type="button" class="detail-close" aria-label={words.close} onclick={closePopup}>×</button>
      </div>
      {#if selectedItem.summary}<p class="popup-summary">{selectedItem.summary}</p>{/if}
      {#if showProgress && selectedItem.progress}
        <div class="progress popup-progress" aria-label={`${words.progress} ${selectedItem.progress.text}`}>
          <span class="progress-track"><span class="progress-fill" style={`width:${selectedItem.progress.percent}%`}></span></span>
          <span class="progress-text">{selectedItem.progress.text}</span>
        </div>
      {/if}
      <dl class="popup-dl">
        {#if selectedItem.type}<dt>{words.type}</dt><dd><Value value={selectedItem.type} /></dd>{/if}
        {#if selectedItem.statusText}<dt>{words.status}</dt><dd title={selectedItem.statusLabel !== selectedItem.statusText ? selectedItem.statusText : null}>{selectedItem.statusLabel || selectedItem.statusText}</dd>{/if}
        {#if selectedItem.assignee}<dt>{words.assignee}</dt><dd>{selectedItem.assignee.name}</dd>{/if}
        {#if selectedItem.due}<dt>{words.due}</dt><dd>{selectedItem.due}</dd>{/if}
        {#if selectedItem.tags.length}<dt>{words.tags}</dt><dd class="tag-list">{#each selectedItem.tags as tag}<span class="tag">{tag}</span>{/each}</dd>{/if}
        {#each selectedItem.badges as badge}<dt>{badge.label}</dt><dd>{badge.value}</dd>{/each}
        {#each selectedItem.details as detail}<dt>{detail.label}</dt><dd><Value value={detail.raw} /></dd>{/each}
      </dl>
      {#if selectedItem.links.length}<div class="sources">{#each selectedItem.links as url, index}<a href={url} target="_blank" rel="noopener noreferrer">{words.source}{selectedItem.links.length > 1 ? ` ${index + 1}` : ''} ↗</a>{/each}</div>{/if}
    </div>
  {/if}
  {#if options.caption}<footer class="caption">{options.caption}</footer>{/if}
</section>

<style>
  .kanban-view{display:flex;flex-direction:column;height:100%;min-height:0;color:var(--cp-fg);background:var(--cp-bg);overflow:hidden}
  .board-head{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;padding:12px 20px 10px;background:var(--cp-surface)}
  .board-heading{min-width:0;flex:1 1 280px;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
  h2{margin:0;font-size:18px;line-height:1.25;font-weight:700;letter-spacing:-.02em;color:var(--cp-fg)}
  .purpose{margin:0;font-size:12px;line-height:1.4;color:var(--cp-muted)}
  .stats{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
  .stat{display:inline-flex;align-items:baseline;gap:4px;padding:3px 9px;border:1px solid var(--cp-line);border-radius:999px;background:var(--cp-bg);color:var(--cp-muted);font-size:11px;line-height:1.35;white-space:nowrap}
  .stat strong{font-size:12.5px;font-weight:700;color:var(--cp-fg);font-variant-numeric:tabular-nums}
  .stat-total{color:var(--cp-muted);font-size:10px}
  .stat.alert{border-color:var(--cp-danger);background:var(--cp-danger-soft);color:var(--cp-danger-ink)}
  .stat.alert strong{color:var(--cp-danger-ink)}
  .status-strip{display:flex;height:3px;gap:2px;background:var(--cp-surface)}.status-strip i{flex-basis:0}
  .toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 20px;background:var(--cp-surface);border-bottom:1px solid var(--cp-line)}
  .group-switch{display:inline-flex;gap:2px;border:1px solid var(--cp-line);border-radius:7px;padding:2px;background:var(--cp-bg)}
  .group-switch button{border:0;border-radius:5px;padding:4px 9px;background:transparent;color:var(--cp-muted);font-size:11.5px;font-weight:500;line-height:1.2;cursor:pointer;transition:background .12s,color .12s}
  .group-switch button:hover{color:var(--cp-fg)}
  .group-switch button[aria-pressed=true]{background:var(--cp-surface);color:var(--cp-fg);font-weight:600;box-shadow:0 1px 2px var(--cp-shadow)}
  .search{position:relative;display:flex;align-items:center;flex:1 1 200px;max-width:300px}
  .search-icon{position:absolute;left:10px;width:13px;height:13px;fill:none;stroke:var(--cp-muted);stroke-width:1.7;stroke-linecap:round;pointer-events:none}
  .search input{width:100%;height:30px;padding:0 28px;border:1px solid var(--cp-line);border-radius:7px;background:var(--cp-bg);color:var(--cp-fg);font-size:12px;outline:none}
  .search input::placeholder{color:var(--cp-muted)}
  .search input:focus{border-color:var(--cp-accent);background:var(--cp-surface);box-shadow:0 0 0 2px color-mix(in srgb,var(--cp-accent) 18%,transparent)}
  .search-clear{position:absolute;right:4px;display:flex;align-items:center;justify-content:center;width:22px;height:22px;border:0;border-radius:50%;background:transparent;color:var(--cp-muted);font-size:13px;line-height:1;cursor:pointer}
  .search-clear:hover{background:var(--cp-hover);color:var(--cp-accent-ink)}
  .filters{display:flex;align-items:center;gap:4px;flex-wrap:wrap;min-width:0}
  .filter-label,.select-label{font-size:10px;font-weight:600;color:var(--cp-muted);white-space:nowrap}
  .filter-chip{padding:3px 8px;border:1px solid var(--cp-line);border-radius:999px;background:var(--cp-bg);color:var(--cp-muted);font-size:11px;line-height:1.3;cursor:pointer}
  .filter-chip:hover{background:var(--cp-hover);color:var(--cp-fg)}
  .filter-chip.active{border-color:var(--cp-accent);background:var(--cp-selected);color:var(--cp-accent-ink);font-weight:600}
  .select-wrap{display:flex;align-items:center;gap:5px}
  .select-wrap select{height:30px;max-width:140px;padding:0 8px;border:1px solid var(--cp-line);border-radius:7px;background:var(--cp-bg);color:var(--cp-fg);font-size:11.5px;outline:none;cursor:pointer}
  .select-wrap select:focus{border-color:var(--cp-accent)}
  .sort-wrap{margin-left:auto}
  .clear-filters{padding:4px 9px;border:1px solid var(--cp-line);border-radius:7px;background:var(--cp-bg);color:var(--cp-muted);font-size:11px;cursor:pointer}
  .clear-filters:hover{background:var(--cp-hover);color:var(--cp-fg)}
  .notices{display:grid;gap:4px;margin:10px 20px 0;padding:7px 10px;border:1px solid var(--cp-warning);border-radius:8px;background:var(--cp-warning-soft);color:var(--cp-warning-ink);font-size:11px;line-height:1.45}
  .notices p{margin:0}.notices .rule-error{color:var(--cp-danger-ink)}
  .board{display:flex;flex:1;align-items:stretch;gap:12px;min-height:0;padding:12px 20px 18px;overflow-x:auto;scrollbar-width:thin;scrollbar-color:var(--cp-line-strong) transparent}
  .lane{position:relative;display:flex;flex:1 1 270px;flex-direction:column;min-width:250px;max-width:420px;min-height:0;border:1px solid color-mix(in srgb,var(--cp-line) 90%,transparent);border-radius:10px;background:color-mix(in srgb,var(--cp-line) 24%,var(--cp-bg));overflow:hidden}
  .lane::before{content:"";position:absolute;z-index:2;top:0;left:0;right:0;height:3px;background:var(--lane-color,var(--cp-accent))}
  .lane.grid-lane{flex:var(--lane-grow,1) 1 var(--lane-min,320px);min-width:var(--lane-min,320px);max-width:none}
  .lane.is-empty{flex:0 1 190px;min-width:170px;max-width:210px}
  .lane.collapsed{flex:0 0 46px;min-width:46px;max-width:46px}
  .lane-header{position:sticky;z-index:1;top:0;display:flex;align-items:center;gap:7px;padding:11px 11px 9px;border-bottom:1px solid color-mix(in srgb,var(--cp-line) 75%,transparent);background:color-mix(in srgb,var(--cp-surface) 72%,var(--cp-bg))}
  .lane-dot{width:8px;height:8px;flex:none;border-radius:50%;background:var(--lane-color,var(--cp-accent))}
  .lane-header h3{flex:1;min-width:0;margin:0;font-size:13px;font-weight:680;line-height:1.3;color:var(--cp-fg);overflow-wrap:anywhere}
  .lane-count{padding:1px 7px;border-radius:999px;background:var(--cp-surface);border:1px solid var(--cp-line);color:var(--cp-muted);font:600 11px/1.45 ui-monospace,monospace;white-space:nowrap}
  .wip{padding:1px 6px;border-radius:5px;background:var(--cp-surface);border:1px solid var(--cp-line);color:var(--cp-muted);font-size:10px;font-weight:650;letter-spacing:.02em;white-space:nowrap}
  .wip.over{border-color:color-mix(in srgb,var(--cp-danger) 40%,transparent);background:var(--cp-danger-soft);color:var(--cp-danger-ink)}
  .collapse{display:flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:0;border-radius:5px;background:transparent;color:var(--cp-muted);font-size:14px;line-height:1;flex:none;cursor:pointer}
  .collapse:hover{background:var(--cp-hover);color:var(--cp-fg)}
  .lane-note{margin:0;padding:7px 11px 0;color:var(--cp-muted);font-size:11px;line-height:1.45}
  .cards{display:flex;flex:1;flex-direction:column;gap:8px;min-height:0;padding:9px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--cp-line-strong) transparent}
  .cards.card-grid{display:grid;align-content:start;align-items:start;gap:8px}
  .cards.card-grid .lane-empty{grid-column:1/-1}
  .card{border:1px solid var(--cp-line);border-radius:8px;background:var(--cp-surface);box-shadow:0 1px 2px var(--cp-shadow);transition:border-color .14s ease,box-shadow .14s ease,transform .14s ease}
  .card:hover{border-color:color-mix(in srgb,var(--lane-color,var(--cp-accent)) 45%,var(--cp-line));box-shadow:0 4px 12px var(--cp-shadow);transform:translateY(-1px)}
  .card[data-selected=true]{border-color:var(--lane-color,var(--cp-accent));box-shadow:0 0 0 2px var(--cp-accent-soft),0 5px 14px var(--cp-shadow)}
  .card-main{display:block;width:100%;padding:9px 11px;border:0;border-radius:7px;background:transparent;text-align:left;color:inherit;font:inherit;cursor:pointer}
  .card-top{display:flex;align-items:center;gap:6px}
  .avatar{order:1;display:flex;align-items:center;justify-content:center;flex:none;width:21px;height:21px;border-radius:50%;background:var(--cp-bg);color:var(--cp-muted);font-size:9px;font-weight:700;box-shadow:0 0 0 1px var(--cp-line) inset}
  .card-label{flex:1;min-width:0;color:var(--cp-fg);font-size:13px;font-weight:640;line-height:1.35;letter-spacing:-.005em;overflow-wrap:anywhere;white-space:pre-line}
  .priority{flex:none;max-width:68px;padding:1px 6px;border-radius:4px;background:var(--cp-hover);color:var(--cp-muted);font-size:10px;font-weight:700;line-height:1.5;letter-spacing:.02em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .priority.inline{display:inline-block;max-width:none;font-size:10px}
  .priority[data-tone=high]{background:var(--cp-danger-soft);color:var(--cp-danger-ink)}
  .priority[data-tone=low]{background:var(--cp-success-soft);color:var(--cp-success-ink)}
  .card-summary{display:-webkit-box;margin-top:4px;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;color:var(--cp-muted);font-size:11.5px;line-height:1.45;white-space:pre-line}
  .card-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:6px}
  .tag,.pill{display:inline-block;max-width:100%;padding:1px 6px;border-radius:4px;font-size:10px;line-height:1.5;overflow-wrap:anywhere}
  .tag{background:var(--cp-bg);color:var(--cp-muted);border:1px solid color-mix(in srgb,var(--cp-line) 70%,transparent)}
  .tag.more{background:var(--cp-hover);color:var(--cp-muted)}
  .pill{background:var(--cp-bg);color:var(--cp-muted)}
  .pill.type{background:color-mix(in srgb,var(--cp-accent) 10%,var(--cp-bg));color:var(--cp-accent-ink);font-weight:500}
  .pill.badge strong{color:var(--cp-fg);font-weight:600}
  .pill.due{background:var(--cp-warning-soft);color:var(--cp-warning-ink)}
  .progress{display:flex;align-items:center;gap:6px;margin-top:7px}
  .progress-track{height:4px;flex:1;border-radius:999px;background:var(--cp-bg);overflow:hidden}
  .progress-fill{display:block;height:100%;border-radius:inherit;background:var(--lane-color,var(--cp-accent))}
  .progress-text{flex:none;color:var(--cp-muted);font:500 10px/1 ui-monospace,monospace}
  .card-popup{position:fixed;z-index:30;max-height:calc(100vh - 24px);overflow-y:auto;padding:12px 14px 14px;border:1px solid var(--cp-line);border-top:3px solid var(--lane-color,var(--cp-accent));border-radius:10px;background:var(--cp-surface);box-shadow:0 12px 32px rgba(0,0,0,.16),0 2px 6px var(--cp-shadow);animation:popup-in .12s ease-out}
  @keyframes popup-in{from{opacity:0;transform:translateY(3px) scale(.98)}to{opacity:1;transform:none}}
  .popup-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
  .popup-title-row{display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap}
  .popup-head h3{margin:0;font-size:14px;font-weight:700;line-height:1.35;color:var(--cp-fg);overflow-wrap:anywhere}
  .popup-summary{margin:8px 0 0;color:var(--cp-muted);font-size:12px;line-height:1.55;white-space:pre-line}
  .popup-progress{margin-top:10px}
  .popup-dl{margin-top:10px;padding-top:10px;border-top:1px solid var(--cp-line)}
  .detail-close{display:flex;align-items:center;justify-content:center;flex:none;width:22px;height:22px;padding:0;border:0;border-radius:5px;background:transparent;color:var(--cp-muted);font-size:15px;line-height:1;cursor:pointer}
  .detail-close:hover{background:var(--cp-hover);color:var(--cp-fg)}
  dl{display:grid;grid-template-columns:68px 1fr;gap:5px 10px;margin:0}
  dt{padding-top:1px;color:var(--cp-muted);font-size:10.5px;line-height:1.5}
  dd{margin:0;color:var(--cp-fg);font-size:11.5px;line-height:1.5;overflow-wrap:anywhere;white-space:pre-line}
  dd.tag-list{display:flex;flex-wrap:wrap;gap:4px}
  .sources{display:flex;flex-wrap:wrap;gap:10px;margin-top:7px;font-size:10px}
  .sources a{color:var(--cp-accent-ink);text-underline-offset:3px}
  .lane-empty{margin:0;padding:18px 8px;border:1px dashed var(--cp-line);border-radius:7px;background:color-mix(in srgb,var(--cp-surface) 50%,transparent);color:var(--cp-muted);font-size:11px;text-align:center}
  .empty,.no-match{display:flex;flex:1;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:24px;color:var(--cp-warning-ink);font-size:12px;text-align:center}
  .empty strong{color:var(--cp-muted);font-size:13px;font-weight:650}
  .empty-art{display:flex;gap:4px;margin-bottom:4px}
  .empty-art i{display:block;width:18px;height:28px;border:1px solid var(--cp-line);border-radius:5px;background:var(--cp-surface);box-shadow:0 2px 4px var(--cp-shadow)}
  .empty-art i:nth-child(2){transform:translateY(-3px)}
  .no-match{flex:none;flex-direction:row;justify-content:space-between;margin:10px 20px 0;padding:8px 12px;border:1px solid var(--cp-warning);border-radius:8px;background:var(--cp-warning-soft);color:var(--cp-warning-ink);font-size:11px;text-align:left}
  .action{padding:4px 9px;border:1px solid var(--cp-line);border-radius:6px;background:var(--cp-surface);color:var(--cp-muted);font-size:11px;white-space:nowrap;cursor:pointer}
  .action:hover{background:var(--cp-hover)}
  .caption{padding:8px 20px;border-top:1px solid var(--cp-line);background:var(--cp-surface);color:var(--cp-muted);font-size:11px;line-height:1.45}
  .collapsed-lane{display:flex;flex:1;flex-direction:column;align-items:center;gap:8px;width:100%;height:100%;padding:12px 0;border:0;background:transparent;color:inherit;cursor:pointer}
  .collapsed-lane:hover{background:var(--cp-hover)}
  .collapsed-label{writing-mode:vertical-rl;text-orientation:upright;color:var(--cp-muted);font-size:11px;font-weight:650;letter-spacing:.08em;white-space:nowrap}
  .collapsed-count{display:flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:var(--cp-surface);border:1px solid var(--cp-line);color:var(--cp-muted);font:600 10px/1 ui-monospace,monospace}
  .collapsed-wip{writing-mode:vertical-rl;text-orientation:upright;color:var(--cp-muted);font-size:8px;font-weight:650;letter-spacing:.05em}
  .collapsed-wip.over{color:var(--cp-danger-ink)}
  .swimlane-board{flex:1;min-height:0;overflow:auto;padding:10px 20px 18px;scrollbar-width:thin;scrollbar-color:var(--cp-line-strong) transparent}
  .swimlane-scroll{display:flex;flex-direction:column;gap:10px}
  .swimlane-col-head{position:sticky;top:-10px;z-index:4;display:grid;gap:10px;padding:0 0 6px;background:var(--cp-bg)}
  .swimlane-col{position:relative;display:flex;align-items:center;gap:7px;padding:8px 11px;border:1px solid color-mix(in srgb,var(--cp-line) 90%,transparent);border-top:3px solid var(--lane-color,var(--cp-accent));border-radius:8px;background:var(--cp-surface);box-shadow:0 1px 2px var(--cp-shadow)}
  .swimlane-col h3{flex:1;min-width:0;margin:0;font-size:13px;font-weight:680;line-height:1.3;color:var(--cp-fg);overflow-wrap:anywhere}
  .swimlane-col-collapsed{display:flex;align-items:center;justify-content:center;padding:8px 0;border:1px solid color-mix(in srgb,var(--cp-line) 90%,transparent);border-top:3px solid var(--lane-color,var(--cp-accent));border-radius:8px;background:var(--cp-surface);cursor:pointer}
  .swimlane-col-collapsed:hover{background:var(--cp-hover)}
  .swimlane-group{display:flex;flex-direction:column;gap:8px;padding:8px;border:1px solid color-mix(in srgb,var(--cp-line) 80%,transparent);border-radius:10px;background:color-mix(in srgb,var(--cp-surface) 42%,var(--cp-bg))}
  .swimlane-group.collapsed{padding:4px 8px}
  .swimlane-bar{display:block;width:100%;padding:0;border:0;border-radius:6px;background:transparent;color:var(--cp-fg);text-align:left;cursor:pointer}
  .swimlane-bar:hover{background:var(--cp-hover)}
  .swimlane-bar-inner{position:sticky;left:0;display:inline-flex;align-items:center;gap:7px;padding:4px 6px;max-width:100%}
  .swimlane-chevron{display:inline-flex;align-items:center;justify-content:center;width:16px;color:var(--cp-muted);font-size:12px}
  .swimlane-dot{width:8px;height:8px;border-radius:50%;flex:none}
  .swimlane-title{font-size:13px;font-weight:700;color:var(--cp-fg)}
  .swimlane-count{padding:1px 7px;border-radius:999px;background:var(--cp-surface);border:1px solid var(--cp-line);color:var(--cp-muted);font:600 10.5px/1.45 ui-monospace,monospace}
  .swimlane-desc{color:var(--cp-muted);font-size:11px;margin-left:2px}
  .swimlane-cells{display:grid;gap:10px;align-items:stretch}
  .swimlane-cell{display:flex;flex-direction:column;gap:8px;min-width:0;min-height:54px;padding:8px;border-radius:8px;border:1px solid color-mix(in srgb,var(--cp-line) 80%,transparent);background:color-mix(in srgb,var(--cp-line) 24%,var(--cp-bg))}
  .swimlane-cell.is-empty{border-style:dashed;background:color-mix(in srgb,var(--cp-line) 12%,var(--cp-bg))}
  .swimlane-cell.card-grid{display:grid;align-content:start;align-items:start;gap:8px}
  .swimlane-cell.collapsed-cell{align-items:center;justify-content:flex-start;padding:8px 0;min-height:44px;background:color-mix(in srgb,var(--cp-line) 18%,var(--cp-bg))}
  .compact .board-head{padding:10px 14px 8px;gap:8px}
  .compact h2{font-size:16px}
  .compact .purpose{font-size:11px}
  .compact .toolbar{padding:6px 14px;gap:6px}
  .compact .filter-label,.compact .select-label{display:none}
  .compact .board{padding:10px 14px 14px;gap:10px}
  .compact .lane{flex-basis:240px;min-width:225px}
  .compact .lane.is-empty{flex:0 1 180px;min-width:160px;max-width:200px}
  .compact .lane.collapsed{min-width:42px;flex-basis:42px}
  .compact .cards{gap:6px;padding:7px}
  .compact .card-main{padding:8px 9px}
  .compact .card-label{font-size:12px}
  .compact .card-summary{font-size:11px;margin-top:3px}
  .compact .swimlane-board{padding:8px 14px 14px}
  .compact .swimlane-col-head{top:-8px}
  .compact .swimlane-col-head,.compact .swimlane-cells{gap:8px}
  .compact .swimlane-cell{padding:6px;gap:6px}
  .compact .caption{padding:6px 14px;font-size:10px}
  @container(max-width:720px){.board-head{padding:10px 14px 8px}.toolbar{padding:6px 14px}.board{padding:10px 12px 12px;gap:10px}.lane{flex-basis:240px;min-width:225px}.sort-wrap{margin-left:0}.caption{padding:7px 14px}}
  @container(max-width:520px){.search{flex-basis:100%;max-width:none}}
  @media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important}}
</style>
