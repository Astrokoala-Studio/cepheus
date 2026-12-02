<script>
  import { SvelteFlow, Controls, MiniMap, Background, MarkerType, Position, getSmoothStepPath, useSvelteFlow } from '@xyflow/svelte';
  import { themeChange } from '../../web/theme.js';
  import { tick, onMount } from 'svelte';
  import FlowNode from './FlowNode.svelte';
  import FlowEdge from './FlowEdge.svelte';
  import FlowPopup from './FlowPopup.svelte';
  import FlowEdgeTooltip from './FlowEdgeTooltip.svelte';
  import { isSelected, messages } from './data.js';
  import { layoutFlow } from './flow-layout.js';

  let { state: view } = $props();
  const nodeTypes = { cepheus: FlowNode };
  const edgeTypes = { cepheus: FlowEdge };
  const { fitView, setCenter, getViewport } = useSvelteFlow();
  let nodes = $state([]), edges = $state([]), query = $state(''), group = $state('');
  let direction = $state('LR'), manualDirection = $state(null), clientWidth = $state(1000), clientHeight = $state(0), previous = '';
  let layout = $state.raw(null), overrides = $state.raw({}), draft = $state.raw({});
  let saving = $state(false), saveError = $state(''), dragging = $state(false), lastDrag = -Infinity, pendingChange, externalLayout = '';
  let reducedMotion = $state(false);
  let colorMode = $state(document.documentElement.style.colorScheme);
  let reset = $state(0);
  let hoveredEdgeId = $state(null), hoverPoint = $state({x:0,y:0});
  let canvas, trigger;
  let camera = $state({x:0,y:0,zoom:1});
  const options = $derived(view.props.options ?? {});
  const words = $derived(messages(options));
  const editable = $derived(typeof view.props.context?.updateLayout === 'function' && options.draggable !== false);
  const customCount = $derived(Object.keys({...overrides, ...draft}).filter(id => (Object.hasOwn(draft, id) ? draft[id] : overrides[id]) != null).length);
  const defaultDirection = $derived(options.direction ?? 'LR');
  const animated = $derived(options.animated !== false && !reducedMotion);
  const duration = $derived(animated ? 360 : 0);
  const fitPadding = $derived(options.compact ? {top:'24px',right:'24px',bottom:'24px',left:'24px'} : .15);
  const groups = $derived([...new Set(view.model.items.map((item) => item.group).filter(Boolean))]);
  const matching = $derived(view.model.items.filter((item) => (!group || item.group === group)
    && `${item.label} ${item.summary} ${item.group}`.toLowerCase().includes(query.trim().toLowerCase())));
  const activeIds = $derived(new Set(matching.map((item) => item.id)));
  const focused = $derived(matching.find((item) => isSelected(item, view.selection)));
  const focusedNode = $derived(nodes.find((node) => node.id === focused?.id));
  const focusedCustom = $derived(Boolean(focused && (Object.hasOwn(draft, focused.id) ? draft[focused.id] : overrides[focused.id])));
  const anchor = $derived.by(() => {
    const node = nodes.find((node) => node.id === focused?.id);
    if (!node || !layout) return null;
    return {x:node.position.x * camera.zoom + camera.x,y:node.position.y * camera.zoom + camera.y,
      width:layout.dimensions.width * camera.zoom,height:layout.dimensions.height * camera.zoom};
  });
  const links = $derived(view.model.edges.filter((edge) => activeIds.has(edge.source) && activeIds.has(edge.target)));
  const focusedEdge = $derived(links.find(edge => view.selection?.kind === 'edge' && edge.source === view.selection.source && edge.target === view.selection.target));
  const edgeLabels = (edge) => ({...edge,sourceLabel:view.model.items.find(item=>item.id===edge.source)?.label??edge.source,targetLabel:view.model.items.find(item=>item.id===edge.target)?.label??edge.target});
  const hoveredEdge = $derived.by(()=>{const edge=links.find(edge=>edge.id===hoveredEdgeId);return edge ? edgeLabels(edge) : null;});
  const edgeItem = $derived(focusedEdge ? {
    id:focusedEdge.id,label:focusedEdge.label||words.connection,summary:focusedEdge.summary,links:focusedEdge.links,
    details:[{label:words.from,raw:{$ref:focusedEdge.source}},{label:words.to,raw:{$ref:focusedEdge.target}},...focusedEdge.details],
  } : null);
  const edgeAnchor = $derived.by(()=>{
    if (!focusedEdge || !layout) return null;
    const source=nodes.find(node=>node.id===focusedEdge.source),target=nodes.find(node=>node.id===focusedEdge.target);
    if (!source || !target) return null;
    const {width,height}=layout.dimensions, horizontal=direction==='LR';
    const sx=source.position.x+(horizontal?width:width/2),sy=source.position.y+(horizontal?height/2:height);
    const tx=target.position.x+(horizontal?0:width/2),ty=target.position.y+(horizontal?height/2:0);
    const smooth=getSmoothStepPath({sourceX:sx,sourceY:sy,targetX:tx,targetY:ty,sourcePosition:horizontal?Position.Right:Position.Bottom,targetPosition:horizontal?Position.Left:Position.Top});
    const automatic=[source,target].every(node=>{const point=layout.positions.get(node.id);return point&&Math.abs(point.x-node.position.x)<.01&&Math.abs(point.y-node.position.y)<.01;});
    const route=automatic?layout.routes.get(focusedEdge.id):null;
    return {x:(route?.x??smooth[1])*camera.zoom+camera.x,y:(route?.y??smooth[2])*camera.zoom+camera.y,width:0,height:0};
  });
  $effect(()=>{
    if (view.selection?.kind === 'edge' && !focusedEdge) view.select(null);
    if (hoveredEdgeId && !links.some(edge=>edge.id===hoveredEdgeId)) hoveredEdgeId=null;
  });
  onMount(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => { reducedMotion = media.matches; };
    const themeChanged = ({detail}) => { colorMode = detail.scheme; };
    window.addEventListener(themeChange, themeChanged);
    const outside = (event) => {
      if ((!focused && !focusedEdge) || event.target.closest?.('[data-theme-picker]')) return;
      const path = event.composedPath();
      if (path.some(node => node?.classList?.contains('node-popup') && canvas?.contains(node) ||
          node?.dataset?.cepheusInfo != null || (node?.classList?.contains('node-card') || node?.classList?.contains('position-control') || node?.classList?.contains('svelte-flow__edge') || node?.classList?.contains('edge-label')) && canvas?.contains(node))) return;
      view.select(null);
    };
    const escape = (event) => {
      if (event.key === 'Escape' && !event.cancelBubble && (focused || focusedEdge || hoveredEdgeId)) {
        event.stopPropagation(); closePopup();
      }
    };
    update(); media.addEventListener('change', update);
    document.addEventListener('click', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener(themeChange, themeChanged);
      media.removeEventListener('change', update);
      document.removeEventListener('click', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  });
  $effect(() => { defaultDirection; manualDirection = null; });
  $effect(() => {
    const incoming = options.layout?.positions ?? {}, signature = JSON.stringify(incoming);
    if (signature !== externalLayout) { externalLayout = signature; overrides = incoming; }
  });
  $effect(() => { if (group && !groups.includes(group)) group = ''; });
  $effect(() => {
    if (dragging) return;
    const requested = manualDirection ?? defaultDirection;
    const size = requested === 'auto' ? [Math.round(clientWidth), Math.round(clientHeight)] : [];
    const signature = JSON.stringify([matching.map((item) => item.id), links.map((edge) => [edge.id, edge.label]),
      requested, options.compact, options.nodeSpacing, options.rankSpacing, size, reset]);
    const initial = !layout;
    const changed = signature !== previous; previous = signature;
    if (changed) layout = layoutFlow(matching, links, { compact: options.compact, direction: requested,
      width: clientWidth - 48, height: clientHeight - 48, nodeSpacing: options.nodeSpacing, rankSpacing: options.rankSpacing });
    direction = layout.direction;
    const branches = new Map();
    for (const edge of view.model.edges) branches.set(edge.source, (branches.get(edge.source) ?? 0) + 1);
    const nextNodes = matching.map((item) => {
      const custom = Object.hasOwn(draft, item.id) ? draft[item.id] : overrides[item.id];
      return { id: item.id, type: 'cepheus', position: custom ?? layout.positions.get(item.id),
        data: { ...item, exits: branches.get(item.id) ?? 0, direction, compact: options.compact, custom: Boolean(custom), editable, select: selectNode,
          clearPosition: editable ? resetPosition : null, positionBusy: saving, clearPositionLabel: words.clearCustomPosition, customPositionLabel: words.customPosition }, selected: isSelected(item, view.selection) };
    });
    nodes = nextNodes;
    let active = true;
    if (changed) tick().then(() => { if (active) fitView({ padding: fitPadding, duration: initial ? 0 : duration, maxZoom: 1 }); });
    return () => { active = false; };
  });
  $effect(() => {
    if (!layout) return;
    const selectedIds = new Set(nodes.filter((node) => node.selected).map((node) => node.id));
    const automatic = new Set(nodes.filter(node => {
      const point = layout.positions.get(node.id);
      return point && Math.abs(point.x-node.position.x) < .01 && Math.abs(point.y-node.position.y) < .01;
    }).map(node => node.id));
    edges = links.map((edge) => {
      const chosen=focusedEdge?.id===edge.id,hovered=hoveredEdgeId===edge.id,related=selectedIds.has(edge.source)||selectedIds.has(edge.target);
      const labels=edgeLabels(edge),ariaLabel=`${labels.sourceLabel} → ${labels.targetLabel}${edge.label?`: ${edge.label}`:''}`;
      const select=(element)=>selectEdge(edge,element), hover=(event)=>hoverEdge(edge,event);
      return { id: edge.id, source: edge.source, target: edge.target, label: edge.label,
        type: 'cepheus', data: {...(automatic.has(edge.source) && automatic.has(edge.target) ? layout.routes.get(edge.id) : {}),
          chosen,ariaLabel,select,hover,leave:()=>{hoveredEdgeId=null;}}, animated,selected:chosen,focusable:true,ariaRole:'button',ariaLabel,interactionWidth:24,
        domAttributes:{'aria-pressed':String(chosen),onkeydown:(event)=>{if(['Enter',' '].includes(event.key)){event.preventDefault();event.stopPropagation();select(event.currentTarget);}}},
        markerEnd: { type: MarkerType.ArrowClosed, color: chosen||hovered?'var(--cp-accent)':'var(--cp-muted)' },
        style: `stroke:${chosen||hovered||related?'var(--cp-accent)':'var(--cp-muted)'};stroke-width:${chosen?3.2:hovered?2.8:related?2.2:1.6}`,
        labelStyle: `color:${chosen?'var(--cp-accent-ink)':'var(--cp-fg)'};font-size:11px;padding:2px 6px;border-radius:4px;background:${chosen?'var(--cp-selected)':'var(--cp-bg)'}`,
      };
    });
  });
  $effect(() => {
    const ready = clientWidth > 0 && clientHeight > 0;
    let active = true;
    if (ready) tick().then(() => { if (active) fitView({ padding: fitPadding, duration, maxZoom: 1 }); });
    return () => { active = false; };
  });
  function choose(id) {
    view.select(id);
    const node = nodes.find((entry) => entry.id === id);
    if (node) setCenter(node.position.x + layout.dimensions.width / 2, node.position.y + layout.dimensions.height / 2, { zoom: 1, duration });
  }
  function selectNode(id, element) {
    if (performance.now() - lastDrag < 250) return;
    trigger = element;
    view.select(view.selection?.id === id ? null : id);
  }
  function hoverEdge(edge,event) {
    const bounds=canvas.getBoundingClientRect();
    hoverPoint={x:event.clientX-bounds.left,y:event.clientY-bounds.top};hoveredEdgeId=edge.id;
  }
  function selectEdge(edge,element) {
    trigger=element;hoveredEdgeId=null;
    view.setSelection(focusedEdge?.id===edge.id ? null : {kind:'edge',source:edge.source,target:edge.target});
  }
  async function saveLayout(change) {
    if (!editable || saving) return;
    saving = true; saveError = ''; pendingChange = change;
    try {
      const result = await view.props.context.updateLayout(change);
      overrides = result.layout.positions; draft = {}; pendingChange = null;
    } catch (error) { saveError = error.message; }
    finally { saving = false; }
  }
  function dragStop({nodes: moved}) {
    lastDrag = performance.now();
    const positions = Object.fromEntries(moved.map(node => [node.id, {x:Math.round(node.position.x), y:Math.round(node.position.y)}]));
    draft = {...draft, ...positions}; dragging = false;
    saveLayout({positions});
  }
  function resetPosition(id) {
    draft = {...draft, [id]:null};
    saveLayout({positions:{[id]:null}});
  }
  function arrange() {
    if (editable) {
      draft = Object.fromEntries(Object.keys({...overrides,...draft}).map(id => [id,null]));
      saveLayout({clear:true});
    }
    reset++;
  }
  function closePopup() {
    hoveredEdgeId=null;
    view.select(null);
    if (trigger?.isConnected) trigger.focus?.({preventScroll:true});
  }
</script>

<section class="flow-view" class:compact={options.compact} class:motionless={!animated} aria-label={options.title ?? words.flow}>
  <header class="toolbar">
    <h2 class="view-title">{options.title ?? words.flow}</h2><span class="count" role="status">{matching.length} {words.count} · {links.length} →</span>
    {#if options.search !== false}<label class="search"><input aria-label={words.search} placeholder={words.search} type="search" bind:value={query} /></label>{/if}
    {#if groups.length > 1}<select aria-label={words.all} bind:value={group}><option value="">{words.all}</option>{#each groups as value}<option>{value}</option>{/each}</select>{/if}
    <button class="action" onclick={() => { manualDirection = direction === 'LR' ? 'TB' : 'LR'; }} aria-label={direction === 'LR' ? words.vertical : words.horizontal}>{direction === 'LR' ? '↧' : '↦'}</button>
    <button class="action" disabled={saving} onclick={arrange}>{words.arrange}</button>
  </header>
  {#if view.model.partial || view.model.omitted || view.model.invalid}
    <div class="notice" role="status">{view.model.partial ? words.partial : ''} {view.model.omitted ? `${view.model.omitted} ${words.omitted}` : ''} {view.model.invalid ? `${view.model.invalid} ${words.invalid}` : ''}</div>
  {/if}
  <div class="canvas" bind:this={canvas} bind:clientWidth bind:clientHeight style:--default-flow-height={`${Math.max(260, Math.min(1000, Number(options.height) || 420))}px`}>
    {#if !matching.length}<div class="empty">{words.empty}</div>{/if}
    <SvelteFlow bind:nodes bind:edges {nodeTypes} {edgeTypes} fitView minZoom={.15} maxZoom={2.5} nodesDraggable={editable && !saving} nodesConnectable={false}
      edgesReconnectable={false} deleteKey={null} preventScrolling={true} zoomOnScroll={true} panOnScroll={false} zoomOnPinch={true} {colorMode}
      onpaneclick={() => view.select(null)}
      onedgepointerenter={({edge,event})=>hoverEdge(edge,event)} onedgepointerleave={()=>{hoveredEdgeId=null;}}
      onedgeclick={({edge,event})=>{event.stopPropagation();selectEdge(edge,event.currentTarget);}}
      onnodedragstart={() => { dragging = true; hoveredEdgeId=null; view.select(null); }} onnodedragstop={dragStop}
      onmove={(_event, viewport) => { camera = viewport; hoveredEdgeId=null; }}
      oninit={() => { camera = getViewport(); fitView({ padding: fitPadding, duration: 0, maxZoom: 1 }); }}
      ariaLabelConfig={{ 'controls.zoomIn.ariaLabel': words.zoomIn, 'controls.zoomOut.ariaLabel': words.zoomOut,
        'controls.fitView.ariaLabel': words.fit, 'minimap.ariaLabel': words.minimap }}>
      <Background gap={20} color="var(--cp-line)" />
      <Controls showLock={false} fitViewOptions={{ padding: fitPadding, duration, maxZoom: 1 }} />
      {#if options.minimap !== false}<MiniMap pannable zoomable nodeColor="var(--cp-accent)" />{/if}
    </SvelteFlow>
    {#if hoveredEdge && !focusedEdge}
      <FlowEdgeTooltip edge={hoveredEdge} point={hoverPoint} width={clientWidth} height={clientHeight} {words} />
    {/if}
    {#if edgeItem && edgeAnchor}
      {#key edgeItem.id}<FlowPopup item={edgeItem} anchor={edgeAnchor} width={clientWidth} height={clientHeight} {words} {animated} close={closePopup} />{/key}
    {/if}
    {#if saving || saveError || customCount}
      <div class="layout-actions nodrag nopan nowheel" aria-live="polite">
        {#if saving}<span>{words.saving}</span>{:else if saveError}<span class="save-error" title={saveError}>{words.unsaved}</span><button onclick={() => saveLayout(pendingChange)}>{words.retry}</button>{/if}
        {#if editable && customCount}<button disabled={saving} onclick={arrange}>{words.arrange}</button>{/if}
      </div>
    {/if}
    {#if focused && anchor && (editable || focusedCustom || focused.summary || focused.details.length || focused.links.length)
      && anchor.x + anchor.width > 0 && anchor.x < clientWidth && anchor.y + anchor.height > 0 && anchor.y < clientHeight}
      {#key focused.id}<FlowPopup item={focused} {anchor} width={clientWidth} height={clientHeight} {words} {animated} close={closePopup}
        position={focusedNode?.position} custom={focusedCustom} {saving} unsaved={Object.hasOwn(draft,focused.id)}
        resetPosition={editable ? () => resetPosition(focused.id) : null} />{/key}
    {/if}
  </div>
  <div class="node-list" aria-label={words.choose}>
    <select aria-label={words.choose} value={matching.find((item) => isSelected(item, view.selection))?.id ?? ''} onchange={(event) => choose(event.currentTarget.value)}>
      <option value="" disabled>{words.choose}</option>{#each matching as item}<option value={item.id}>{item.label}</option>{/each}
    </select>
    <button class="action" onclick={() => view.select(null)}>{words.clear}</button>
  </div>
  {#if options.caption}<footer class="caption">{options.caption}</footer>{/if}
</section>

<style>
  .canvas {
    --xy-background-color:var(--cp-bg);
    --xy-controls-button-background-color:var(--cp-surface);
    --xy-controls-button-background-color-hover:var(--cp-hover);
    --xy-controls-button-border-color:var(--cp-line);
    --xy-controls-button-color:var(--cp-fg);
    --xy-controls-button-color-hover:var(--cp-accent-ink);
    --xy-minimap-background-color:var(--cp-panel);
    --xy-minimap-mask-background-color:color-mix(in srgb,var(--cp-bg) 66%,transparent);
    --xy-attribution-background-color:var(--cp-surface);
  }
  .flow-view{border:1px solid var(--cp-line);border-radius:12px;overflow:hidden;background:var(--cp-surface)}.canvas{height:var(--cepheus-flow-height,var(--default-flow-height,420px));position:relative;background:var(--cp-bg)}.canvas>.empty{position:absolute;inset:0;z-index:2;pointer-events:none;display:grid;place-items:center}
  .node-list{display:flex;gap:10px;align-items:center;padding:10px 20px;border-top:1px solid var(--cp-line)}.node-list select{width:min(320px,70%)}
  .layout-actions{position:absolute;top:8px;right:8px;z-index:6;display:flex;align-items:center;gap:7px;padding:4px 6px;border:1px solid var(--cp-line);border-radius:6px;background:color-mix(in srgb,var(--cp-surface) 94%,transparent);color:var(--cp-muted);font-size:11px;max-width:calc(100% - 16px)}.layout-actions button{border:0;border-radius:4px;padding:3px 6px;background:var(--cp-hover);color:var(--cp-fg);font:inherit;cursor:pointer}.layout-actions button:disabled{opacity:.5}.save-error{color:var(--cp-danger-ink)}
  .flow-view.compact{height:100%;display:flex;flex-direction:column;border:0;border-radius:0}.compact .toolbar,.compact .node-list{display:none}.compact .canvas{flex:1;height:auto;min-height:120px}.compact .caption{padding:3px 8px;font-size:10px}.compact .notice{padding:4px 8px;font-size:11px}
  :global(.svelte-flow__edge.animated path.svelte-flow__edge-path){animation-duration:1.6s;stroke-dasharray:4 7}
  :global(.svelte-flow__edge-path){transition:stroke .2s ease,stroke-width .2s ease}
  :global(.svelte-flow__edge-interaction){cursor:pointer}:global(.svelte-flow__edge:focus-visible .svelte-flow__edge-path){stroke:var(--cp-muted)!important;stroke-width:3}
  .motionless :global(*),.motionless :global(*::before),.motionless :global(*::after){animation:none!important;transition:none!important}
  :global(.svelte-flow__node-cepheus){border-radius:10px}:global(.svelte-flow__attribution){font-size:9px}:global(.svelte-flow__handle){width:7px;height:7px;background:var(--cp-accent);border-color:var(--cp-line)}
  :global(.svelte-flow__minimap){border:1px solid var(--cp-line);border-radius:7px;overflow:hidden}:global(.svelte-flow__controls){box-shadow:0 2px 6px var(--cp-shadow)}
  @container(max-width:600px){:global(.svelte-flow__minimap){display:none}.node-list{padding:10px 13px}}
</style>

