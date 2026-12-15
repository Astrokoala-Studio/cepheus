<script>
  import { SvelteFlow, Controls, MiniMap, Background, MarkerType, Position, getSmoothStepPath, useSvelteFlow } from '@xyflow/svelte';
  import { themeChange } from '../../web/theme.js';
  import { tick, onMount } from 'svelte';
  import DiagramNode from './DiagramNode.svelte';
  import DiagramBoundary from './DiagramBoundary.svelte';
  import DiagramEdge from './DiagramEdge.svelte';
  import FlowPopup from './FlowPopup.svelte';
  import FlowEdgeTooltip from './FlowEdgeTooltip.svelte';
  import { messages } from './data.js';
  import { diagramMessages, reachable } from './diagram-data.js';
  import { layoutDiagram, sidePair, portSeats } from './diagram-layout.js';
  import { KINDS, KIND_ORDER, VARIANTS } from './diagram-kinds.js';

  let { state: view } = $props();
  const nodeTypes = { component: DiagramNode, boundary: DiagramBoundary };
  const edgeTypes = { cepheus: DiagramEdge };
  const { fitView, getViewport } = useSvelteFlow();
  let nodes = $state([]), edges = $state([]), query = $state('');
  let direction = $state('LR'), manualDirection = $state(null), clientWidth = $state(1000), clientHeight = $state(0), previous = '';
  let layout = $state.raw(null), overrides = $state.raw({}), draft = $state.raw({}), positions = $state.raw(new Map());
  let saving = $state(false), saveError = $state(''), dragging = $state(false), lastDrag = -Infinity, pendingChange, externalLayout = '';
  let reducedMotion = $state(false);
  let colorMode = $state(document.documentElement.style.colorScheme);
  let reset = $state(0);
  let hoveredEdgeId = $state(null), hoverPoint = $state({x:0,y:0});
  let canvas, trigger;
  let camera = $state({x:0,y:0,zoom:1});
  const options = $derived(view.props.options ?? {});
  const words = $derived({...messages(options), ...diagramMessages(options)});
  const zh = $derived(String(options.locale ?? 'en').startsWith('zh'));
  const editable = $derived(typeof view.props.context?.updateLayout === 'function' && options.draggable !== false);
  const customCount = $derived(Object.keys({...overrides, ...draft}).filter(id => (Object.hasOwn(draft, id) ? draft[id] : overrides[id]) != null).length);
  const defaultDirection = $derived(options.direction ?? 'auto');
  let traceMode = $state((() => { const value = options.trace ?? 'down'; return ['off', 'down', 'up'].includes(value) ? value : 'down'; })());
  const animated = $derived(options.animated === true && !reducedMotion);
  const duration = $derived(animated ? 320 : 0);
  const fitPadding = $derived(options.compact ? {top:'56px',right:'28px',bottom:'28px',left:'28px'} : .12);
  const items = $derived(view.model.items);
  const modelGroups = $derived(view.model.groups ?? []);
  const matching = $derived(items.filter((item) => `${item.label} ${item.sublabel} ${item.kindLabel} ${item.group} ${item.summary}`.toLowerCase().includes(query.trim().toLowerCase())));
  const activeIds = $derived(new Set(matching.map((item) => item.id)));
  const links = $derived(view.model.edges.filter((edge) => activeIds.has(edge.source) && activeIds.has(edge.target)));
  const frames = $derived.by(() => {
    if (!layout) return new Map();
    const result = new Map();
    for (const boundary of modelGroups) {
      const members = boundary.members.filter((id) => positions.has(id));
      if (!members.length) continue;
      const custom = members.some((id) => Object.hasOwn(draft, id) || Object.hasOwn(overrides, id));
      if (!custom) { const reserved = layout.frames.get(boundary.id); if (reserved) { result.set(boundary.id, reserved); continue; } }
      const points = members.map((id) => positions.get(id));
      const {width, height} = layout.dimensions, pad = 26;
      const left = Math.min(...points.map((point) => point.x)) - pad;
      const top = Math.min(...points.map((point) => point.y)) - pad - 12;
      const right = Math.max(...points.map((point) => point.x)) + width + pad;
      const bottom = Math.max(...points.map((point) => point.y)) + height + pad * .6;
      result.set(boundary.id, { x: left, y: top, width: right - left, height: bottom - top });
    }
    return result;
  });
  const focused = $derived(matching.find((item) => item.id === view.selection?.id));
  const focusedId = $derived(view.selection?.id && items.some((item) => item.id === view.selection.id) ? view.selection.id : null);
  const trace = $derived(traceMode === 'off' || !focusedId ? null : reachable(links, focusedId, traceMode));
  const kinds = $derived(KIND_ORDER.filter((kind) => matching.some((item) => item.kind === kind)));
  const variants = $derived([...new Set(links.map((edge) => edge.variant))]);
  const focusedNode = $derived(nodes.find((node) => node.type === 'component' && node.id === focused?.id));
  const focusedCustom = $derived(Boolean(focused && (Object.hasOwn(draft, focused.id) ? draft[focused.id] : overrides[focused.id])));
  const anchor = $derived.by(() => {
    const node = nodes.find((entry) => entry.type === 'component' && entry.id === focused?.id);
    if (!node || !layout) return null;
    return {x:node.position.x * camera.zoom + camera.x, y:node.position.y * camera.zoom + camera.y,
      width:layout.dimensions.width * camera.zoom, height:layout.dimensions.height * camera.zoom};
  });
  const focusedEdge = $derived(links.find(edge => view.selection?.kind === 'edge'
    && (view.selection.id ? edge.id === view.selection.id : edge.source === view.selection.source && edge.target === view.selection.target)));
  const edgeLabels = (edge) => ({...edge, sourceLabel:items.find(item=>item.id===edge.source)?.label??edge.source, targetLabel:items.find(item=>item.id===edge.target)?.label??edge.target});
  const hoveredEdge = $derived.by(()=>{const edge=links.find(entry=>entry.id===hoveredEdgeId);return edge ? edgeLabels(edge) : null;});
  const edgeItem = $derived(focusedEdge ? {
    id:focusedEdge.id, label:focusedEdge.label||words.connection, summary:focusedEdge.summary, links:focusedEdge.links,
    details:[{label:words.from,raw:{$ref:focusedEdge.source}},{label:words.to,raw:{$ref:focusedEdge.target}},...focusedEdge.details],
  } : null);
  const edgeAnchor = $derived.by(()=>{
    if (!focusedEdge || !layout) return null;
    const source=nodes.find(node=>node.id===focusedEdge.source),target=nodes.find(node=>node.id===focusedEdge.target);
    if (!source || !target) return null;
    const [fromSide,toSide]=sidePair(source.position,target.position,layout.dimensions);
    const start=sidePoint(source.position,fromSide),end=sidePoint(target.position,toSide);
    const smooth=getSmoothStepPath({sourceX:start.x,sourceY:start.y,targetX:end.x,targetY:end.y,sourcePosition:SIDES[fromSide],targetPosition:SIDES[toSide]});
    const automatic=[source,target].every(node=>{const point=layout.positions.get(node.id);return point&&Math.abs(point.x-node.position.x)<.01&&Math.abs(point.y-node.position.y)<.01;});
    const route=automatic?layout.routes.get(focusedEdge.id):null;
    const baseX=route?.x??smooth[1],baseY=route?.y??smooth[2],shift=focusedEdge.parallel?.offset??0;
    const horizontal=fromSide==='l'||fromSide==='r';
    return {x:baseX*camera.zoom+camera.x+(horizontal?0:shift*camera.zoom),
      y:baseY*camera.zoom+camera.y+(horizontal?shift*camera.zoom:0),width:0,height:0};
  });
  const hasPopup = (item) => Boolean(item && (item.summary || item.details.length || item.links.length || editable));
  const variantColor = (variant) => variant === 'emphasis' ? 'var(--cp-accent)' : variant === 'security' ? 'var(--cp-danger)' : 'var(--cp-muted)';
  const variantWidth = (variant, active) => active ? 3.2 : variant === 'emphasis' ? 2.2 : variant === 'security' ? 1.8 : 1.3;
  const SIDES = { r: Position.Right, l: Position.Left, t: Position.Top, b: Position.Bottom };
  // Connections are seated on their own port along the facing side; the helper
  // lives with the layout so the geometry can be unit-tested.
  const ports = (list) => portSeats(list, positions, layout.dimensions);
  const sidePoint = (node, side) => {
    const {width, height} = layout.dimensions;
    return {x: node.x + (side === 'l' ? 0 : side === 'r' ? width : width / 2),
      y: node.y + (side === 't' ? 0 : side === 'b' ? height : height / 2)};
  };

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
          node?.dataset?.cepheusInfo != null || ((node?.classList?.contains('diagram-node') || node?.classList?.contains('position-control') || node?.classList?.contains('svelte-flow__edge') || node?.classList?.contains('edge-label')) && canvas?.contains(node)))) return;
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
  $effect(() => {
    if (dragging) return;
    const requested = manualDirection ?? defaultDirection;
    const size = requested === 'auto' ? [Math.round(clientWidth), Math.round(clientHeight)] : [];
    const scope = modelGroups.map((group) => [group.id, group.members.filter((id) => activeIds.has(id))]).filter(([, members]) => members.length);
    const signature = JSON.stringify([matching.map((item) => item.id), links.map((edge) => [edge.id, edge.label]),
      requested, options.compact, options.nodeSpacing, options.rankSpacing, size, reset, scope]);
    const initial = !layout;
    const changed = signature !== previous; previous = signature;
    if (changed) layout = layoutDiagram(matching, links, modelGroups, { compact: options.compact, direction: requested,
      width: clientWidth - 48, height: clientHeight - 48, nodeSpacing: options.nodeSpacing, rankSpacing: options.rankSpacing });
    direction = layout.direction;
    const resolved = new Map();
    for (const item of matching) {
      const custom = Object.hasOwn(draft, item.id) ? draft[item.id] : overrides[item.id];
      resolved.set(item.id, custom ?? layout.positions.get(item.id));
    }
    positions = resolved;
    let active = true;
    if (changed) tick().then(() => { if (active) fitView({ padding: fitPadding, duration: initial ? 0 : duration, maxZoom: 1.35 }); });
    return () => { active = false; };
  });
  $effect(() => {
    if (!layout) return;
    const traced = trace;
    const boundaryNodes = [...frames.entries()].map(([id, box]) => {
      const boundary = modelGroups.find((group) => group.id === id);
      return { id: `boundary:${id}`, type: 'boundary', zIndex: -1, position: {x: box.x, y: box.y}, draggable: false,
        selectable: false, focusable: false, connectable: false, deletable: false,
        data: { label: boundary?.label ?? id, kind: boundary?.kind ?? 'region', width: box.width, height: box.height,
          dimmed: Boolean(traced) && !boundary?.members.some((member) => traced.nodes.has(member)) } };
    });
    const componentNodes = matching.map((item) => ({
      id: item.id, type: 'component', zIndex: 1, position: positions.get(item.id) ?? {x: 0, y: 0},
      data: { ...item, direction, compact: options.compact, width: layout.dimensions.width, height: layout.dimensions.height,
        custom: Boolean(Object.hasOwn(draft, item.id) ? draft[item.id] : overrides[item.id]), editable, hasPopup: hasPopup(item), zh,
        dimmed: Boolean(traced) && !traced.nodes.has(item.id), select: selectNode },
      selected: item.id === view.selection?.id,
    }));
    nodes = [...boundaryNodes, ...componentNodes];
  });
  $effect(() => {
    if (!layout) return;
    const selectedId = view.selection?.id;
    const placed = ports(links);
    // Labels from different connections can land on the same corridor; nudge the
    // lower one until the two pills no longer overlap.
    const labelDy = new Map();
    const boxes = [];
    for (const edge of links) {
      if (!edge.label) continue;
      const seat = placed.get(edge.id);
      if (!seat) continue;
      const bow = edge.parallel?.offset ?? 0, at = edge.parallel?.label ?? .5;
      if (bow) {
        const dx = seat.to.x - seat.from.x, dy = seat.to.y - seat.from.y, length = Math.hypot(dx, dy) || 1;
        const cx = (seat.from.x + seat.to.x) / 2 + (-dy / length) * bow, cy = (seat.from.y + seat.to.y) / 2 + (dx / length) * bow;
        boxes.push({id: edge.id, x: (1 - at) ** 2 * seat.from.x + 2 * (1 - at) * at * cx + at ** 2 * seat.to.x,
          y: (1 - at) ** 2 * seat.from.y + 2 * (1 - at) * at * cy + at ** 2 * seat.to.y});
      } else {
        const line = getSmoothStepPath({sourceX: seat.from.x, sourceY: seat.from.y, targetX: seat.to.x, targetY: seat.to.y,
          sourcePosition: SIDES[seat.fromSide], targetPosition: SIDES[seat.toSide]});
        boxes.push({id: edge.id, x: line[1], y: line[2]});
      }
    }
    boxes.sort((a, b) => a.y - b.y);
    const settled = [];
    for (const box of boxes) {
      let y = box.y;
      for (const other of settled) if (Math.abs(other.x - box.x) < 96 && Math.abs(other.y - y) < 19) y = other.y + 19;
      labelDy.set(box.id, y - box.y);
      settled.push({x: box.x, y});
    }

    edges = links.map((edge) => {
      const chosen=focusedEdge?.id===edge.id, hovered=hoveredEdgeId===edge.id;
      const related=selectedId===edge.source||selectedId===edge.target;
      const onPath = trace ? trace.links.has(edge.id) : true;
      const dim = Boolean(trace) && !onPath;
      const colour = chosen||hovered ? 'var(--cp-accent)' : variantColor(edge.variant);
      const labels=edgeLabels(edge),ariaLabel=`${labels.sourceLabel} → ${labels.targetLabel}${edge.label?`: ${edge.label}`:''}`;
      const select=(element)=>selectEdge(edge,element), hover=(event)=>hoverEdge(edge,event);
      const from=positions.get(edge.source),to=positions.get(edge.target);
      const [fromSide,toSide]=from&&to?sidePair(from,to,layout.dimensions):(direction==='LR'?['r','l']:['b','t']);
      const seat=placed.get(edge.id);
      
      return { id: edge.id, source: edge.source, target: edge.target, label: edge.label,
        type: 'cepheus', sourceHandle:`s-${fromSide}`, targetHandle:`t-${toSide}`,
        sourcePosition:SIDES[fromSide], targetPosition:SIDES[toSide],
        data: {...(layout.routes.get(edge.id) ?? {}), offset: edge.parallel?.offset ?? 0, labelAt: edge.parallel?.label ?? .5,
          from: seat?.from, to: seat?.to, labelDy: labelDy.get(edge.id) ?? 0,
          chosen,ariaLabel,select,hover,leave:()=>{hoveredEdgeId=null;}}, animated: animated && edge.variant === 'emphasis',
        selected:chosen,focusable:true,ariaRole:'button',ariaLabel,interactionWidth:24,
        domAttributes:{'aria-pressed':String(chosen),onkeydown:(event)=>{if(['Enter',' '].includes(event.key)){event.preventDefault();event.stopPropagation();select(event.currentTarget);}}},
        markerEnd: { type: MarkerType.ArrowClosed, color: dim ? 'var(--cp-line)' : colour },
        style: `stroke:${colour};stroke-width:${variantWidth(edge.variant, chosen||hovered||related)};opacity:${dim ? .24 : 1};${edge.variant === 'dashed' ? 'stroke-dasharray:5 6;' : ''}`,
        labelStyle: `color:${chosen?'var(--cp-accent-ink)':'var(--cp-fg)'};font-size:10.5px;padding:1px 6px;border-radius:4px;border:1px solid var(--cp-line);background:${chosen?'var(--cp-selected)':'var(--cp-bg)'};opacity:${dim ? .3 : 1}`,
      };
    });
  });
  $effect(() => {
    const ready = clientWidth > 0 && clientHeight > 0;
    let active = true;
    if (ready) tick().then(() => { if (active) fitView({ padding: fitPadding, duration, maxZoom: 1.35 }); });
    return () => { active = false; };
  });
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
    view.setSelection(focusedEdge?.id===edge.id ? null : {kind:'edge',id:edge.id,source:edge.source,target:edge.target});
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
    dragging = false;
    const placed = moved.filter((node) => node.type === 'component');
    if (!placed.length) return;
    const next = new Map(positions);
    const patch = {};
    for (const node of placed) { const point = {x: Math.round(node.position.x), y: Math.round(node.position.y)}; next.set(node.id, point); patch[node.id] = point; }
    positions = next;
    draft = {...draft, ...patch};
    saveLayout({positions: patch});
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

