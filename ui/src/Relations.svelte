<script>
  import TemplateHeading from './TemplateHeading.svelte';
  import ItemFacts from './ItemFacts.svelte';
  import Handoffs from './Handoffs.svelte';
  import RelationMatrix from './RelationMatrix.svelte';
  let { state: view } = $props();
  let mode = $state(null), history = $state([]);
  const options = $derived(view.props.options ?? {});
  const zh = $derived((options.locale ?? document.documentElement.lang).startsWith('zh'));
  const activeMode = $derived(mode ?? options.graphMode ?? 'trace');
  const matrix = $derived(activeMode === 'matrix');
  const handoffs = $derived(activeMode === 'handoffs' && Boolean(options.groupField));
  const nodes = $derived(new Map(view.model.items.map(item => [item.id,item])));
  const focus = $derived(nodes.get(view.selection?.id) ?? nodes.get(options.focusId) ?? view.model.items[0]);
  const incoming = $derived(view.model.edges.filter(edge => edge.target === focus?.id));
  const outgoing = $derived(view.model.edges.filter(edge => edge.source === focus?.id));
  const height = $derived(Math.max(190, Math.max(incoming.length,outgoing.length)*65+20));
  const reach = $derived.by(() => {
    if (!focus) return [];
    const next = new Map();
    for (const edge of view.model.edges) {
      if (!next.has(edge.source)) next.set(edge.source,[]);
      next.get(edge.source).push(edge.target);
    }
    const visited = new Set([focus.id]), queue=[{id:focus.id,distance:0}];
    for(let i=0;i<queue.length;i++) for(const id of next.get(queue[i].id) ?? []) {
      if (!visited.has(id)) {visited.add(id); queue.push({id,distance:queue[i].distance+1});}
    }
    return queue.slice(1);
  });
  const centerY = (index,count) => height/2 + (index-(count-1)/2)*65;
  function go(id) {
    if (id !== focus?.id && nodes.has(id)) {
      if (focus) history=[...history,focus.id].slice(-32);
      view.select(id);
    }
    mode='trace';
  }
  function back() {
    const last = history.findLastIndex(id=>nodes.has(id));
    if(last>=0) {view.select(history[last]); history=history.slice(0,last);}
  }
</script>

