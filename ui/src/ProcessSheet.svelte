<script>
  import { onMount } from 'svelte';
  import { swimlanes } from './swimlanes.js';
  import ItemFacts from './ItemFacts.svelte';
  let { view, zh } = $props();
  const options = $derived(view.props.options ?? {});
  const items = $derived(view.model.items);
  const edges = $derived(view.model.edges);
  const chart = $derived(swimlanes(items, edges, zh ? '未分组' : 'Ungrouped'));
  const index = $derived(new Map(chart.nodes.map(node => [node.item.id,node])));
  const exception = $derived(new Set(options.exceptionRelations ?? []));
  const isException = edge => edge.labels.some(label => exception.has(label));
  const focus = $derived(index.get(view.selection?.id) ?? index.get(options.focusId) ?? chart.nodes.find(node => node.kind === 'fork') ?? chart.nodes[0]);
  const branches = $derived(edges.filter(edge => edge.source === focus?.item.id));
  const incoming = $derived(edges.filter(edge => edge.target === focus?.item.id));
  const kindNames = $derived(zh ? {fork:'分支',end:'终点',start:'起点',step:'步骤'} : {fork:'Branch',end:'End',start:'Start',step:'Step'});
  const focusedWire = edge => edge.source === focus?.item.id || edge.target === focus?.item.id;
  let scroll = $state();
  function locate(id) {
    const node = index.get(id);
    if (!scroll || !node) return;
    const ratio = scroll.querySelector('svg').getBoundingClientRect().width/chart.width;
    const x = (node.x + chart.card/2) * ratio, y = (node.y + chart.nodeHeight/2) * ratio;
    if (x < scroll.scrollLeft || x > scroll.scrollLeft+scroll.clientWidth) scroll.scrollLeft = x-scroll.clientWidth/2;
    if (y < scroll.scrollTop || y > scroll.scrollTop+scroll.clientHeight) scroll.scrollTop = y-scroll.clientHeight/2;
  }
  function follow(id) {view.select(id);locate(id);}
  onMount(()=>{if(focus) locate(focus.item.id);});
</script>