<section class="diagram-view" class:compact={options.compact} class:motionless={!animated} aria-label={options.title ?? words.diagram}>
  <header class="toolbar">
    <h2 class="view-title">{options.title ?? words.diagram}</h2><span class="count" role="status">{matching.length} {words.nodes} · {links.length} →</span>
    {#if options.search !== false}<label class="search"><input aria-label={words.search} placeholder={words.search} type="search" bind:value={query} /></label>{/if}
    <button class="action" onclick={() => { manualDirection = direction === 'LR' ? 'TB' : 'LR'; }} aria-label={direction === 'LR' ? words.vertical : words.horizontal}>{direction === 'LR' ? '↧' : '↦'}</button>
    <button class="action" disabled={saving} onclick={arrange}>{words.arrange}</button>
  </header>
  {#if view.model.partial || view.model.omitted || view.model.invalid}
    <div class="notice" role="status">{view.model.partial ? words.partial : ''} {view.model.omitted ? `${view.model.omitted} ${words.omitted}` : ''} {view.model.invalid ? `${view.model.invalid} ${words.invalid}` : ''}</div>
  {/if}
  <div class="canvas" bind:this={canvas} bind:clientWidth bind:clientHeight style:--default-diagram-height={`${Math.max(280, Math.min(1200, Number(options.height) || 480))}px`}>
    {#if !matching.length}<div class="empty">{words.empty}</div>{/if}
    <SvelteFlow bind:nodes bind:edges {nodeTypes} {edgeTypes} fitView minZoom={.15} maxZoom={2.5} nodesDraggable={editable && !saving} nodesConnectable={false}
      edgesReconnectable={false} deleteKey={null} preventScrolling={true} zoomOnScroll={true} panOnScroll={false} zoomOnPinch={true} {colorMode}
      onpaneclick={() => view.select(null)}
      onedgepointerenter={({edge,event})=>hoverEdge(edge,event)} onedgepointerleave={()=>{hoveredEdgeId=null;}}
      onedgeclick={({edge,event})=>{event.stopPropagation();selectEdge(edge,event.currentTarget);}}
      onnodedragstart={() => { dragging = true; hoveredEdgeId=null; }} onnodedragstop={dragStop}
      onmove={(_event, viewport) => { camera = viewport; hoveredEdgeId=null; }}
      oninit={() => { camera = getViewport(); fitView({ padding: fitPadding, duration: 0, maxZoom: 1.35 }); }}
      ariaLabelConfig={{ 'controls.zoomIn.ariaLabel': words.zoomIn, 'controls.zoomOut.ariaLabel': words.zoomOut,
        'controls.fitView.ariaLabel': words.fit, 'minimap.ariaLabel': words.minimap }}>
      <Background gap={18} size={1} color="var(--cp-line-strong)" />
      <Controls showLock={false} fitViewOptions={{ padding: fitPadding, duration, maxZoom: 1.35 }} />
      {#if options.minimap === true}<MiniMap pannable zoomable nodeColor="var(--cp-accent)" />{/if}
    </SvelteFlow>
    <div class="trace-dock nodrag nopan" role="group" aria-label={words.trace}>
      <span class="trace-label" title={words.traceHint}>{words.trace}</span>
      {#each [['off', words.traceOff], ['down', words.traceDown], ['up', words.traceUp]] as [value, label]}
        <button type="button" aria-pressed={traceMode === value} onclick={() => { traceMode = value; }}>{label}</button>
      {/each}
      {#if trace}<span class="reach">{trace.nodes.size} {words.reach}</span>{/if}
    </div>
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
    {#if focused && anchor && hasPopup(focused)
      && anchor.x + anchor.width > 0 && anchor.x < clientWidth && anchor.y + anchor.height > 0 && anchor.y < clientHeight}
      {#key focused.id}<FlowPopup item={focused} {anchor} width={clientWidth} height={clientHeight} {words} {animated} close={closePopup}
        position={focusedNode?.position} custom={focusedCustom} {saving} unsaved={Object.hasOwn(draft,focused.id)}
        resetPosition={editable ? () => resetPosition(focused.id) : null} />{/key}
    {/if}
  </div>
  {#if options.legend !== false}
    <div class="legend" aria-label={words.legend}>
      {#each kinds as kind}<span class="key"><span class="swatch" style:--kind={KINDS[kind].color} aria-hidden="true">{@html KINDS[kind].icon}</span>{zh ? KINDS[kind].zh : KINDS[kind].en}</span>{/each}
      {#each variants.filter((variant) => variant !== 'default') as variant}
        <span class="key"><i class="stroke" class:security={variant === 'security'} class:dashed={variant === 'dashed'} class:emphasis={variant === 'emphasis'} aria-hidden="true"></i>{zh ? VARIANTS[variant].zh : VARIANTS[variant].en}</span>
      {/each}
      {#if modelGroups.length}<span class="boundary-key">{modelGroups.length} {words.boundary}</span>{/if}
    </div>
  {/if}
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
  .diagram-view{border:1px solid var(--cp-line);border-radius:12px;overflow:hidden;background:var(--cp-surface)}
  .canvas{height:var(--cepheus-diagram-height,var(--default-diagram-height,480px));position:relative;background:var(--cp-bg)}
  .canvas>.empty{position:absolute;inset:0;z-index:2;pointer-events:none;display:grid;place-items:center}
  .trace-dock{position:absolute;top:10px;left:10px;z-index:6;display:flex;align-items:center;gap:2px;padding:3px;border:1px solid var(--cp-line);border-radius:7px;background:color-mix(in srgb,var(--cp-surface) 94%,transparent);box-shadow:0 1px 3px var(--cp-shadow)}
  .trace-dock .trace-label{padding:0 7px 0 4px;color:var(--cp-muted);font-size:10px;letter-spacing:.08em;text-transform:uppercase}
  .trace-dock button{border:0;border-radius:4px;padding:3px 8px;background:transparent;color:var(--cp-muted);font:inherit;font-size:11px;line-height:1.5}
  .trace-dock button[aria-pressed=true]{background:var(--cp-selected);color:var(--cp-fg);font-weight:600}
  .trace-dock button:hover:not([aria-pressed=true]){background:var(--cp-hover);color:var(--cp-fg)}
  .trace-dock .reach{padding:0 6px 0 8px;color:var(--cp-muted);font-size:10px;white-space:nowrap}
  .legend{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;padding:8px 20px;border-top:1px solid var(--cp-line);color:var(--cp-muted);font-size:10.5px;background:var(--cp-surface)}
  .legend .key{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
  .legend .swatch{display:inline-flex;width:12px;height:12px;color:var(--kind)}
  .legend .swatch :global(svg){width:100%;height:100%}
  .legend .stroke{display:inline-block;width:16px;height:0;border-top:1.5px solid var(--cp-muted)}
  .legend .stroke.emphasis{border-top:2.4px solid var(--cp-accent)}
  .legend .stroke.security{border-top:1.8px solid var(--cp-danger)}
  .legend .stroke.dashed{border-top:1.6px dashed var(--cp-muted)}
  .legend .boundary-key{margin-left:auto;font-variant-numeric:tabular-nums}
  .layout-actions{position:absolute;top:8px;right:8px;z-index:6;display:flex;align-items:center;gap:7px;padding:4px 6px;border:1px solid var(--cp-line);border-radius:6px;background:color-mix(in srgb,var(--cp-surface) 94%,transparent);color:var(--cp-muted);font-size:11px;max-width:calc(100% - 16px)}
  .layout-actions button{border:0;border-radius:4px;padding:3px 6px;background:var(--cp-hover);color:var(--cp-fg);font:inherit;cursor:pointer}.layout-actions button:disabled{opacity:.5}.save-error{color:var(--cp-danger-ink)}
  .diagram-view.compact{height:100%;display:flex;flex-direction:column;border:0;border-radius:0}.compact .toolbar{display:none}.compact .canvas{flex:1;height:auto;min-height:180px}.compact .legend{padding:6px 12px;font-size:10px;gap:4px 10px}.compact .caption{padding:3px 8px;font-size:10px}.compact .notice{padding:4px 8px;font-size:11px}
  .compact .trace-dock{top:7px;left:7px}.compact .trace-dock .trace-label{display:none}
  :global(.svelte-flow__edge.animated path.svelte-flow__edge-path){animation-duration:1.8s;stroke-dasharray:4 7}
  :global(.svelte-flow__edge-path){transition:stroke .2s ease,stroke-width .2s ease,opacity .2s ease}
  :global(.svelte-flow__edge-interaction){cursor:pointer}:global(.svelte-flow__edge:focus-visible .svelte-flow__edge-path){stroke:var(--cp-accent)!important;stroke-width:3}
  .motionless :global(*),.motionless :global(*::before),.motionless :global(*::after){animation:none!important;transition:none!important}
  :global(.svelte-flow__node){font-family:inherit}
  :global(.svelte-flow__attribution){font-size:9px}:global(.svelte-flow__handle){width:6px;height:6px;background:var(--cp-line-strong);border-color:var(--cp-bg);opacity:0}
  :global(.svelte-flow__minimap){border:1px solid var(--cp-line);border-radius:7px;overflow:hidden}:global(.svelte-flow__controls){box-shadow:0 2px 6px var(--cp-shadow)}
  @container(max-width:600px){.legend{padding:7px 13px}.legend .boundary-key{display:none}}
</style>