<section class="work relations">
  <TemplateHeading {view} fallback={zh?'关系追踪':'Relation explorer'}>
    <div class="segmented">
      <button aria-pressed={!matrix && !handoffs} onclick={()=>mode='trace'}>{zh?'上下游':'Trace'}</button>
      {#if options.groupField}<button aria-pressed={handoffs} onclick={()=>mode='handoffs'}>{zh?'分组交接':'Handoffs'}</button>{/if}
      <button aria-pressed={matrix} onclick={()=>mode='matrix'}>{zh?'关系矩阵':'Matrix'}</button>
    </div>
  </TemplateHeading>
  {#if !focus}<p class="empty">{zh?'没有匹配的对象':'No objects in this query'}</p>
  {:else if handoffs}<Handoffs {view} {zh} {nodes} {go}/>
  {:else if matrix}<RelationMatrix {view} {zh} {nodes} {focus} {go}/>
  {:else}
    <div class="instrument">
      <div class="scope"><span>{zh?'追踪对象':'Trace object'}</span><select aria-label={zh?'选择对象':'Select object'} value={focus.id} onchange={e=>go(e.currentTarget.value)}>
        {#each view.model.items as item}<option value={item.id}>{item.label}</option>{/each}</select>
        {#if history.some(id=>nodes.has(id))}<button onclick={back}>← {zh?'返回上个对象':'Previous object'}</button>{/if}
      </div>
      <div class="headings"><span>{zh?'上游':'Incoming'} <b>{incoming.length}</b></span><span>{zh?'当前对象':'Focus'}</span><span>{zh?'下游':'Outgoing'} <b>{outgoing.length}</b></span></div>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users can scroll this region.) -->
      <div class="diagram" role="region" aria-label={zh?'直接连接':'Direct connections'} tabindex="0">
        <svg viewBox={'0 0 850 '+height} style:max-height={height*1.35+'px'} role="group" aria-label={focus.label}>
          <defs><marker id="trace-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 8 4 0 8z" fill="var(--cp-accent)"/></marker></defs>
          {#each [[incoming,true],[outgoing,false]] as [edges,left]}
            {#each edges as edge,i}
              {@const item=nodes.get(left ? edge.source : edge.target)}
              {@const y=centerY(i,edges.length)}
              <path class="wire" d={left ? 'M205 '+y+'C265 '+y+' 271 '+height/2+' 327 '+height/2 : 'M523 '+height/2+'C586 '+height/2+' 581 '+y+' 645 '+y} marker-end="url(#trace-arrow)"/>
              <foreignObject x={left ? 27 : 647} y={y-24} width="176" height="48"><button class="neighbor" onclick={()=>go(item.id)} title={item.label}>
                <small>{edge.label || (zh?'连接':'Link')}</small><strong>{item.label}</strong>
              </button></foreignObject>
            {:else}
              <text x={left?116:735} y={height/2} text-anchor="middle" fill="var(--cp-muted)" font-size="13">{left?(zh?'无流入连接':'No incoming links'):(zh?'无流出连接':'No outgoing links')}</text>
            {/each}
          {/each}
          <foreignObject x="328" y={height/2-39} width="194" height="78"><div class="hub"><small>{focus.group || focus.type}</small><strong>{focus.label}</strong></div></foreignObject>
        </svg>
      </div>
      <div class="mobile-trace">
        {#each [[incoming,'source',zh?'上游':'Incoming'],[outgoing,'target',zh?'下游':'Outgoing']] as [links,key,title]}
          {#if key==='target'}<div class="mobile-focus"><small>{focus.group || focus.type}</small><strong>{focus.label}</strong></div>{/if}
          <div class="mobile-branch"><h4>{title} · {links.length}</h4>
            {#each links as edge}<button onclick={()=>go(edge[key])}><small>{edge.label}</small>{nodes.get(edge[key]).label} ↗</button>{/each}
          </div>
        {/each}
      </div>
    </div>
    <div class="trace-notes"><div class="record"><ItemFacts item={focus} {zh}/></div>
      <div class="impact"><h3>{zh?'下游影响范围':'Downstream reach'} <span>{reach.length}</span></h3>
        {#each reach as step}<button onclick={()=>go(step.id)}>{nodes.get(step.id).label}<small>{step.distance} {zh?'跳':'hop(s)'}</small></button>
        {:else}<p class="meta">{zh?'没有可达的下游对象':'No downstream objects'}</p>{/each}
      </div>
    </div>
  {/if}
  {#if view.model.omitted}<p class="footnote">{view.model.omitted} {zh?'条关系端点未载入':'links with unloaded endpoints'}</p>{/if}
  {#if options.caption}<p class="footnote">{options.caption}</p>{/if}
</section>

<style>
  .instrument{background:var(--cp-panel);color:var(--cp-fg);border:1px solid var(--cp-line-strong);border-radius:9px;overflow:hidden}
  .scope{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:12px 18px;background:var(--cp-surface);border-bottom:1px solid var(--cp-line-strong);font-size:12px}.scope select,.scope button{border:1px solid var(--cp-line-strong);border-radius:4px;background:var(--cp-bg);color:var(--cp-fg);padding:4px 9px}.scope button{margin-left:auto}
  .headings{display:grid;grid-template-columns:1fr 1fr 1fr;text-align:center;padding:12px 0 0;color:var(--cp-muted);font:12px/1.5 var(--mono)}.headings b{color:var(--cp-accent-ink);font-size:11px}
  .diagram{overflow:auto;max-height:50vh;background-image:radial-gradient(var(--cp-line) 1px,transparent 1px);background-size:16px 16px}.diagram svg{width:100%;min-width:570px;display:block;margin:auto}
  .wire{fill:none;stroke:var(--cp-accent);stroke-width:1.65}.neighbor,.hub{display:flex;flex-direction:column;justify-content:center;align-items:flex-start;width:100%;height:100%;min-width:0;line-height:1.3;text-align:left;overflow:hidden}
  .neighbor{padding:4px 12px;border:1px solid var(--cp-line-strong);border-radius:5px;background:var(--cp-surface);color:var(--cp-fg)}.neighbor:hover{background:var(--cp-hover);border-color:var(--cp-accent)}.neighbor small{color:var(--cp-muted);font-size:10px}.neighbor strong,.hub strong{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.neighbor strong{font-size:15px}
  .hub{align-items:center;border-radius:7px;padding:9px;background:var(--cp-selected);color:var(--cp-fg);border:2px solid var(--cp-accent)}.hub strong{font-size:22px;max-width:100%}.hub small{color:var(--cp-muted);font-size:11px}
  .trace-notes{display:grid;grid-template-columns:1fr 1.5fr;margin-top:18px;border:1px solid var(--cp-line);border-radius:8px;background:var(--cp-surface)}.record,.impact{padding:18px 22px;min-width:0}.record{border-right:1px solid var(--cp-line)}
  .impact h3{font-size:14px;margin-bottom:9px}.impact h3 span{font:12px var(--mono);color:var(--cp-muted)}.impact button{display:inline-flex;align-items:center;gap:8px;margin:0 5px 5px 0;border:1px solid var(--cp-line);background:var(--cp-surface);border-radius:4px;padding:4px 8px;font-size:12px}.impact small{color:var(--cp-muted);font:10px var(--mono)}
  .mobile-trace{display:none}
  @container(max-width:650px){.diagram{display:none}.mobile-trace{display:grid;gap:8px;padding:12px}.mobile-branch{border-left:2px solid var(--cp-line);padding-left:12px}.mobile-branch h4{font:11px var(--mono);color:var(--cp-muted)}.mobile-branch button{display:inline-flex;gap:6px;align-items:center;border:1px solid var(--cp-line-strong);border-radius:4px;background:var(--cp-surface);color:var(--cp-fg);padding:5px 8px;margin:4px 4px 0 0;font-size:13px}.mobile-branch small{font-size:10px;color:var(--cp-fg)}.mobile-focus{display:flex;gap:8px;align-items:baseline;padding:9px 12px;width:fit-content;border-radius:4px;background:var(--cp-selected);color:var(--cp-fg)}.mobile-focus small{font-size:11px}.trace-notes{grid-template-columns:1fr}.record{border:0;border-bottom:1px solid var(--cp-line)}.record,.impact{padding:14px}.headings{display:none}.diagram{max-height:45vh}}
</style>
