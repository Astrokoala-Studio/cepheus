<script>
  import ItemFacts from './ItemFacts.svelte';
  import Value from './Value.svelte';
  let { state: view } = $props();
  const options = $derived(view.props.options ?? {});
  const zh = $derived((options.locale ?? document.documentElement.lang).startsWith('zh'));
  const day = 86400000;
  // Calendar days are inclusive. Ambiguous dates stay visible in the list.
  function calendarDate(text) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
    const stamp = Date.parse(text + 'T00:00:00Z');
    return Number.isFinite(stamp) && new Date(stamp).toISOString().startsWith(text) ? stamp : null;
  }
  const tasks = $derived(view.model.items.map(item => {
    const start = calendarDate(item.date), end = item.end ? calendarDate(item.end) : start;
    return { item, start, end, scheduled: start !== null && end !== null && end >= start };
  }));
  const dated = $derived(tasks.filter(task => task.scheduled));
  const first = $derived(Math.min(...dated.map(task => task.start)));
  const last = $derived(Math.max(...dated.map(task => task.end)));
  const duration = $derived(last - first + day);
  const selected = $derived(tasks.find(task => task.item.id === view.selection?.id)?.item);
  const stamp = value => new Date(value).toISOString().slice(0,10);
  const select = id => view.select(view.selection?.id === id ? null : id);
</script>

<section class="sheet">
  <header><h2>{zh ? '排期' : 'Schedule'}</h2><small>{dated.length} / {tasks.length} {zh ? '项已排期' : 'scheduled'}</small></header>
  {#if dated.length}<div class="scale"><span>{stamp(first)}</span>{#if first !== last}<span>{stamp(last)}</span>{/if}</div>{/if}
  {#each tasks as task (task.item.id)}
    <button class="task" aria-pressed={selected?.id === task.item.id} onclick={() => select(task.item.id)}>
      <span class="name"><strong>{task.item.label}</strong><small>{task.item.group}</small></span>
      <span class="track">
        {#if task.scheduled}
          <span class="bar" style:left={(task.start-first)/duration*100+'%'} style:width={(task.end-task.start+day)/duration*100+'%'}></span>
        {:else}<small>{zh ? '日期待确认' : 'Unscheduled'}</small>{/if}
      </span>
      <time>{task.item.date || '—'}{task.item.end && task.item.end !== task.item.date ? ' → '+task.item.end : ''}</time>
    </button>
  {/each}
  {#if !tasks.length}<p class="empty">{zh ? '没有排期条目' : 'No schedule items'}</p>{/if}
  {#if selected}
    <ItemFacts item={selected} {zh} />
    {#each options.relations ?? options.referenceFields ?? [] as field}
      {#if selected.record[field] && !selected.record[field].$missing}<dl class="fields"><dt>{field}</dt><dd><Value value={selected.record[field]} /></dd></dl>{/if}
    {/each}
  {/if}
  {#if options.caption}<p class="footnote">{options.caption}</p>{/if}
</section>

<style>
  .scale,.task{display:grid;grid-template-columns:minmax(98px,1fr) minmax(90px,3fr) minmax(85px,1.25fr);align-items:center;gap:16px}
  .scale{padding:0 0 8px;color:var(--muted);font:11px var(--mono)}
  .scale span:first-child{grid-column:2;grid-row:1}.scale span:nth-child(2){grid-column:2;grid-row:1;justify-self:end}
  .task{width:100%;padding:14px 0;border-top:1px solid var(--rule)!important}.task:hover,.task[aria-pressed=true]{background:#ecece5}
  .name{display:grid;gap:2px;overflow-wrap:anywhere}.name strong{font-size:14px}
  .track{height:32px;position:relative;display:flex;align-items:center;background:repeating-linear-gradient(to right,#cfd3cf 0 1px,transparent 1px 25%)}
  .track small{background:var(--paper);padding:0 4px}.bar{height:14px;min-width:2px;position:absolute;border-radius:2px;background:#334c58}.task[aria-pressed=true] .bar{background:var(--signal)}
  time{text-align:right;font-size:11px;overflow-wrap:anywhere}
  @container(max-width:550px){.scale,.task{grid-template-columns:minmax(75px,1fr) 2fr;gap:6px 10px}.task time{grid-column:2;text-align:left}.name{grid-row:span 2}.task{padding:8px 0}.track{height:22px}}
</style>
