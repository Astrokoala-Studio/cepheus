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
  const ticks = $derived.by(() => {
    if (!dated.length) return [];
    const days = duration / day;
    const count = Math.min(5, days);
    return Array.from({length:count}, (_,i) => first + Math.round(i * (days-1) / Math.max(1,count-1)) * day);
  });
  const selected = $derived(tasks.find(task => task.item.id === view.selection?.id)?.item);
  const stamp = value => new Date(value).toISOString().slice(0,10);
  const select = id => view.select(view.selection?.id === id ? null : id);
</script>

<section class="sheet">
  <header><h2>{zh ? '排期' : 'Schedule'}</h2><small>{dated.length} / {tasks.length} {zh ? '项已排期' : 'scheduled'}</small></header>
  {#if dated.length}<div class="scale"><div class="axis">
    {#each ticks as tick}<span style:left={(tick-first)/duration*100+'%'}>{stamp(tick).slice(5)}</span>{/each}
  </div></div>{/if}
  {#each tasks as task (task.item.id)}
    <button class="task" aria-pressed={selected?.id === task.item.id} onclick={() => select(task.item.id)}>
      <span class="name"><strong>{task.item.label}</strong><small>{task.item.group}</small></span>
      <span class="track">
        {#each ticks as tick}<i class="guide" style:left={(tick-first)/duration*100+'%'}></i>{/each}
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
  .axis{grid-column:2;position:relative;height:17px}.axis span{position:absolute;white-space:nowrap;font:10px/1.4 var(--mono)}.axis span:last-child:not(:first-child){transform:translateX(-75%)}
  .task{width:100%;padding:14px 0;border-top:1px solid var(--rule)!important}.task:hover,.task[aria-pressed=true]{background:#ecece5}
  .name{display:grid;gap:2px;overflow-wrap:anywhere}.name strong{font-size:14px}
  .track{height:32px;position:relative;display:flex;align-items:center;background:#f1f2ee;border-radius:3px}
  .guide{position:absolute;inset-block:0;width:1px;background:#d9ddd8}.track small{position:relative;background:var(--paper);padding:0 4px}.bar{height:14px;min-width:2px;position:absolute;border-radius:3px;background:#7087a2;border-left:2px solid #486282}.task[aria-pressed=true] .bar{background:var(--signal)}
  time{text-align:right;font-size:11px;overflow-wrap:anywhere}
  @container(max-width:550px){.axis span:nth-child(even):not(:last-child){visibility:hidden}.scale,.task{grid-template-columns:minmax(75px,1fr) 2fr;gap:6px 10px}.task time{grid-column:2;text-align:left}.name{grid-row:span 2}.task{padding:8px 0}.track{height:22px}}
</style>
