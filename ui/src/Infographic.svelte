<script>
  import { valueText } from './data.js';
  import ItemFacts from './ItemFacts.svelte';
  let { state: view } = $props();
  let filter = $state(null);
  const options = $derived(view.props.options ?? {});
  const zh = $derived((options.locale ?? document.documentElement.lang).startsWith('zh'));
  const field = $derived(options.groupField ?? '$type');
  const groups = $derived.by(() => {
    const result = new Map();
    for (const item of view.model.items) {
      const label = valueText(item.record[field], zh ? '未填写' : 'Unspecified');
      if (!result.has(label)) result.set(label, []);
      result.get(label).push(item);
    }
    return [...result].sort((a,b) => b[1].length - a[1].length);
  });
  const total = $derived(view.model.items.length);
  const selectedGroup = $derived(groups.find(([key]) => key === filter));
  const list = $derived(selectedGroup?.[1] ?? view.model.items);
  const selected = $derived(list.find(item => item.id === view.selection?.id));
</script>

<section class="sheet">
  <header><h2>{zh ? '分布概览' : 'Distribution'}</h2><small>{field === '$type' ? (zh ? '类型' : 'Type') : field}</small></header>
  <div class="overview"><div class="metric"><strong>{total}</strong><span>{zh ? '当前查询条目' : 'records in this query'}</span><small>{groups.length} {zh ? '个分组' : 'groups'}</small></div>
    <div class="distribution">
      {#each groups as [name, items]}
        <button class="bucket" aria-pressed={selectedGroup?.[0] === name} onclick={() => filter = selectedGroup?.[0] === name ? null : name}>
          <span>{name}</span><b>{items.length}</b>
          <i><em style:width={items.length / total * 100+'%'}></em></i><small>{Math.round(items.length / total * 1000) / 10}%</small>
        </button>
      {/each}
    </div>
  </div>
  <div class="ledger"><h3>{selectedGroup?.[0] ?? (zh ? '全部条目' : 'All records')}</h3>
    {#each list as item}<button class="entry" aria-pressed={item.id === selected?.id} onclick={() => view.select(item.id === selected?.id ? null : item.id)}>{item.label}</button>{/each}
  </div>
  {#if selected}<ItemFacts item={selected} {zh} />{/if}
  {#if options.caption}<p class="footnote">{options.caption}</p>{/if}
</section>

<style>
  .overview{display:grid;grid-template-columns:1fr 2fr;gap:clamp(20px,4cqw,60px);margin:28px 0 36px}
  .metric{display:flex;flex-direction:column;align-items:flex-start;align-self:start;border-top:6px solid var(--signal);padding-top:6px;color:var(--muted)}
  .metric strong{font:600 clamp(70px,11cqw,150px)/1 Inter,system-ui,sans-serif;letter-spacing:-.085em;color:var(--ink)}.metric small{margin-top:16px}
  .distribution{display:grid;align-content:start}.bucket{display:grid;grid-template-columns:1fr auto;align-items:center;gap:4px 18px;padding:8px 0;border-top:1px solid var(--rule)!important}
  .bucket span{font-weight:600;overflow-wrap:anywhere}.bucket b,.bucket small{text-align:right;font-family:var(--mono)}.bucket i{height:9px;background:#dfe2dc}.bucket em{display:block;height:100%;background:#425960}.bucket:first-child em,.bucket[aria-pressed=true] em{background:var(--signal)}.bucket[aria-pressed=true] span{text-decoration:underline}
  .ledger{border-top:2px solid var(--ink);padding-top:16px}.ledger h3{margin-bottom:10px}.entry{margin:3px 6px 3px 0;border:1px solid var(--rule)!important;padding:6px 10px;border-radius:4px}.entry[aria-pressed=true]{background:var(--ink);color:white}.entry:hover{border-color:var(--ink)!important}
  @container(max-width:530px){.overview{grid-template-columns:1fr}.metric{display:grid;grid-template-columns:auto 1fr;gap:0 15px;align-items:center}.metric strong{grid-row:span 2}.metric small{margin:0}}
</style>
