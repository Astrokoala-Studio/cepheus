<script>
  let { view, zh, nodes, focus, go } = $props();
  let rowPage = $state(0), colPage = $state(0), picked = $state(null);
  const pageSize = 12;
  const items = $derived(view.model.items);
  const pages = $derived(Math.max(1,Math.ceil(items.length/pageSize)));
  const row = $derived(Math.min(pages-1,rowPage)), col = $derived(Math.min(pages-1,colPage));
  const sources = $derived(items.slice(row*pageSize,(row+1)*pageSize));
  const targets = $derived(items.slice(col*pageSize,(col+1)*pageSize));
  const edges = $derived(new Map(view.model.edges.map(edge=>[edge.id,edge])));
  const edge = $derived(edges.get(picked));
</script>

<div class="matrix-panel">
  <div class="panel-bar"><h3>{zh?'行是起点，列是终点':'Rows are sources, columns are targets'}</h3><span class="meta">{view.model.edges.length} {zh?'条有向关系':'directed links'}</span></div>
  {#if pages>1}
    <div class="paging">
      {#each [[zh?'起点':'Sources',row,true],[zh?'终点':'Targets',col,false]] as [label,page,isRow]}
        <label>{label} <select value={page} onchange={e=>{if(isRow) rowPage=Number(e.currentTarget.value); else colPage=Number(e.currentTarget.value);}}>
          {#each Array(pages) as _,i}<option value={i}>{i*pageSize+1}–{Math.min((i+1)*pageSize,items.length)}</option>{/each}
        </select></label>
      {/each}
    </div>
  {/if}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users can scroll this region.) -->
  <div class="matrix-scroll" role="region" aria-label={zh?'关系矩阵':'Relationship matrix'} tabindex="0">
    <table><thead><tr><th scope="col">{zh?'起点 ↓ / 终点 →':'From ↓ / To →'}</th>{#each targets as item}<th scope="col">{item.label}</th>{/each}</tr></thead>
      <tbody>{#each sources as item}<tr>
        <th scope="row"><button onclick={()=>go(item.id)} class:focused={item.id===focus?.id}>{item.label} ↗</button></th>
        {#each targets as target}
          {@const hit=edges.get(JSON.stringify([item.id,target.id]))}
          <td class:diagonal={item.id===target.id}>{#if hit}<button class="cell" aria-label={item.label+' → '+target.label+' · '+hit.label}
            aria-pressed={picked===hit.id} title={hit.label || (zh?'有连接':'Connected')} onclick={()=>picked=hit.id}>●</button>{:else}<span aria-label={zh?'无连接':'No link'}>·</span>{/if}</td>
        {/each}
      </tr>{/each}</tbody>
    </table>
  </div>
  {#if edge}<div class="matrix-detail" aria-live="polite">
    <strong>{nodes.get(edge.source).label} → {nodes.get(edge.target).label}</strong><span>{edge.label}</span>{#if edge.summary}<p>{edge.summary}</p>{/if}
    <button class="quiet" onclick={()=>go(edge.target)}>{zh?'追踪终点':'Trace target'} ↗</button>
  </div>{/if}
</div>

<style>
  .matrix-panel{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;background:var(--cp-surface)}
  .matrix-scroll{flex:1 1 auto;min-height:0;overflow:auto}table{border-collapse:separate;border-spacing:0;min-width:100%;font-size:12px}
  th,td{border-right:1px solid var(--cp-line);border-bottom:1px solid var(--cp-line);padding:6px 8px;text-align:center}
  thead th{position:sticky;top:0;z-index:2;background:var(--cp-hover);min-width:73px;max-width:140px;overflow-wrap:anywhere;color:var(--cp-muted)}
  tr th:first-child{position:sticky;left:0;text-align:left;z-index:1;background:var(--cp-surface);min-width:120px}thead tr th:first-child{z-index:3}
  tbody th button{border:0;padding:4px 0;background:transparent;color:var(--cp-muted);text-align:left;overflow-wrap:anywhere}.focused{font-weight:750;color:var(--cp-accent-ink)}
  td{font:13px var(--mono);color:var(--cp-muted);height:36px}.diagonal{background:repeating-linear-gradient(135deg,var(--cp-panel) 0 4px,var(--cp-line-soft) 4px 5px)}
  .cell{width:100%;min-width:24px;background:var(--cp-selected);border:1px solid var(--cp-line-strong);border-radius:4px;color:var(--cp-accent-ink);font-size:12px}.cell[aria-pressed=true]{background:var(--cp-accent);color:var(--cp-on-accent)}
  .matrix-detail,.paging{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 16px;font-size:13px;background:var(--cp-surface)}.matrix-detail .quiet{margin-left:auto}.paging{background:var(--cp-surface)}
</style>
