<script>
  import { onMount, tick } from 'svelte';
  import ItemFacts from './ItemFacts.svelte';
  import Handoffs from './Handoffs.svelte';
  import RelationMatrix from './RelationMatrix.svelte';
  import Network from './Network.svelte';
  import { traceLayout } from './trace-layout.js';

  let { state: view } = $props();
  let mode = $state(null), history = $state([]);
  let workspace, diagram = $state(), detailsToggle = $state();
  let width = $state(840), height = $state(520), zoom = $state(1);
  let detailsOpen = $state(false), full = $state(false), canFullscreen = $state(false);
  let dragging = $state(false), origin;
  const markerId = $props.id();
  const options = $derived(view.props.options ?? {});
  const zh = $derived((options.locale ?? document.documentElement.lang).startsWith('zh'));
  const title = $derived(options.title || (view.props.scene?.views?.length === 1 && view.props.scene.presentation.title) || (zh ? '关系追踪' : 'Relation explorer'));
  const activeMode = $derived(mode ?? options.graphMode ?? 'trace');
  const matrix = $derived(activeMode === 'matrix');
  const handoffs = $derived(activeMode === 'handoffs' && Boolean(options.groupField));
  const network = $derived(activeMode === 'network');
  const nodes = $derived(new Map(view.model.items.map(item => [item.id,item])));
  const focus = $derived(nodes.get(view.selection?.id) ?? nodes.get(options.focusId) ?? view.model.items[0]);
  const incoming = $derived(view.model.edges.filter(edge => edge.target === focus?.id));
  const outgoing = $derived(view.model.edges.filter(edge => edge.source === focus?.id));
  const layout = $derived(traceLayout(width, height, incoming, outgoing));
  const reach = $derived.by(() => {
    if (!focus) return [];
    const next = new Map();
    for (const edge of view.model.edges) {
      if (!next.has(edge.source)) next.set(edge.source, []);
      next.get(edge.source).push(edge.target);
    }
    const visited = new Set([focus.id]), queue = [{id:focus.id, distance:0}];
    for (let i=0; i<queue.length; i++) for (const id of next.get(queue[i].id) ?? []) {
      if (!visited.has(id)) { visited.add(id); queue.push({id, distance:queue[i].distance+1}); }
    }
    return queue.slice(1);
  });

  $effect(() => {
    const host = diagram, id = focus?.id, w = width, h = height;
    if (!host || !id || !w || !h) return;
    let mounted = true;
    tick().then(() => {
      if (mounted) host.scrollTo((layout.hub.x + layout.hub.width / 2) * zoom - w / 2,
        (layout.hub.y + layout.hub.height / 2) * zoom - h / 2);
    });
    return () => { mounted = false; };
  });

  function go(id) {
    if (id !== focus?.id && nodes.has(id)) {
      if (focus) history = [...history,focus.id].slice(-32);
      view.select(id);
    }
    mode = 'trace';
  }
  function back() {
    const last = history.findLastIndex(id => nodes.has(id));
    if (last >= 0) { view.select(history[last]); history = history.slice(0,last); }
  }
  function showDetails(open) {
    detailsOpen = open;
    if (!open) detailsToggle?.focus();
  }
  async function zoomTo(scale, fit = false) {
    if (!diagram) return;
    const x = (diagram.scrollLeft + width/2) / diagram.scrollWidth;
    const y = (diagram.scrollTop + height/2) / diagram.scrollHeight;
    zoom = scale;
    await tick();
    diagram?.scrollTo({left:diagram.scrollWidth*(fit ? .5 : x)-width/2, top:diagram.scrollHeight*(fit ? .5 : y)-height/2});
  }
  function fit() { zoomTo(Math.min(1, width/layout.width, height/layout.height), true); }
  function panStart(e) {
    if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest?.('button,select')) return;
    if (diagram.scrollWidth <= width+1 && diagram.scrollHeight <= height+1) return;
    origin = {x:e.clientX, y:e.clientY, left:diagram.scrollLeft, top:diagram.scrollTop};
    dragging = true;
    diagram.setPointerCapture(e.pointerId);
  }
  function panMove(e) {
    if (dragging && origin) diagram.scrollTo(origin.left + origin.x - e.clientX, origin.top + origin.y - e.clientY);
  }
  function panEnd() { dragging = false; origin = null; }
  function fullscreenTarget() {
    return workspace.getRootNode().host?.matches('main#cepheus-view') && location.pathname === '/present.html'
      ? document.documentElement : workspace;
  }
  async function toggleFullscreen() {
    try {
      if (full) await document.exitFullscreen();
      else await fullscreenTarget().requestFullscreen();
    } catch { canFullscreen = false; }
  }
  onMount(() => {
    canFullscreen = Boolean(document.fullscreenEnabled && workspace.requestFullscreen);
    const changed = () => { full = fullscreenTarget().matches(':fullscreen'); };
    const esc = e => { if (e.key === 'Escape' && detailsOpen) showDetails(false); };
    document.addEventListener('fullscreenchange', changed);
    workspace.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
      workspace.removeEventListener('keydown', esc);
    };
  });
