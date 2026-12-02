<script>
  import { seriesScale, seriesPaint } from '../../web/themes/series.js';
  import { valueText } from './data.js';
  import TemplateHeading from './TemplateHeading.svelte';
  import ItemFacts from './ItemFacts.svelte';
  let { state: view } = $props();
  let filter=$state(null), category=$state(null);
  const options=$derived(view.props.options ?? {});
  const zh=$derived((options.locale ?? document.documentElement.lang).startsWith('zh'));
  const unknown=$derived(zh?'未填写':'Unspecified');
  const field=$derived(options.groupField ?? '$type'), split=$derived(options.breakdownField);
  const dimension=$derived(field==='$type' ? (zh?'类型':'Type') : field);
  const items=$derived(view.model.items), total=$derived(items.length);
  const groupOf=(item,key)=>valueText(item.record[key],unknown);
  const groups=$derived.by(()=>{
    const buckets=new Map();
    for(const item of items){
      const key=groupOf(item,field);
      if(!buckets.has(key)) buckets.set(key,{key,items:[],sub:new Map()});
      const bucket=buckets.get(key); bucket.items.push(item);
      if(split){const sub=groupOf(item,split);bucket.sub.set(sub,(bucket.sub.get(sub)??0)+1);}
    }
    let offset=0;
    const palette = seriesScale(buckets.keys());
    return [...buckets.values()].sort((a,b)=>b.items.length-a.items.length || a.key.localeCompare(b.key)).map(bucket=>{
      const start=offset;offset+=bucket.items.length;
      return {...bucket,color:seriesPaint(palette.get(bucket.key)),start,share:bucket.items.length/total*100};
    });
  });
  const selectedGroup=$derived(groups.find(g=>g.key===filter));
  const subKeys=$derived(split ? [...new Set(items.map(item=>groupOf(item,split)))] : []);
  const sub=$derived(subKeys.includes(category) ? category : null);
  const list=$derived((selectedGroup?.items ?? items).filter(item=>sub===null || groupOf(item,split)===sub));
  const selected=$derived(list.find(item=>item.id===view.selection?.id));
  const share=n=>new Intl.NumberFormat(zh?'zh-CN':'en',{maximumFractionDigits:1}).format(n)+'%';
  function pick(key,segment=null) {
    if(filter===key && category===segment){filter=null;category=null;}
    else{filter=key;category=segment;}
  }
