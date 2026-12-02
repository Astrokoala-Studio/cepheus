<script>
  import { seriesScale, seriesPaint } from '../../web/themes/series.js';
  let { view, zh, nodes, go } = $props();
  let internal=$state(false), selected=$state(null);
  let available=$state(680);
  const width=$derived(Math.max(240,available));
  const margin=$derived(Math.min(155,width*.25));
  const field=$derived(view.props.options?.groupField);
  const group=id=>nodes.get(id)?.group || (zh?'未分组':'Ungrouped');
  const model=$derived.by(()=>{
    const pairs=new Map(),sources=new Map(),targets=new Map();
    let within=0;
    for (const edge of view.model.edges) {
      const from=group(edge.source),to=group(edge.target);
      if(from===to){within++;if(!internal) continue;}
      const key=JSON.stringify([from,to]);
      if(!pairs.has(key)) pairs.set(key,{key,from,to,edges:[]});
      pairs.get(key).edges.push(edge);
      sources.set(from,(sources.get(from)??0)+1); targets.set(to,(targets.get(to)??0)+1);
    }
    const palette=seriesScale([...nodes.keys()].map(group));
    const total=[...sources.values()].reduce((sum,n)=>sum+n,0);
    const unit=Math.min(28,Math.max(7,200/Math.max(1,total)));
    const ordered=counts=>[...counts].sort(([a],[b])=>a.localeCompare(b));
    function side(counts){
      let offset=12;
      const bands=new Map();
      for(const [key,n] of ordered(counts)) {
        const h=n*unit, row=Math.max(40,h);
        const top=offset+(row-h)/2;
        bands.set(key,{key,n,top,h,cursor:top,color:seriesPaint(palette.get(key))});
        offset+=row+15;
      }
      return {bands,height:offset};
    }
    const left=side(sources),right=side(targets),height=Math.max(left.height,right.height,180);
    for(const side of [left,right]) for(const node of side.bands.values()) {
      const shift=(height-side.height)/2; node.top+=shift;node.cursor+=shift;
    }
    const links=[...pairs.values()].sort((a,b)=>a.from.localeCompare(b.from)||a.to.localeCompare(b.to));
    for(const link of links){
      const a=left.bands.get(link.from), b=right.bands.get(link.to), size=link.edges.length*unit;
      const y=a.cursor,z=b.cursor, y2=y+size,z2=z+size;
      const mid=width/2, end=width-margin;
      link.d='M'+margin+' '+y+' C'+mid+' '+y+' '+mid+' '+z+' '+end+' '+z+' V'+z2+' C'+mid+' '+z2+' '+mid+' '+y2+' '+margin+' '+y2+' Z';
      link.color=a.color;a.cursor+=size;b.cursor+=size;
    }
    return {left:[...left.bands.values()],right:[...right.bands.values()],links,height,total,within};
  });
  const active=$derived(model.links.find(link=>link.key===selected) ?? [...model.links].sort((a,b)=>b.edges.length-a.edges.length)[0]);
  function pick(link){selected=link.key;}
</script>