{#if focus}
  <div class="blueprint">
    <div class="panel-bar">
      <h3>{options.groupField || (zh ? '职责泳道' : 'Swimlanes')} <b>{chart.lanes.length}</b></h3>
      <div class="legend">
        <select aria-label={zh?'定位节点':'Locate node'} value={focus.item.id} onchange={e=>follow(e.currentTarget.value)}>
          {#each items as item}<option value={item.id}>{item.label}</option>{/each}
        </select>
        <span><i class="gate"></i>{kindNames.fork}</span><span><i class="stop"></i>{kindNames.end}</span>
        {#if edges.some(isException)}<span><i class="exception-line"></i>{zh ? '异常分支' : 'Exception'}</span>{/if}
      </div>
    </div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users can scroll this region.) -->
    <div class="drawing" bind:this={scroll} role="region" aria-label={zh ? '流程泳道图' : 'Process swimlane diagram'} tabindex="0">
      <svg viewBox={'0 0 '+chart.width+' '+chart.height} style:min-width={chart.width*.80+'px'} style:max-width={chart.width*1.35+'px'} role="group" aria-label={zh ? '按职责分行，箭头表示流向' : 'Lanes by responsibility, arrows show direction'}>
        <defs>
          {#each [['route','var(--cp-muted)'],['chosen','var(--cp-accent)'],['exception','var(--cp-danger)']] as [name,ink]}
            <marker id={'arrow-'+name} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 8 4 0 8z" fill={ink}/></marker>
          {/each}
        </defs>
        {#each chart.lanes as lane, i}
          <rect x="0" y={lane.y} width={chart.width} height={lane.height} fill={i%2 ? 'var(--cp-bg)' : 'var(--cp-surface)'}/>
          <rect x="0" y={lane.y} width={chart.rail} height={lane.height} fill={i%2 ? 'var(--cp-panel)' : 'var(--cp-hover)'}/>
          <line x1="0" y1={lane.y} x2={chart.width} y2={lane.y} stroke="var(--cp-line)"/>
          <foreignObject x="10" y={lane.y} width={chart.rail-18} height={lane.height}><div class="lane-label"><strong>{lane.owner}</strong><small>{lane.total} {zh ? '个节点' : 'nodes'}</small></div></foreignObject>
        {/each}
        {#each chart.wires as wire (wire.edge.id)}
          {@const tone = isException(wire.edge) ? 'exception' : focusedWire(wire.edge) ? 'chosen' : 'route'}
          <polyline class={tone} points={wire.points} marker-end={'url(#arrow-'+tone+')'} fill="none"><title>{wire.edge.source} → {wire.edge.target} · {wire.edge.label}</title></polyline>
        {/each}
        {#each chart.wires.filter(w=>w.edge.source===focus.item.id && w.edge.label) as wire}
          <text class="condition" x={wire.labelX} y={wire.labelY} text-anchor="middle" fill={isException(wire.edge)?'var(--cp-danger-ink)':'var(--cp-accent-ink)'}>{wire.edge.label.length>15?wire.edge.label.slice(0,14)+'…':wire.edge.label}</text>
        {/each}
        {#each chart.nodes as node (node.item.id)}
          <foreignObject x={node.x} y={node.y} width={chart.card} height={chart.nodeHeight}>
            <button class="process-node" class:current={node === focus} data-kind={node.kind} aria-pressed={node === focus} aria-label={node.item.label+' · '+kindNames[node.kind]} title={node.item.label} onclick={() => follow(node.item.id)}>
              <i class={'shape '+node.kind}></i><span>{node.item.label}</span>
            </button>
          </foreignObject>
        {/each}
      </svg>
    </div>
    <div class="summary-line"><span>{items.length} {zh ? '个节点' : 'nodes'} · {edges.length} {zh ? '条连接' : 'links'}</span><span>{chart.nodes.filter(node => node.kind === 'fork').length} {zh ? '个分支节点' : 'branch points'}</span></div>
  </div>

  <div class="inspection">
    <div class="selected-fact"><small>{focus.lane.owner} · {kindNames[focus.kind]}</small><ItemFacts item={focus.item} {zh}/></div>
    {#each [[incoming,'source',zh ? '流入' : 'Incoming'],[branches,'target',zh ? '流出' : 'Outgoing']] as [links,key,title]}
      <div class="ports"><h4>{title}<span>{links.length}</span></h4>
        {#each links as edge}
          <button class:exception={isException(edge)} onclick={() => follow(edge[key])}><em>{edge.label || (zh ? '连接' : 'Link')}</em><strong>{index.get(edge[key]).item.label}</strong><span aria-hidden="true">↗</span></button>
        {:else}<p class="meta">{zh ? '无' : 'None'}</p>{/each}
      </div>
    {/each}
  </div>
{:else}<p class="empty">{zh ? '当前查询没有流程节点' : 'No process nodes in this query'}</p>{/if}
{#if view.model.omitted || view.model.partial || view.model.invalid}<p class="footnote">{zh ? '仅展示已载入且有标识的节点' : 'Showing loaded, identified nodes'} · {view.model.omitted} {zh ? '条连接端点未载入' : 'links with unloaded endpoints'}</p>{/if}
{#if options.caption}<p class="footnote">{options.caption}</p>{/if}

<style>
  .blueprint{border:1px solid var(--cp-line);border-radius:9px;overflow:hidden;background:var(--cp-surface)}
  .panel-bar{background:var(--cp-surface)}.panel-bar h3 b,.ports h4 span{display:inline-grid;place-items:center;min-width:20px;min-height:20px;padding:0 5px;border-radius:5px;background:var(--cp-bg);color:var(--cp-muted);font:11px var(--mono)}
  .panel-bar h3 b{margin-left:4px}.legend,.legend span{display:flex;align-items:center;gap:6px}.legend{gap:15px;flex-wrap:wrap;color:var(--cp-muted);font-size:11px}
  .gate,.shape.fork{background:var(--cp-warning);transform:rotate(45deg);border:1px solid var(--cp-warning-ink)}.gate,.stop{width:9px;height:9px;display:inline-block}.stop,.shape.end{border:3px double var(--cp-line-strong);border-radius:50%}
  .exception-line{width:17px;border-top:2px dashed var(--cp-danger)}
  .drawing{overflow:auto;max-height:65vh;background:var(--cp-bg)}.drawing svg{display:block;width:100%;height:auto}
  .condition{font:600 10px system-ui,sans-serif;paint-order:stroke;stroke:var(--cp-surface);stroke-width:3px}.legend select{padding:3px 6px;max-width:150px}
  .lane-label{display:flex;justify-content:center;flex-direction:column;height:100%;gap:4px;line-height:1.25;overflow-wrap:anywhere}.lane-label strong{font-size:13px}.lane-label small{font:10px var(--mono);color:var(--cp-muted)}
  polyline.route{stroke:var(--cp-muted);stroke-width:1.3}polyline.chosen{stroke:var(--cp-accent);stroke-width:2.2}polyline.exception{stroke:var(--cp-danger);stroke-width:1.7;stroke-dasharray:4 2}
  .process-node{display:flex;align-items:center;justify-content:flex-start;gap:7px;width:calc(100% - 2px);height:calc(100% - 2px);margin:1px;border:1px solid var(--cp-line);border-radius:5px;padding:4px 8px;background:var(--cp-surface);color:var(--cp-fg);font-size:13px;font-weight:620;line-height:1.2;text-align:left}
  .process-node span{overflow:hidden;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
  .process-node[data-kind=fork]{background:var(--cp-warning-soft);border-color:var(--cp-warning)}.process-node.current{color:var(--cp-on-accent);background:var(--cp-accent);border-color:var(--cp-accent);box-shadow:inset 0 0 0 1px var(--cp-accent)}.current .shape{border-color:var(--cp-on-accent)}.process-node:hover,.process-node:focus-visible{outline:2px solid var(--cp-accent);outline-offset:-2px}
  .shape{flex:0 0 9px;width:9px;height:9px;border:1px solid var(--cp-line-strong);border-radius:2px}.shape.fork{border-radius:1px}.shape.start{border-radius:50%;background:var(--cp-success)}
  .summary-line{display:flex;justify-content:space-between;gap:9px;flex-wrap:wrap;padding:7px 16px;border-top:1px solid var(--cp-line);color:var(--cp-muted);font:11px/1.5 var(--mono)}
  .inspection{margin-top:18px;display:grid;grid-template-columns:minmax(210px,1.45fr) 1fr 1fr;border:1px solid var(--cp-line);border-radius:8px;overflow:hidden;background:var(--cp-surface)}
  .selected-fact,.ports{padding:18px 20px;min-width:0}.selected-fact{background:var(--cp-bg)}.selected-fact small{display:block;font-size:11px;color:var(--cp-muted);margin-bottom:5px}
  .ports{border-left:1px solid var(--cp-line)}.ports h4{font-size:13px;display:flex;align-items:center;gap:7px;margin-bottom:8px}
  .ports button{display:flex;align-items:center;gap:7px;width:100%;border:0;border-top:1px solid var(--cp-line);padding:8px 0;background:var(--cp-surface);font-size:12px;text-align:left}.ports em{font-style:normal;font-size:10px;background:var(--cp-bg);color:var(--cp-fg);border-radius:3px;padding:2px 5px}.ports .exception em{background:var(--cp-danger-soft);color:var(--cp-danger-ink)}.ports button span{margin-left:auto;color:var(--cp-muted)}.ports strong{overflow-wrap:anywhere}
  @container(max-width:650px){.inspection{grid-template-columns:1fr 1fr}.selected-fact{grid-column:1/-1}.ports,.selected-fact{padding:13px}.legend{gap:9px}.drawing{max-height:55vh}}
</style>