</script>
<section class="work report">
  <TemplateHeading {view} fallback={zh?'分布报告':'Distribution report'} />
  {#if total}
    <div class="exhibit">
      <figure class="plot">
        <figcaption>{dimension} · {zh?'占比':'Share'}</figcaption>
        <svg viewBox="0 0 244 244" role="img" aria-label={(selectedGroup?.key ?? dimension)+' · '+list.length+' / '+total}>
          <circle cx="122" cy="122" r="109" fill="none" stroke="var(--cp-line-strong)" stroke-dasharray="1 5"/>
          {#each groups as g}
            <circle class="arc" class:faded={selectedGroup && selectedGroup!==g} cx="122" cy="122" r="88" pathLength="100" fill="none" stroke={g.color} stroke-width="29"
              stroke-dasharray={g.share+' '+(100-g.share)} stroke-dashoffset={-g.start/total*100} transform="rotate(-90 122 122)"><title>{g.key} · {g.items.length} · {share(g.share)}</title></circle>
          {/each}
          <text x="122" y="129" text-anchor="middle" class="figure-number">{selectedGroup?.items.length ?? total}</text>
          <text x="122" y="152" text-anchor="middle" class="figure-label">{zh?'条记录':'records'}</text>
        </svg>
        <div class="plot-caption">{selectedGroup?.key ?? (zh?'全部分组':'All groups')} <strong>{share(selectedGroup?.share ?? 100)}</strong></div>
      </figure>
      <div class="ranking"><div class="rank-head"><h3>{zh?'分组构成':'Composition'}</h3><span>{groups.length} {zh?'组':'groups'}</span></div>
        <div class="rank-label"><span>{dimension}</span><span>{zh?'条目':'Count'}</span><span>{zh?'占比':'Share'}</span></div>
        <div class="rank-rows">
          {#each groups as g}
            <button class="bucket" aria-pressed={selectedGroup===g && sub===null} onclick={()=>pick(g.key)}>
              <span class="rank-name"><i style:background={g.color}></i>{g.key}</span><b>{g.items.length}</b><span class="percent">{share(g.share)}</span>
              <span class="bar-track"><i style:width={g.share+'%'} style:background={g.color}></i></span>
            </button>
          {/each}
        </div>
      </div>
    </div>
    <div class="evidence" class:single={!split}>
      {#if split}<div class="cross">
        <h3>{dimension} × {split}</h3>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users can scroll this region.) -->
        <div class="cross-scroll" role="region" aria-label={dimension+' × '+split} tabindex="0"><table><thead><tr><th scope="col">{dimension}</th>{#each subKeys as key}<th scope="col">{key}</th>{/each}</tr></thead>
          <tbody>{#each groups as g}<tr><th scope="row">{g.key}</th>{#each subKeys as key}
            {@const count=g.sub.get(key)??0}
            <td>{#if count}<button class="crosscell" class:active={g===selectedGroup && sub===key} aria-label={g.key+' · '+key+' · '+count}
              style:--strength={(8+count/g.items.length*22)+'%'} onclick={()=>pick(g.key,key)}>{count}</button>{:else}<span>—</span>{/if}</td>
          {/each}</tr>{/each}</tbody>
        </table></div>
      </div>{/if}
      <div class="ledger"><div class="ledger-title"><h3>{selectedGroup?.key ?? (zh?'条目明细':'Records')}{sub?' · '+sub:''} <small>{list.length}</small></h3>
        {#if selectedGroup || sub}<button class="quiet" onclick={()=>{filter=null;category=null;}}>{zh?'清除筛选':'Clear filters'}</button>{/if}</div>
        <div class="entries">{#each list as item}<button class="entry" aria-pressed={selected?.id===item.id} onclick={()=>view.select(selected?.id===item.id?null:item.id)}>
          <strong>{item.label}</strong><small>{split ? groupOf(item,split) : groupOf(item,field)}</small></button>{/each}</div>
        {#if selected}<ItemFacts item={selected} {zh}/>{/if}
      </div>
    </div>
  {:else}<p class="empty">{zh?'当前查询没有记录':'No records in this query'}</p>{/if}
  {#if view.model.partial}<p class="footnote">{zh?'比例按已载入的记录计算':'Shares are based on loaded records'}</p>{/if}
  {#if options.caption}<p class="footnote">{options.caption}</p>{/if}
</section>

<style>
  .report :global(.work-heading h2){font-family:var(--serif);font-weight:650}
  .exhibit{display:grid;grid-template-columns:minmax(200px,.88fr) minmax(300px,1.5fr);border-block:1px solid var(--cp-line);background:var(--cp-surface)}
  .plot{background:var(--cp-panel);color:var(--cp-fg);padding:15px clamp(15px,2.5cqw,36px);display:grid;grid-template-rows:auto 1fr auto;align-items:center;gap:2px}
  figcaption,.plot-caption,.rank-head{display:flex;align-items:center;justify-content:space-between;font-size:12px}.plot-caption{border-top:1px solid var(--cp-line-strong);padding-top:9px;color:var(--cp-muted)}.plot-caption strong{font:14px var(--mono);color:var(--cp-accent-ink)}
  .plot svg{display:block;max-width:100%;width:clamp(170px,20cqw,270px);height:auto;margin:auto}.arc{transition:opacity .18s}.faded{opacity:.18}
  .figure-number{font:500 63px Georgia,serif;fill:var(--cp-fg)}.figure-label{font:12px system-ui,sans-serif;fill:var(--cp-muted)}
  .ranking{align-self:center;padding:18px clamp(18px,3cqw,50px);min-width:0}.rank-head{margin-bottom:12px}.rank-head h3,.evidence h3{font-size:17px;font-weight:650}.rank-head span,.rank-label,.percent,.bucket b{font:12px var(--mono)}
  .rank-label,.bucket{display:grid;grid-template-columns:1fr 48px 64px;align-items:center;text-align:right;gap:4px 8px}.rank-label{font-size:10px;color:var(--cp-muted);padding:0 0 4px;border-bottom:1px solid var(--cp-line)}.rank-label span:first-child{text-align:left}
  .rank-rows{max-height:330px;overflow:auto}.bucket{position:relative;width:100%;border:0;border-bottom:1px solid var(--cp-line);background:transparent;padding:6px 0;line-height:1.35}.bucket:hover,.bucket[aria-pressed=true]{background:var(--cp-selected)}
  .rank-name{display:flex;gap:7px;align-items:center;text-align:left;overflow-wrap:anywhere;font-size:13px;font-weight:600}.rank-name i{width:9px;height:9px;flex:none;border-radius:50%;border:1px solid color-mix(in srgb,var(--cp-line-strong) 13%,transparent)}
  .bar-track{grid-column:1/-1;height:4px;background:var(--cp-bg)}.bar-track i{height:100%;display:block}.bucket b{text-align:right;font-weight:650}.percent{color:var(--cp-muted);text-align:right}
  .evidence{display:grid;grid-template-columns:1.1fr 1fr;gap:clamp(18px,4cqw,66px);padding:22px 0}.evidence.single{grid-template-columns:1fr}.cross,.ledger{min-width:0}.cross-scroll,.entries{overflow:auto;max-height:310px;margin-top:10px}
  table{border-spacing:0;border-collapse:collapse;width:100%;font-size:12px}th,td{padding:5px 6px;border-bottom:1px solid var(--cp-line);text-align:center}th:first-child{text-align:left}th{font-weight:550}thead th{color:var(--cp-muted);background:var(--cp-bg)}
  .crosscell{width:100%;min-width:28px;border:0;border-radius:3px;background:color-mix(in srgb,var(--cp-accent) var(--strength),var(--cp-surface));padding:3px;color:var(--cp-fg);font:600 12px var(--mono)}.crosscell.active{outline:2px solid var(--cp-accent)}td span{color:var(--cp-muted)}
  .ledger-title{display:flex;align-items:center;justify-content:space-between;gap:6px}.ledger-title small{font:12px var(--mono);color:var(--cp-muted)}.entry{width:100%;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:7px 3px;border:0;border-bottom:1px solid var(--cp-line);background:transparent;text-align:left}.entry[aria-pressed=true]{background:var(--cp-selected)}.entry strong{font-size:13px}.entry small{color:var(--cp-muted);font-size:11px}.ledger :global(.facts){padding:12px 0}
  @container(max-width:640px){.exhibit{grid-template-columns:1fr}.plot{grid-template-columns:1fr 1.3fr;grid-template-rows:auto 1fr;align-items:end}.plot svg{grid-column:2;grid-row:1/3;width:150px}.plot-caption{align-self:start;gap:6px;flex-wrap:wrap}.evidence{grid-template-columns:1fr}.ranking{padding:14px}.rank-head{margin-bottom:6px}.rank-rows{max-height:240px}}
</style>