</script>

<section class="work relations" class:immersive={full && !matrix && !handoffs && !network && focus} bind:this={workspace}>
  <div class="relation-bar">
    <div class="relation-name">
      <svg class="relation-mark" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12h5m4-1 5-5m-5 7 5 5"/><circle cx="4" cy="12" r="2"/><circle cx="12" cy="12" r="2.5"/><circle cx="20" cy="5" r="2"/><circle cx="20" cy="19" r="2"/></svg>
      <div class="graph-name"><h2>{title}</h2>
        {#if options.purpose || view.props.scene?.views?.length === 1 && view.props.scene.presentation.purpose}
          <p>{options.purpose || view.props.scene.presentation.purpose}</p>
        {/if}
      </div>
    </div>
    <div class="mode-tools">
      <div class="segmented">
        <button aria-pressed={!matrix && !handoffs && !network} onclick={() => mode='trace'}>{zh?'上下游':'Trace'}</button>
        <button aria-pressed={network} onclick={() => mode='network'}>{zh?'关系网':'Network'}</button>
        {#if options.groupField}<button aria-pressed={handoffs} onclick={() => mode='handoffs'}>{zh?'分组交接':'Handoffs'}</button>{/if}
        <button aria-pressed={matrix} onclick={() => mode='matrix'}>{zh?'关系矩阵':'Matrix'}</button>
      </div>
      {#if canFullscreen}
        <button class="icon-btn" aria-label={full ? (zh?'退出全屏':'Exit full screen') : (zh?'全屏画布':'Full screen')} title={full ? (zh?'退出全屏':'Exit full screen') : (zh?'全屏画布':'Full screen')} aria-pressed={full} onclick={toggleFullscreen}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d={full?'M3 7h4V3m6 0v4h4M3 13h4v4m6 0v-4h4':'M7 3H3v4m10-4h4v4M3 13v4h4m6 0h4v-4'}/></svg>
        </button>
      {/if}
    </div>
  </div>
  {#if !focus}<p class="empty">{zh?'没有匹配的对象':'No objects in this query'}</p>
  {:else if handoffs}<div class="alternate"><Handoffs {view} {zh} {nodes} {go}/></div>
  {:else if matrix}<div class="alternate"><RelationMatrix {view} {zh} {nodes} {focus} {go}/></div>
  {:else if network}<div class="net-wrap"><Network {view} {zh} {nodes}/></div>
  {:else}
    <div class="stage">
      <!-- svelte-ignore a11y_no_noninteractive_tabindex a11y_no_noninteractive_element_interactions -->
      <div class="diagram" bind:this={diagram} bind:clientWidth={width} bind:clientHeight={height} class:dragging
        role="region" aria-label={zh?'直接连接':'Direct connections'} tabindex="0"
        onpointerdown={panStart} onpointermove={panMove} onpointerup={panEnd} onlostpointercapture={panEnd}>
        <div class="plane" style:width={'max(100%, '+layout.width*zoom+'px)'} style:height={'max(100%, '+layout.height*zoom+'px)'}>
          <svg class="network" viewBox={'0 0 '+layout.width+' '+layout.height} width={layout.width*zoom} height={layout.height*zoom} role="group" aria-label={focus.label}>
            <defs><marker id={markerId} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5.5" markerHeight="5.5" orient="auto"><path d="M0 0 8 4 0 8z" fill="var(--cp-accent-ink)"/></marker></defs>
            {#each layout.items as link}
              <path class="wire" d={link.path} marker-end={'url(#'+markerId+')'}/>
              {#if link.edge.label}<text class="wire-label" x={link.label.x} y={link.label.y} text-anchor="middle" dominant-baseline="middle">{link.edge.label}</text>{/if}
            {/each}
            {#each layout.items as {edge, before, node}}
              {@const item=nodes.get(before ? edge.source : edge.target)}
              <foreignObject {...node}>
                <button class="neighbor" onclick={() => go(item.id)} title={item.label}>
                  <small>{edge.label || (before ? (zh?'上游':'Incoming') : (zh?'下游':'Outgoing'))}</small><strong>{item.label}</strong>
                </button>
              </foreignObject>
            {/each}
            <foreignObject {...layout.hub}>
              <button class="hub" title={zh?'查看对象详情':'Inspect record'} aria-expanded={detailsOpen} onclick={() => showDetails(!detailsOpen)}>
                <small><i></i>{focus.group || focus.type || (zh?'当前对象':'Focus')}</small><strong>{focus.label}</strong>
              </button>
            </foreignObject>
          </svg>
        </div>
      </div>
      <div class="canvas-top">
        <div class="scope">
          {#if history.some(id=>nodes.has(id))}<button class="icon-btn" aria-label={zh?'返回上个对象':'Previous object'} title={zh?'返回上个对象':'Previous object'} onclick={back}>←</button>{/if}
          <label><span>{zh?'追踪对象':'Trace object'}</span><select aria-label={zh?'选择对象':'Select object'} value={focus.id} onchange={e=>go(e.currentTarget.value)}>
            {#each view.model.items as item}<option value={item.id}>{item.label}</option>{/each}
          </select></label>
        </div>
        <button class="inspect" bind:this={detailsToggle} aria-expanded={detailsOpen} onclick={() => showDetails(!detailsOpen)}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="3" width="15" height="14" rx="2"/><path d="M11 3v14"/></svg>{zh?'对象详情':'Details'}
        </button>
      </div>
      {#if detailsOpen}
        <aside class="trace-notes" aria-label={zh?'对象详情':'Record details'}>
          <div class="inspector-top"><span>{focus.group || focus.type}</span><button class="icon-btn" aria-label={zh?'关闭详情':'Close details'} onclick={() => showDetails(false)}>×</button></div>
          <ItemFacts item={focus} {zh}/>
          <div class="impact"><h3>{zh?'下游影响范围':'Downstream reach'} <span>{reach.length}</span></h3>
            {#each reach as step}<button onclick={() => go(step.id)}>{nodes.get(step.id).label}<small>{step.distance} {zh?'跳':'hop(s)'}</small></button>
            {:else}<p class="meta">{zh?'没有可达的下游对象':'No downstream objects'}</p>{/each}
          </div>
        </aside>
      {/if}
      <div class="canvas-bottom"><div class="zoom-tools">
        <button class="icon-btn" aria-label={zh?'缩小':'Zoom out'} title={zh?'缩小':'Zoom out'} disabled={zoom<=.40} onclick={() => zoomTo(Math.max(.40,zoom-.25))}>−</button>
        <button class="zoom-value" aria-label={zh?'适应画布':'Fit graph'} title={zh?'适应画布':'Fit graph'} onclick={fit}>{Math.round(zoom*100)}%</button>
        <button class="icon-btn" aria-label={zh?'放大':'Zoom in'} title={zh?'放大':'Zoom in'} disabled={zoom>=2} onclick={() => zoomTo(Math.min(2,zoom+.25))}>+</button>
      </div><span class="degree">{zh?'上游':'Incoming'} <b>{incoming.length}</b><i></i>{zh?'下游':'Outgoing'} <b>{outgoing.length}</b></span></div>
    </div>
  {/if}
  {#if view.model.omitted || options.caption}<p class="footnote">{options.caption || ''} {#if view.model.omitted}{view.model.omitted} {zh?'条关系端点未载入':'links with unloaded endpoints'}{/if}</p>{/if}
</section>

<style>
  .work.relations{display:flex;flex-direction:column;height:100%;min-height:0;padding:0;overflow:hidden;background:var(--cp-bg)}
  .relations.immersive{position:relative}
  .immersive .relation-bar{position:absolute;z-index:2;top:14px;right:clamp(10px,2cqw,26px);padding:0;min-height:0;border:0;background:transparent}
  .immersive .relation-name,.immersive .segmented{display:none}
  .immersive .mode-tools .icon-btn{width:34px;height:34px;background:var(--cp-surface);border:1px solid var(--cp-line);border-radius:7px}
  .immersive .canvas-top{right:calc(clamp(10px,2cqw,26px) + 42px)}
  @container(max-width:620px){.immersive .relation-bar{top:8px}}
  .relations:fullscreen{width:100%;height:100%;background:var(--cp-bg)}
  .relation-bar,.mode-tools,.relation-name,.canvas-top,.canvas-bottom,.scope,.inspect,.zoom-tools,.degree,.inspector-top{display:flex;align-items:center}
  .relation-bar{flex:none;justify-content:space-between;gap:12px;padding:10px clamp(12px,2.2cqw,32px);min-height:57px;border-bottom:1px solid var(--cp-line);background:var(--cp-surface)}
  .relation-name,.mode-tools{min-width:0;gap:12px}.relation-name h2{font-size:clamp(16px,1.5cqw,21px);line-height:1.3;font-weight:650;letter-spacing:-.025em;overflow-wrap:anywhere}
  .graph-name{min-width:0}.graph-name p{color:var(--cp-muted);font-size:12px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}.relation-name{flex:1}.mode-tools{flex:none}
  @container(max-width:620px){.graph-name p{display:none}}
  .relation-mark,.icon-btn svg,.inspect svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.55;stroke-linecap:round;stroke-linejoin:round;flex:none}
  .relation-mark{width:30px;height:30px;padding:5px;color:var(--cp-accent-ink);border:1px solid var(--cp-line);border-radius:7px}
  .segmented{background:var(--cp-bg);border-color:var(--cp-line);border-radius:7px;flex-wrap:nowrap}.segmented button{font-size:12px;font-weight:550;padding:5px 10px}.segmented button[aria-pressed=true]{background:var(--cp-surface);color:var(--cp-fg);box-shadow:0 1px 3px var(--cp-shadow)}
  .icon-btn{display:grid;place-items:center;width:31px;height:31px;flex:none;border:0;border-radius:5px;background:transparent;color:var(--cp-muted);font-size:19px;line-height:1}.icon-btn:hover,.zoom-value:hover{background:var(--cp-hover);color:var(--cp-accent-ink)}
  .stage{position:relative;flex:1 1 28rem;min-height:0;isolation:isolate}
  .net-wrap{position:relative;display:flex;flex:1 1 auto;min-height:0}
  .diagram{position:absolute;inset:0;overflow:auto;overscroll-behavior:contain;outline-offset:-3px!important;background-color:var(--cp-bg);background-image:radial-gradient(circle,var(--cp-line) .85px,transparent .95px);background-size:19px 19px}
  .diagram.dragging,.diagram.dragging *{cursor:grabbing;user-select:none}.plane{display:grid;place-items:center}.network{display:block;max-width:none}
  .wire{fill:none;stroke:var(--cp-accent-ink);stroke-width:1.55;vector-effect:non-scaling-stroke}
  .wire-label{font:600 11.5px Inter,"Noto Sans CJK SC","Microsoft YaHei",system-ui,sans-serif;fill:var(--cp-fg);paint-order:stroke;stroke:var(--cp-bg);stroke-width:4px;stroke-linejoin:round;pointer-events:none}
  .neighbor,.hub{display:flex;flex-direction:column;justify-content:center;align-items:flex-start;gap:4px;width:100%;height:100%;min-width:0;text-align:left;overflow:hidden;line-height:1.25;border-radius:9px}
  .neighbor{padding:7px 15px;background:var(--cp-surface);border:1px solid var(--cp-line-strong);color:var(--cp-fg)}.neighbor:hover{border-color:var(--cp-accent-ink);background:var(--cp-hover)}
  .neighbor small,.hub small{color:var(--cp-muted);font-size:11.5px}.neighbor strong,.hub strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}.neighbor strong{font-size:16px}
  .hub{padding:12px 20px;border:1.5px solid var(--cp-accent-ink);background:var(--cp-selected);color:var(--cp-fg)}.hub strong{font-size:22px;letter-spacing:-.025em}.hub small{display:flex;align-items:center;gap:7px;color:var(--cp-accent-ink)}.hub i{width:7px;height:7px;border-radius:50%;background:currentColor}
  .network button:focus-visible{outline-offset:-4px}
  .canvas-top,.canvas-bottom{position:absolute;left:clamp(10px,2cqw,26px);right:clamp(10px,2cqw,26px);justify-content:space-between;gap:8px;pointer-events:none}
  .canvas-top{top:14px}.canvas-bottom{bottom:14px}.canvas-top>*,.canvas-bottom>*{pointer-events:auto}
  .scope,.inspect,.zoom-tools,.degree{background:var(--cp-surface);border:1px solid var(--cp-line);border-radius:7px;box-shadow:0 2px 7px color-mix(in srgb,var(--cp-shadow) 45%,transparent)}
  .scope{max-width:70%;padding:2px 4px}.scope label{display:flex;align-items:center;min-width:0}.scope label span{white-space:nowrap;color:var(--cp-muted);font-size:11px;margin:0 4px 0 8px}.scope select{width:auto;min-width:0;max-width:min(32cqw,270px);color:var(--cp-fg);background:var(--cp-surface);border:0;font-size:12px;font-weight:620}
  .inspect{padding:7px 10px;gap:6px;font-size:12px}.inspect[aria-expanded=true]{color:var(--cp-accent-ink);border-color:var(--cp-accent-ink)}
  .zoom-tools{padding:2px}.zoom-value{border:0;border-radius:4px;min-width:43px;height:29px;font:11px var(--mono);background:transparent;color:var(--cp-fg)}
  .degree{gap:6px;padding:6px 10px;color:var(--cp-muted);font-size:11px}.degree b,.impact h3 span{color:var(--cp-fg);font:550 11px var(--mono)}.degree i{height:10px;border-left:1px solid var(--cp-line)}
  .trace-notes{position:absolute;top:58px;right:clamp(10px,2cqw,26px);width:min(295px,calc(100% - 20px));max-height:calc(100% - 108px);overflow:auto;overscroll-behavior:contain;padding:12px 16px 16px;border:1px solid var(--cp-line-strong);border-radius:10px;background:var(--cp-surface);box-shadow:0 8px 24px var(--cp-shadow)}
  .inspector-top{justify-content:space-between;color:var(--cp-muted);font-size:11px}.impact{margin-top:16px;border-top:1px solid var(--cp-line);padding-top:12px}.impact h3{font-size:13px}.impact button{display:flex;align-items:center;justify-content:space-between;width:100%;padding:7px 0;border:0;border-bottom:1px solid var(--cp-line-soft);background:transparent;text-align:left;font-size:13px}.impact button:hover{color:var(--cp-accent-ink)}.impact small{font:11px var(--mono);color:var(--cp-muted)}
  .alternate{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;overflow:auto}.relations .footnote{flex:none;padding:4px 12px;margin:0;border-top:1px solid var(--cp-line);background:var(--cp-surface)}
  @container(max-width:620px){.relation-bar{gap:6px;padding:7px 9px;min-height:45px;flex-wrap:wrap}.relation-name,.mode-tools{gap:5px}.relation-mark{display:none}.segmented button{padding:4px 7px;font-size:11px}.canvas-top{top:8px}.canvas-bottom{bottom:8px}.degree{font-size:10px}.scope select{max-width:36cqw}.relation-name h2{font-size:15px}}
</style>
