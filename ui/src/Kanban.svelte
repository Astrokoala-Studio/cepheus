<script>
  import { isSelected, messages } from './data.js';
  import Value from './Value.svelte';
  let { state: view } = $props();
  let query = $state('');
  const options = $derived(view.props.options ?? {});
  const words = $derived(messages(options));
  const needle = $derived(query.trim().toLowerCase());
  const matching = $derived(view.model.items.filter((item) =>
    !needle || `${item.label} ${item.summary} ${item.statusText} ${item.type}`.toLowerCase().includes(needle)));
  const board = $derived(view.model.columns.map((column) => ({
    ...column,
    cards: column.items.filter((item) =>
      !needle || `${item.label} ${item.summary} ${item.statusText} ${item.type}`.toLowerCase().includes(needle)),
  })));
  const selectedId = $derived(view.selection?.id ?? null);
  const showProgress = $derived(options.showProgress !== false);
</script>

<section class="kanban-view" class:compact={options.compact} aria-label={options.title ?? words.board}>
  <header class="toolbar">
    <h2 class="view-title">{options.title ?? words.board}</h2>
    <span class="count" role="status">{matching.length} {words.cards}</span>
    <label class="search"><input aria-label={words.search} placeholder={words.search} type="search" bind:value={query} /></label>
    <button class="action" onclick={() => view.select(null)}>{words.clear}</button>
  </header>
  {#if view.model.partial || view.model.invalid || view.model.omitted || view.model.ruleErrors.length}
    <div class="notices" role="status">
      {#if view.model.partial}<p>{words.partial}</p>{/if}
      {#if view.model.invalid}<p>{view.model.invalid} {words.invalid}</p>{/if}
      {#if view.model.omitted}<p>{view.model.omitted} {words.omittedCards}</p>{/if}
      {#if view.model.ruleErrors.length}<p class="rule-error">{words.ruleInvalid}: {#each view.model.ruleErrors as failure, index}{#if index}s; {/if}{failure.column} — {failure.message}{/each}</p>{/if}
    </div>
  {/if}
  {#if !matching.length && !view.model.items.length}<div class="empty">{words.noCards}</div>{/if}
  {#if matching.length || view.model.columns.length}
    <div class="board" role="list" aria-label={words.board}>
      {#each board as column (column.id)}
        <section class="lane" role="listitem" data-column={column.id} style={`--lane-color:${column.color}`} aria-label={`${column.label}: ${column.cards.length} ${words.cards}`}>
          <header class="lane-header">
            <span class="lane-dot" aria-hidden="true"></span>
            <h3>{column.label}</h3>
            <span class="lane-count" role="status">{column.cards.length}{#if needle && column.cards.length !== column.total} / {column.total}{/if}</span>
            {#if column.wipLimit != null}<span class="wip" class:over={column.overLimit} title={`${words.wipLimit} ${column.wipLimit}`}>WIP {column.total}/{column.wipLimit}</span>{/if}
          </header>
          {#if column.description}<p class="lane-note">{column.description}</p>{/if}
          <div class="cards">
            {#if !column.cards.length}<p class="lane-empty">{words.noCards}</p>{/if}
            {#each column.cards as item (item.id)}
              <article class="card" data-id={item.id} data-selected={isSelected(item, view.selection)}>
                <button type="button" class="card-main" onclick={() => view.select(selectedId === item.id ? null : item.id)} aria-pressed={isSelected(item, view.selection)}>
                  <span class="card-label">{item.label}</span>
                  {#if item.summary}<span class="card-summary">{item.summary}</span>{/if}
                  {#if item.type || item.due}
                    <span class="card-meta">
                      {#if item.type}<span class="pill type"><Value value={item.type} /></span>{/if}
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
                    <dl>
                      {#if item.type}<dt>{words.type}</dt><dd><Value value={item.type} /></dd>{/if}
                      {#if item.statusText}<dt>{words.status}</dt><dd title={item.statusLabel !== item.statusText ? item.statusText : null}>{item.statusLabel || item.statusText}</dd>{/if}
                      {#if item.progress}<dt>{words.progress}</dt><dd>{item.progress.text}</dd>{/if}
                      {#if item.due}<dt>{words.due}</dt><dd>{item.due}</dd>{/if}
                      {#each item.details as detail}<dt>{detail.label}</dt><dd><Value value={detail.raw} /></dd>{/each}
                    </dl>
                    {#if item.links.length}<div class="sources">{#each item.links as url, index}<a href={url} target="_blank" rel="noopener noreferrer">{words.source}{item.links.length > 1 ? ` ${index + 1}` : ''} ↗</a>{/each}</div>{/if}
                  </div>
                {/if}
              </article>
            {/each}
          </div>
        </section>
      {/each}
    </div>
  {:else if matching.length === 0}
    <div class="empty">{words.noMatch}</div>
  {/if}
  {#if options.caption}<footer class="caption">{options.caption}</footer>{/if}
</section>

<style>
  .kanban-view{border:1px solid #dce5e1;border-radius:12px;background:#fff;overflow:hidden}
  .board{display:flex;align-items:flex-start;gap:14px;padding:16px;overflow-x:auto;min-height:220px}
  .lane{flex:0 0 278px;min-width:0;background:#f7faf8;border:1px solid #e0e9e4;border-top:3px solid var(--lane-color,#2f7d63);border-radius:9px;padding:0 10px 10px;display:flex;flex-direction:column;max-height:var(--cepheus-kanban-height,640px);}
  .lane-header{display:flex;align-items:center;gap:7px;padding:11px 2px 8px;position:sticky;top:0;background:#f7faf8;z-index:1}
  .lane-dot{width:9px;height:9px;border-radius:50%;background:var(--lane-color,#2f7d63);flex:none}
  .lane-header h3{margin:0;font-size:13px;font-weight:650;color:#2d4037;overflow-wrap:anywhere;flex:1;min-width:0}
  .lane-count{font-size:11px;color:#74877c;flex:none}
  .wip{font-size:9px;letter-spacing:.04em;color:#7f8f86;background:#edf3ef;border-radius:999px;padding:2px 7px;flex:none}
  .wip.over{color:#9c3f2e;background:#fcefeb}
  .lane-note{margin:0 2px 8px;font-size:10px;line-height:1.5;color:#7f9187}
  .cards{display:flex;flex-direction:column;gap:8px;padding-top:2px}
  .card{border:1px solid #e4ebe7;border-radius:7px;background:#fff;overflow:hidden}
  .card[data-selected=true]{border-color:#7fb39f;box-shadow:0 2px 8px #21583d0d}
  .card-main{display:block;width:100%;border:0;background:none;padding:10px 11px;text-align:left;color:inherit;font:inherit}
  .card-main:hover{background:#fbfdfb}
  .card-label{display:block;font-size:13px;font-weight:620;line-height:1.5;color:#294138;overflow-wrap:anywhere;white-space:pre-line}
  .card-summary{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;margin-top:4px;font-size:11px;line-height:1.65;color:#708176;white-space:pre-line}
  .card[data-selected=true] .card-summary{-webkit-line-clamp:unset}
  .card-meta{display:flex;flex-wrap:wrap;gap:5px;margin-top:7px}
  .pill{display:inline-block;max-width:100%;padding:2px 6px;border-radius:4px;font-size:9px;line-height:1.5;color:#6d7f74;background:#f0f5f2;overflow-wrap:anywhere}
  .pill.due{color:#8b6a3d;background:#faf5ea}
  .progress{display:flex;align-items:center;gap:7px;margin-top:8px}
  .progress-track{flex:1;height:4px;background:#e8efeb;border-radius:999px;overflow:hidden}
  .progress-fill{display:block;height:100%;background:var(--lane-color,#2f7d63);border-radius:inherit}
  .progress-text{font-size:9px;color:#7d8e83;flex:none}
  .card-details{border-top:1px solid #e4ebe7;padding:9px 11px 10px;background:#fbfdfb}
  dl{display:grid;grid-template-columns:auto 1fr;gap:3px 10px;margin:0}
  dt{font-size:9px;color:#7b8c81;padding-top:2px}
  dd{font-size:11px;line-height:1.6;margin:0;color:#41594b;overflow-wrap:anywhere;white-space:pre-line}
  .sources{display:flex;gap:12px;flex-wrap:wrap;font-size:10px;margin-top:9px}
  .sources a{color:#28745e;text-underline-offset:4px}
  .lane-empty{margin:0;padding:18px 8px;text-align:center;font-size:10px;color:#94a39a;border:1px dashed #dbe6e0;border-radius:7px}
  .empty{padding:45px 20px;text-align:center;color:#71818a}
  .notices{padding:8px 16px 0;color:#8d6124;font-size:11px;display:grid;gap:3px}
  .notices p{margin:0}.notices .rule-error{color:#9c3f2e}
  .caption{font-size:11px;line-height:1.6;color:#647680;padding:10px 16px;border-top:1px solid #e2e7e8;background:#fbfcfc}
  @container(max-width:600px){.board{padding:11px;gap:10px}.lane{flex-basis:250px}.card-main{padding:9px}.caption{padding:9px 12px}}
  .compact{border:0;border-radius:0}.compact .toolbar{display:none}.compact .board{padding:8px 8px 4px;gap:9px}.compact .lane{flex-basis:236px;border-top-width:2px}.compact .lane-header{padding:8px 1px 6px}.compact .lane-header h3{font-size:12px}.compact .card-main{padding:8px 9px}.compact .card-label{font-size:12px}.compact .card-summary{-webkit-line-clamp:2;font-size:10px;margin-top:2px}.compact .card-details{padding:7px 9px}.compact .lane-empty{padding:12px 6px}.compact .caption{padding:3px 8px;font-size:10px}.compact .notices{padding:6px 9px 0;font-size:10px}
  @media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}
</style>