<div class="handoff">
  <div class="panel-bar"><h3>{field} · {zh?'交接关系':'Handoffs'}</h3>
    {#if model.within}<label><input type="checkbox" bind:checked={internal}/> {zh?'包含组内流转':'Include internal links'} ({model.within})</label>{/if}
  </div>
  {#if model.links.length}
    <div class="map-grid"><div class="stream">
      <div class="endpoints"><span>{zh?'发起方':'From'}</span><span>{zh?'接收方':'To'}</span></div>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users can scroll this region.) -->
      <div class="stream-scroll" bind:clientWidth={available} role="region" aria-label={zh?'流向图':'Handoff diagram'} tabindex="0">
        <svg viewBox={'0 0 '+width+' '+model.height} role="group" aria-label={zh?'连带宽度表示连接数量':'Ribbon widths represent link counts'}>
          {#each model.links as link (link.key)}
            <path class="ribbon" class:chosen={link===active} d={link.d} fill={link.color} tabindex="0" role="button" aria-pressed={link===active}
              aria-label={link.from+' → '+link.to+' · '+link.edges.length} onclick={()=>pick(link)}
              onkeydown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pick(link);}}}><title>{link.from} → {link.to} · {link.edges.length}</title></path>
          {/each}
          {#each [[model.left,true],[model.right,false]] as [side,left]}
            {#each side as node}
              <rect x={left?margin-7:width-margin} y={node.top} width="7" height={node.h} rx="2" fill={node.color}/>
              <foreignObject x={left?1:width-margin+13} y={node.top+node.h/2-20} width={margin-15} height="40"><div class="endpoint" class:left>
                <strong title={node.key}>{node.key}</strong><span>{node.n}</span>
              </div></foreignObject>
            {/each}
          {/each}
        </svg>
      </div>
    </div>
    <aside><small>{zh?'选中交接':'Selected handoff'}</small>
      <select aria-label={zh?'选择交接':'Select handoff'} value={active.key} onchange={e=>selected=e.currentTarget.value}>
        {#each model.links as link}<option value={link.key}>{link.from} → {link.to}</option>{/each}
      </select>
      <h3>{active.from}<span>↓</span>{active.to}</h3>
      <div class="raw"><h4>{zh?'模型连接':'Model links'} · {active.edges.length}</h4>
        {#each active.edges as edge}<div class="edge-row"><small>{edge.label || (zh?'连接':'Link')}</small>
          <div><button onclick={()=>go(edge.source)}>{nodes.get(edge.source).label}</button><span>→</span><button onclick={()=>go(edge.target)}>{nodes.get(edge.target).label}</button></div>
        </div>{/each}
      </div>
    </aside></div>
    <div class="key-note">{zh?'带宽按模型连接数计算':'Ribbon width encodes model link count'} · {model.total} {zh?'条连接':'links'}</div>
  {:else}<p class="empty">{zh?'当前范围内没有符合条件的交接':'No handoffs in this scope'}</p>{/if}
</div>

<style>
  .handoff{display:flex;flex:1 0 auto;flex-direction:column;min-height:100%;background:var(--cp-surface)}.panel-bar{background:var(--cp-bg);color:var(--cp-fg);border-color:var(--cp-line)}.panel-bar label{font-size:12px;cursor:pointer}.panel-bar input{accent-color:var(--cp-accent)}
  .map-grid{flex:1;display:grid;grid-template-columns:minmax(0,1fr) clamp(210px,23cqw,320px)}.stream{display:flex;flex-direction:column;padding:15px 12px;min-width:0}.endpoints{display:flex;justify-content:space-between;padding:0 14px 8px;color:var(--cp-muted);font-size:12px;font-weight:600}
  .stream-scroll{display:grid;align-items:center;flex:1;overflow:auto}.stream svg{display:block;width:100%;min-width:0}
  .ribbon{opacity:.40;cursor:pointer;stroke:var(--cp-surface);stroke-width:.7;transition:opacity .15s}.ribbon:hover,.ribbon:focus-visible,.ribbon.chosen{opacity:.90}.ribbon:focus-visible{outline:none;stroke:var(--cp-accent);stroke-width:2}
  .endpoint{display:flex;justify-content:center;align-items:flex-start;flex-direction:column;gap:1px;height:100%;font-size:13px;line-height:1.2}.endpoint.left{align-items:flex-end}.endpoint strong{max-width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.endpoint span{color:var(--cp-muted);font:11px var(--mono)}
  aside{background:var(--cp-panel);padding:clamp(14px,2cqw,26px);color:var(--cp-fg);min-width:0}aside>small,.edge-row small{display:block;color:var(--cp-muted);font-size:11px}aside>select{margin-top:8px;width:100%;background:var(--cp-surface);color:var(--cp-fg);border-color:var(--cp-line-strong)}
  aside h3{font:600 clamp(18px,2.3cqw,31px)/1.15 var(--serif);margin:18px 0;overflow-wrap:anywhere}aside h3 span{display:block;font:17px/1.4 var(--mono);color:var(--cp-accent)}.raw{border-top:1px solid var(--cp-line-strong);padding-top:12px;max-height:35vh;overflow:auto}.raw h4{font-size:13px}
  .edge-row{padding:8px 0}.edge-row div{display:flex;align-items:center;gap:5px;flex-wrap:wrap}.edge-row button{background:transparent;border:0;border-bottom:1px dotted var(--cp-line);padding:1px 0;color:var(--cp-fg);text-align:left;font-size:13px}.edge-row span{color:var(--cp-muted)}.key-note{padding:8px 16px;border-top:1px solid var(--cp-line);font:11px var(--mono);color:var(--cp-muted)}
  @container(max-width:720px){.map-grid{grid-template-columns:1fr}.stream{padding:12px 5px}aside h3{margin:8px 0}aside h3 span{display:inline;padding:0 10px}.raw{max-height:150px}}
</style>
