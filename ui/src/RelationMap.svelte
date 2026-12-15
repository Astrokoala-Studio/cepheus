<script>
  import { onMount, tick } from 'svelte';
  import Value from './Value.svelte';
  import { SEMANTIC_CATEGORIES } from './relation-map-data.js';
  import { computeRelationLayout, computeGroupHulls, computeEdgeGeometry, computeBounds } from './relation-map-layout.js';

  let { state: view } = $props();
  const uid = $props.id();

  // Graph style mode: 'avatar' (图一: avatars + colored faction hulls) | 'minimal' (图二: degree-scaled dots + subtle polygon hulls)
  let manualStyle = $state(null);
  let groupsOpen = $state(false);
  let searchQuery = $state('');
  let searchOpen = $state(false);
  let full = $state(false);
  let canFullscreen = $state(false);

  // Filters & interactive hover/selection state
  let filterGroup = $state('');
  let filterCategory = $state('');
  let hoveredNodeId = $state(null);
  let hoveredEdgeId = $state(null);
  let selectedEdgeId = $state(null);

  // Stage & viewport
  let workspace;
  let stageEl = $state();
  let stageW = $state(920);
  let stageH = $state(580);
  let camera = $state({ x: 460, y: 290, zoom: 1 });
  let initializedFit = false;
  let lastGraphSig = '';

  // Positions & .cepv layout persistence
  let basePositions = $state.raw(new Map());
  let overrides = $state.raw({});
  let draftPositions = $state.raw({});
  let externalLayoutSig = '';
  let savingLayout = $state(false);
  let saveError = $state('');

  // Pointer drag state
  let panState = null;
  let dragNode = $state(null);

  const options = $derived(view.props.options ?? {});
  const zh = $derived(String(options.locale ?? document.documentElement.lang ?? 'en').startsWith('zh'));
  const styleMode = $derived(manualStyle ?? (options.style === 'minimal' || options.style === 'dots' ? 'minimal' : 'avatar'));
  const minimal = $derived(styleMode === 'minimal');
  const title = $derived(
    options.title
    || (view.props.scene?.views?.length === 1 && view.props.scene.presentation.title)
    || (zh ? '人物关系图' : 'Relation map')
  );
  const editable = $derived(typeof view.props.context?.updateLayout === 'function' && options.draggable !== false);

  const model = $derived(view.model);
  const nodeMap = $derived(new Map(model.items.map((item) => [item.id, item])));
  const groupColorMap = $derived(new Map(model.groups.map((g) => [g.id, g.color])));

  // Node degree for minimal-mode dot scaling
  const degreeMap = $derived.by(() => {
    const map = new Map();
    for (const edge of model.edges) {
      map.set(edge.source, (map.get(edge.source) ?? 0) + 1);
      map.set(edge.target, (map.get(edge.target) ?? 0) + 1);
    }
    return map;
  });

  const maxDegree = $derived(Math.max(1, ...degreeMap.values()));

  function radiusFor(id) {
    if (!minimal) return 28;
    const deg = degreeMap.get(id) ?? 0;
    const ratio = Math.sqrt(deg / maxDegree);
    return Math.round((4.2 + ratio * 5.3) * 10) / 10;
  }

  // Sync saved layout.positions from .cepv
  $effect(() => {
    const incoming = options.layout?.positions ?? {};
    const sig = JSON.stringify(incoming);
    if (sig !== externalLayoutSig) {
      externalLayoutSig = sig;
      overrides = incoming;
    }
  });

  // Recompute base layout when graph topology changes
  $effect(() => {
    const sig = JSON.stringify([
      model.items.map((i) => [i.id, i.groupId]),
      model.edges.map((e) => [e.source, e.target]),
    ]);
    if (sig !== lastGraphSig) {
      lastGraphSig = sig;
      basePositions = computeRelationLayout(model.items, model.edges, model.groups, overrides);
      initializedFit = false;
    }
  });

  const positions = $derived.by(() => {
    const merged = new Map();
    for (const item of model.items) {
      merged.set(item.id, draftPositions[item.id] ?? overrides[item.id] ?? basePositions.get(item.id) ?? { x: 0, y: 0 });
    }
    return merged;
  });

  const customCount = $derived(
    Object.keys({ ...overrides, ...draftPositions })
      .filter((id) => (Object.hasOwn(draftPositions, id) ? draftPositions[id] : overrides[id]) != null)
      .length
  );

  // Filtered nodes & edges
  const visibleNodeIds = $derived.by(() => {
    const ids = new Set();
    for (const item of model.items) {
      if (filterGroup && !item.groups.includes(filterGroup)) continue;
      ids.add(item.id);
    }
    if (filterCategory) {
      const catIds = new Set();
      for (const e of model.edges) {
        if (e.category === filterCategory && ids.has(e.source) && ids.has(e.target)) {
          catIds.add(e.source);
          catIds.add(e.target);
        }
      }
      return catIds;
    }
    return ids;
  });

  const visibleNodes = $derived(model.items.filter((item) => visibleNodeIds.has(item.id)));
  const visibleEdges = $derived(
    model.edges.filter((e) => {
      if (!visibleNodeIds.has(e.source) || !visibleNodeIds.has(e.target)) return false;
      if (filterCategory && e.category !== filterCategory) return false;
      return true;
    })
  );

  const hulls = $derived(
    computeGroupHulls(
      model.groups.map((g) => ({ ...g, members: g.members.filter((id) => visibleNodeIds.has(id)) })),
      positions,
      minimal ? 10 : 28,
      minimal ? 'minimal' : 'avatar'
    )
  );

  const edgeGeometries = $derived(
    visibleEdges
      .map((edge) => ({
        edge,
        geom: computeEdgeGeometry(
          edge,
          positions.get(edge.source),
          positions.get(edge.target),
          radiusFor(edge.source),
          radiusFor(edge.target),
          !minimal
        ),
      }))
      .filter((entry) => entry.geom != null)
  );

  const markerColors = $derived([...new Set(visibleEdges.map((e) => e.color))]);
  const colorToMarkerId = (color, dir) => `${uid}-${dir}-${color.replace(/[^a-z0-9]/gi, '')}`;

  // Selection & hover spotlight
  const selectedNodeId = $derived(view.selection?.id && nodeMap.has(view.selection.id) ? view.selection.id : null);
  const selectedNode = $derived(selectedNodeId ? nodeMap.get(selectedNodeId) : null);
  const selectedEdge = $derived(selectedEdgeId ? visibleEdges.find((e) => e.id === selectedEdgeId) ?? null : null);
  const hoveredEdge = $derived(hoveredEdgeId ? visibleEdges.find((e) => e.id === hoveredEdgeId) ?? null : null);

  // Active spotlight target: hovered edge > hovered node > selected edge > selected node
  const spotlight = $derived.by(() => {
    const edgeFocus = hoveredEdge ?? (!hoveredNodeId && selectedEdge ? selectedEdge : null);
    if (edgeFocus) {
      return {
        kind: 'edge',
        edgeId: edgeFocus.id,
        nodeIds: new Set([edgeFocus.source, edgeFocus.target]),
      };
    }
    const nodeFocus = hoveredNodeId ?? selectedNodeId;
    if (nodeFocus) {
      const neighbors = new Set([nodeFocus]);
      const edgeIds = new Set();
      for (const e of visibleEdges) {
        if (e.source === nodeFocus || e.target === nodeFocus) {
          neighbors.add(e.source);
          neighbors.add(e.target);
          edgeIds.add(e.id);
        }
      }
      return { kind: 'node', nodeId: nodeFocus, nodeIds: neighbors, edgeIds };
    }
    return null;
  });

  function isNodeDimmed(id) {
    return Boolean(spotlight && !spotlight.nodeIds.has(id));
  }

  function isEdgeHighlighted(edge) {
    if (!spotlight) return false;
    return spotlight.kind === 'edge' ? spotlight.edgeId === edge.id : spotlight.edgeIds.has(edge.id);
  }

  function isEdgeDimmed(edge) {
    return Boolean(spotlight && !isEdgeHighlighted(edge));
  }

  const selectedNodeRelations = $derived.by(() => {
    if (!selectedNode) return [];
    return model.edges
      .filter((e) => e.source === selectedNode.id || e.target === selectedNode.id)
      .map((e) => {
        const isSource = e.source === selectedNode.id;
        const otherId = isSource ? e.target : e.source;
        return { edge: e, otherId, other: nodeMap.get(otherId), dir: e.mutual ? '↔' : isSource ? '→' : '←' };
      });
  });

  const searchMatches = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return model.items.slice(0, 10);
    return model.items
      .filter((item) => `${item.label} ${item.subtitle} ${item.group}`.toLowerCase().includes(q))
      .slice(0, 12);
  });

  const activeCategories = $derived.by(() => {
    const counts = new Map();
    for (const e of model.edges) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
    return SEMANTIC_CATEGORIES.filter((c) => counts.has(c.id)).map((c) => ({ ...c, count: counts.get(c.id) }));
  });

  const hasFilters = $derived(Boolean(filterGroup || filterCategory));

  // Auto-fit once stage has dimensions
  $effect(() => {
    if (stageW > 100 && stageH > 100 && positions.size > 0 && !initializedFit) {
      initializedFit = true;
      fitView();
    }
  });

  function fitView() {
    const visPos = new Map();
    for (const node of visibleNodes) {
      const p = positions.get(node.id);
      if (p) visPos.set(node.id, p);
    }
    const b = computeBounds(visPos.size ? visPos : positions, minimal ? 85 : 105);
    const scale = Math.min(1.25, Math.max(0.25, Math.min(stageW / b.width, stageH / b.height)));
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    camera = { x: stageW / 2 - cx * scale, y: stageH / 2 - cy * scale, zoom: scale };
  }

  function centerOn(id) {
    const pos = positions.get(id);
    if (!pos) return;
    const z = Math.max(camera.zoom, 0.95);
    camera = { x: stageW / 2 - pos.x * z, y: stageH / 2 - pos.y * z, zoom: z };
  }

  function zoomBy(factor, cx = stageW / 2, cy = stageH / 2) {
    const nextZoom = Math.min(2.6, Math.max(0.22, camera.zoom * factor));
    const ratio = nextZoom / camera.zoom;
    camera = {
      x: cx - (cx - camera.x) * ratio,
      y: cy - (cy - camera.y) * ratio,
      zoom: nextZoom,
    };
  }

  function onWheel(e) {
    e.preventDefault();
    const rect = stageEl.getBoundingClientRect();
    zoomBy(e.deltaY < 0 ? 1.12 : 0.89, e.clientX - rect.left, e.clientY - rect.top);
  }

  function onStagePointerDown(e) {
    if (e.button !== 0 || e.target.closest?.('button,input,select,.rm-popover,.rm-groups-pop,.rm-search-wrap')) return;
    if (e.target.closest?.('.rm-node,.rm-edge-hit')) return;
    panState = { x: e.clientX, y: e.clientY, cx: camera.x, cy: camera.y, moved: false };
    stageEl.setPointerCapture(e.pointerId);
  }

  function onStagePointerMove(e) {
    if (dragNode) {
      const dx = (e.clientX - dragNode.startX) / camera.zoom;
      const dy = (e.clientY - dragNode.startY) / camera.zoom;
      if (!dragNode.moved && Math.hypot(e.clientX - dragNode.startX, e.clientY - dragNode.startY) > 4) {
        dragNode = { ...dragNode, moved: true };
        view.select(null);
        selectedEdgeId = null;
      }
      if (dragNode.moved) {
        draftPositions = {
          ...draftPositions,
          [dragNode.id]: {
            x: Math.round((dragNode.origX + dx) * 10) / 10,
            y: Math.round((dragNode.origY + dy) * 10) / 10,
          },
        };
      }
      return;
    }
    if (panState) {
      const dx = e.clientX - panState.x;
      const dy = e.clientY - panState.y;
      if (Math.hypot(dx, dy) > 3) panState.moved = true;
      camera = { ...camera, x: panState.cx + dx, y: panState.cy + dy };
    }
  }

  function onStagePointerUp() {
    if (dragNode) {
      const current = dragNode;
      dragNode = null;
      if (current.moved) {
        const saved = draftPositions[current.id];
        if (editable && saved) persistLayout({ positions: { [current.id]: saved } });
      } else {
        selectNode(current.id);
      }
      return;
    }
    if (panState) {
      const wasClick = !panState.moved;
      panState = null;
      if (wasClick) {
        view.select(null);
        selectedEdgeId = null;
        searchOpen = false;
        groupsOpen = false;
      }
    }
  }

  function onNodePointerDown(e, node) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const pos = positions.get(node.id) ?? { x: 0, y: 0 };
    dragNode = {
      id: node.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
      moved: false,
    };
    stageEl.setPointerCapture(e.pointerId);
  }

  function selectNode(id) {
    selectedEdgeId = null;
    view.select(id);
  }

  function selectEdge(edge) {
    view.select(null);
    selectedEdgeId = selectedEdgeId === edge.id ? null : edge.id;
  }

  async function persistLayout(patch) {
    if (!editable) return;
    savingLayout = true;
    saveError = '';
    try {
      await view.props.context.updateLayout(patch);
    } catch (err) {
      saveError = err?.message ?? (zh ? '布局保存失败' : 'Failed to save layout');
    } finally {
      savingLayout = false;
    }
  }

  function resetNodePosition(id) {
    const nextDraft = { ...draftPositions };
    delete nextDraft[id];
    draftPositions = nextDraft;
    if (editable) persistLayout({ positions: { [id]: null } });
  }

  function autoArrange() {
    draftPositions = {};
    overrides = {};
    basePositions = computeRelationLayout(model.items, model.edges, model.groups, {});
    if (editable) persistLayout({ clear: true });
    tick().then(() => fitView());
  }

  function switchStyle(next) {
    manualStyle = next;
    tick().then(() => fitView());
  }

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
    const onFs = () => { full = fullscreenTarget().matches(':fullscreen'); };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (searchOpen) searchOpen = false;
        else if (groupsOpen) groupsOpen = false;
        else if (selectedEdgeId) selectedEdgeId = null;
        else if (selectedNodeId) view.select(null);
      }
    };
    document.addEventListener('fullscreenchange', onFs);
    workspace.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      workspace.removeEventListener('keydown', onKey);
    };
  });
</script>

<section class="rm-work" class:minimal bind:this={workspace}>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex a11y_no_noninteractive_element_interactions -->
  <div
    class="rm-stage"
    class:minimal
    class:dragging={Boolean(dragNode?.moved)}
    bind:this={stageEl}
    bind:clientWidth={stageW}
    bind:clientHeight={stageH}
    role="region"
    aria-label={title}
    tabindex="0"
    onwheel={onWheel}
    onpointerdown={onStagePointerDown}
    onpointermove={onStagePointerMove}
    onpointerup={onStagePointerUp}
    onlostpointercapture={onStagePointerUp}
  >
    {#if !model.items.length}
      <div class="rm-empty">
        <p>{zh ? '当前查询没有匹配的角色节点' : 'No character nodes in this query'}</p>
      </div>
    {:else}
      <svg class="rm-svg" width={stageW} height={stageH}>
        <defs>
          {#each markerColors as color (color)}
            <marker id={colorToMarkerId(color, 'end')} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
              <path d="M 0 1 L 9 5 L 0 9 z" fill={color} />
            </marker>
            <marker id={colorToMarkerId(color, 'start')} viewBox="0 0 10 10" refX="2" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto">
              <path d="M 10 1 L 1 5 L 10 9 z" fill={color} />
            </marker>
          {/each}
        </defs>

        <g transform={`translate(${camera.x.toFixed(1)},${camera.y.toFixed(1)}) scale(${camera.zoom.toFixed(3)})`}>
          <!-- Layer 1: Group / Faction Hulls -->
          <g class="rm-layer-hulls">
            {#each hulls as hull (hull.id)}
              {#if minimal}
                <path
                  d={hull.path}
                  class="rm-hull-minimal"
                  class:active-hull={filterGroup === hull.id}
                />
              {:else}
                <path
                  d={hull.path}
                  fill={hull.color}
                  fill-opacity={filterGroup === hull.id ? 0.14 : 0.08}
                  stroke={hull.color}
                  stroke-opacity={filterGroup === hull.id ? 0.55 : 0.34}
                  stroke-width="1.5"
                />
              {/if}
            {/each}
          </g>

          <!-- Layer 2: Edges -->
          <g class="rm-layer-edges">
            {#each edgeGeometries as { edge, geom } (edge.id)}
              {@const highlighted = isEdgeHighlighted(edge)}
              {@const dimmed = isEdgeDimmed(edge)}
              {@const strokeColor = minimal
                ? (highlighted ? edge.color : (edge.category === 'neutral' ? 'var(--cp-muted)' : edge.color))
                : edge.color}
              <g
                class="rm-edge-hit"
                class:dimmed
                class:highlighted
                role="button"
                tabindex="0"
                aria-label={`${nodeMap.get(edge.source)?.label ?? edge.source} ${edge.mutual ? '↔' : '→'} ${nodeMap.get(edge.target)?.label ?? edge.target}${edge.label ? `: ${edge.label}` : ''}`}
                onpointerenter={() => { hoveredEdgeId = edge.id; }}
                onpointerleave={() => { if (hoveredEdgeId === edge.id) hoveredEdgeId = null; }}
                onclick={(e) => { e.stopPropagation(); selectEdge(edge); }}
                onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectEdge(edge); } }}
              >
                <path d={geom.path} fill="none" stroke="transparent" stroke-width="14" />
                <path
                  d={geom.path}
                  fill="none"
                  stroke={strokeColor}
                  stroke-opacity={minimal ? (highlighted ? 0.95 : (edge.category === 'neutral' ? 0.52 : 0.72)) : (highlighted ? 1 : 0.78)}
                  stroke-width={minimal ? (highlighted ? 2.1 : 1.15) : (highlighted ? 2.8 : 1.85)}
                  stroke-linecap="round"
                  marker-end={!minimal ? `url(#${colorToMarkerId(edge.color, 'end')})` : undefined}
                  marker-start={!minimal && edge.mutual ? `url(#${colorToMarkerId(edge.color, 'start')})` : undefined}
                />
              </g>
            {/each}
          </g>

          <!-- Layer 3: Faction Hull Titles (图一) -->
          {#if !minimal}
            <g class="rm-layer-hull-names">
              {#each hulls as hull (hull.id)}
                <text
                  x={hull.labelX}
                  y={hull.labelY}
                  text-anchor="middle"
                  fill={hull.color}
                  class="rm-hull-label"
                >{hull.label}</text>
              {/each}
            </g>
          {/if}

          <!-- Layer 4: Edge Labels (always shown with clean halo in 图一; revealed on hover/spotlight in 图二) -->
          <g class="rm-layer-edge-labels">
            {#each edgeGeometries as { edge, geom } (edge.id)}
              {@const highlighted = isEdgeHighlighted(edge)}
              {@const dimmed = isEdgeDimmed(edge)}
              {@const showLabel = edge.label && (!minimal || highlighted)}
              {#if showLabel}
                <g
                  class="rm-edge-hit"
                  class:dimmed
                  transform={`translate(${geom.labelX.toFixed(1)},${geom.labelY.toFixed(1)})`}
                  role="button"
                  tabindex="0"
                  aria-label={edge.label}
                  onpointerenter={() => { hoveredEdgeId = edge.id; }}
                  onpointerleave={() => { if (hoveredEdgeId === edge.id) hoveredEdgeId = null; }}
                  onclick={(e) => { e.stopPropagation(); selectEdge(edge); }}
                  onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectEdge(edge); } }}
                >
                  <text
                    y="3.5"
                    text-anchor="middle"
                    fill={edge.category === 'neutral' ? 'var(--cp-muted)' : edge.color}
                    class="rm-edge-label"
                    class:bold={highlighted}
                  >{edge.label}</text>
                </g>
              {/if}
            {/each}
          </g>

          <!-- Layer 5: Character Nodes -->
          <g class="rm-layer-nodes">
            {#each visibleNodes as node (node.id)}
              {@const pos = positions.get(node.id) ?? { x: 0, y: 0 }}
              {@const r = radiusFor(node.id)}
              {@const dimmed = isNodeDimmed(node.id)}
              {@const selected = selectedNodeId === node.id}
              {@const hovered = hoveredNodeId === node.id}
              {@const clipId = `${uid}-clip-${node.id.replace(/[^a-z0-9]/gi, '_')}`}
              {@const groupDots = node.groups.map((gid) => groupColorMap.get(gid)).filter(Boolean)}
              <g
                class="rm-node"
                class:dimmed
                class:selected
                class:hovered
                transform={`translate(${pos.x},${pos.y})`}
                role="button"
                tabindex="0"
                aria-label={node.label}
                onpointerdown={(e) => onNodePointerDown(e, node)}
                onpointerenter={() => { hoveredNodeId = node.id; }}
                onpointerleave={() => { if (hoveredNodeId === node.id) hoveredNodeId = null; }}
                onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectNode(node.id); } }}
              >
                {#if minimal}
                  <!-- 图二: Minimal degree-scaled dot -->
                  {#if hovered || selected}
                    <circle
                      r={r + 5.5}
                      fill="none"
                      stroke={selected ? 'var(--cp-accent-ink)' : 'var(--cp-fg)'}
                      stroke-opacity="0.32"
                      stroke-width="1.8"
                    />
                  {/if}
                  <circle
                    r={hovered ? r + 1.4 : r}
                    class="rm-dot-node"
                    class:selected
                  />
                  <text y={r + 15} text-anchor="middle" class="rm-dot-label" class:strong={hovered || selected}>
                    {node.label}
                  </text>
                {:else}
                  <!-- 图一: Avatar circle + name + subtitle + faction dots -->
                  {#if hovered || selected}
                    <circle
                      r={r + 5}
                      fill="none"
                      stroke={node.color}
                      stroke-width={selected ? 2.6 : 1.8}
                      stroke-opacity={selected ? 0.65 : 0.45}
                    />
                  {/if}
                  {#if node.avatar}
                    <defs>
                      <clipPath id={clipId}><circle {r} /></clipPath>
                    </defs>
                    <circle {r} fill={node.color} stroke="var(--cp-surface)" stroke-width="3" />
                    <image
                      href={node.avatar}
                      x={-r}
                      y={-r}
                      width={r * 2}
                      height={r * 2}
                      preserveAspectRatio="xMidYMid slice"
                      clip-path={`url(#${clipId})`}
                    />
                  {:else}
                    <circle {r} fill={node.color} stroke="var(--cp-surface)" stroke-width="3" />
                    <text y={Math.round(r * 0.16)} text-anchor="middle" fill="#ffffff" font-size={Math.round(r * 0.45)} class="rm-initials">{node.initials}</text>
                  {/if}

                  <text y={r + 15} text-anchor="middle" class="rm-node-label">{node.label}</text>
                  {#if node.subtitle}
                    <text y={r + 28} text-anchor="middle" class="rm-node-sub">{node.subtitle}</text>
                  {/if}
                  {#if groupDots.length}
                    {@const dotY = node.subtitle ? r + 37 : r + 24}
                    {@const startX = -((groupDots.length - 1) * 9) / 2}
                    {#each groupDots.slice(0, 4) as dotColor, i}
                      <circle cx={startX + i * 9} cy={dotY} r="3" fill={dotColor} stroke="var(--cp-bg)" stroke-width="1" />
                    {/each}
                  {/if}
                {/if}
              </g>
            {/each}
          </g>
        </g>
      </svg>
    {/if}

    <!-- Top-left: Minimal Title (in minimal mode) + Search Input -->
    <div class="rm-top-left">
      {#if minimal}
        <h2 class="rm-editorial-title">{title}</h2>
      {/if}
      <div class="rm-search-wrap">
        <input
          type="search"
          bind:value={searchQuery}
          onfocus={() => { searchOpen = true; }}
          placeholder={zh ? '搜索角色…' : 'Search characters…'}
          aria-label={zh ? '搜索角色' : 'Search characters'}
        />
        {#if searchOpen}
          <div class="rm-search-menu">
            {#each searchMatches as item (item.id)}
              <button
                type="button"
                onclick={() => {
                  searchOpen = false;
                  searchQuery = '';
                  selectNode(item.id);
                  centerOn(item.id);
                }}
              >
                <i class="rm-dot" style:background={minimal ? 'var(--cp-fg)' : item.color}></i>
                <span>{item.label}</span>
                {#if item.group}<small>{item.group}</small>{/if}
              </button>
            {:else}
              <div class="rm-search-empty">{zh ? '未找到角色' : 'No matches'}</div>
            {/each}
          </div>
        {/if}
      </div>
    </div>

    <!-- Top-right: 2-Graph Switcher (图一 / 图二) + Groups Filter + Fullscreen -->
    <div class="rm-top-right">
      <div class="rm-style-seg" role="group" aria-label={zh ? '图谱样式切换' : 'Graph style'}>
        <button type="button" aria-pressed={!minimal} onclick={() => switchStyle('avatar')}>
          {zh ? '头像阵营' : 'Avatars'}
        </button>
        <button type="button" aria-pressed={minimal} onclick={() => switchStyle('minimal')}>
          {zh ? '极简点图' : 'Minimal'}
        </button>
      </div>

      {#if hasFilters}
        <button type="button" class="rm-pill-btn accent" onclick={() => { filterGroup = ''; filterCategory = ''; }}>
          {zh ? '清除筛选' : 'Clear'} ×
        </button>
      {/if}

      {#if model.groups.length || activeCategories.length}
        <button type="button" class="rm-pill-btn" aria-expanded={groupsOpen} onclick={() => { groupsOpen = !groupsOpen; }}>
          {zh ? '分组' : 'Groups'}
        </button>
      {/if}

      {#if canFullscreen}
        <button
          type="button"
          class="rm-pill-icon"
          aria-label={full ? (zh ? '退出全屏' : 'Exit fullscreen') : (zh ? '全屏' : 'Fullscreen')}
          aria-pressed={full}
          onclick={toggleFullscreen}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d={full ? 'M3 7h4V3m6 0v4h4M3 13h4v4m6 0v-4h4' : 'M7 3H3v4m10-4h4v4M3 13v4h4m6 0h4v-4'} /></svg>
        </button>
      {/if}
    </div>

    {#if groupsOpen}
      <aside class="rm-groups-pop" aria-label={zh ? '分组与关系筛选' : 'Groups and relationship filters'}>
        {#if model.groups.length}
          <div class="rm-pop-sec">
            <h4>{zh ? '阵营 / 分组' : 'Groups'}</h4>
            <div class="rm-chips">
              {#each model.groups as g (g.id)}
                <button
                  type="button"
                  class="rm-chip"
                  class:active={filterGroup === g.id}
                  onclick={() => { filterGroup = filterGroup === g.id ? '' : g.id; }}
                >
                  <i class="rm-dot" style:background={g.color}></i>{g.label} <span>{g.members.length}</span>
                </button>
              {/each}
            </div>
          </div>
        {/if}
        {#if activeCategories.length}
          <div class="rm-pop-sec">
            <h4>{zh ? '关系类别' : 'Relationships'}</h4>
            <div class="rm-chips">
              {#each activeCategories as cat (cat.id)}
                <button
                  type="button"
                  class="rm-chip"
                  class:active={filterCategory === cat.id}
                  onclick={() => { filterCategory = filterCategory === cat.id ? '' : cat.id; }}
                >
                  <i class="rm-dot" style:background={cat.color}></i>{zh ? cat.zh : cat.en} <span>{cat.count}</span>
                </button>
              {/each}
            </div>
          </div>
        {/if}
      </aside>
    {/if}

    <!-- Floating Node Detail Card -->
    {#if selectedNode}
      {@const hasCustomPos = Boolean(draftPositions[selectedNode.id] ?? overrides[selectedNode.id])}
      <aside class="rm-popover" aria-label={zh ? '角色详情' : 'Character details'}>
        <div class="rm-pop-head">
          <div class="rm-pop-avatar" style:background={selectedNode.color}>
            {#if selectedNode.avatar}<img src={selectedNode.avatar} alt={selectedNode.label} />{:else}<span>{selectedNode.initials}</span>{/if}
          </div>
          <div class="rm-pop-title">
            <h3>{selectedNode.label}</h3>
            {#if selectedNode.subtitle}<p>{selectedNode.subtitle}</p>{/if}
          </div>
          <button type="button" class="rm-close-btn" aria-label={zh ? '关闭' : 'Close'} onclick={() => view.select(null)}>×</button>
        </div>

        {#if selectedNode.group || selectedNode.tags.length}
          <div class="rm-pop-tags">
            {#if selectedNode.group}<span class="rm-tag accent">{selectedNode.group}</span>{/if}
            {#each selectedNode.tags as tag}<span class="rm-tag">#{tag}</span>{/each}
          </div>
        {/if}

        {#if selectedNode.summary}
          <p class="rm-pop-summary">{selectedNode.summary}</p>
        {/if}

        {#if selectedNode.details.length}
          <dl class="rm-pop-dl">
            {#each selectedNode.details as detail}
              <dt>{detail.label}</dt>
              <dd><Value value={detail.raw} /></dd>
            {/each}
          </dl>
        {/if}

        {#if selectedNode.links.length}
          <div class="rm-pop-links">
            {#each selectedNode.links as url}<a href={url} target="_blank" rel="noopener noreferrer">{zh ? '来源' : 'Source'} ↗</a>{/each}
          </div>
        {/if}

        {#if selectedNodeRelations.length}
          <div class="rm-pop-rels">
            <h4>{zh ? '直接关系' : 'Connections'} ({selectedNodeRelations.length})</h4>
            {#each selectedNodeRelations.slice(0, 8) as rel (rel.edge.id)}
              <button type="button" class="rm-pop-rel-btn" onclick={() => { selectNode(rel.otherId); centerOn(rel.otherId); }}>
                <span class="rm-dir" style:color={rel.edge.color}>{rel.dir}</span>
                <span class="rm-rel-target">{rel.other?.label ?? rel.otherId}</span>
                {#if rel.edge.label}<small style:color={rel.edge.color}>{rel.edge.label}</small>{/if}
              </button>
            {/each}
          </div>
        {/if}

        {#if editable && hasCustomPos}
          <div class="rm-pop-foot">
            <button type="button" class="rm-mini-btn" onclick={() => resetNodePosition(selectedNode.id)}>
              {zh ? '重置此节点位置' : 'Reset position'}
            </button>
          </div>
        {/if}
      </aside>
    {/if}

    <!-- Floating Edge Detail Card -->
    {#if selectedEdge}
      {@const src = nodeMap.get(selectedEdge.source)}
      {@const tgt = nodeMap.get(selectedEdge.target)}
      <aside class="rm-popover" aria-label={zh ? '关系详情' : 'Relationship details'}>
        <div class="rm-pop-head">
          <div class="rm-pop-title">
            <div class="rm-edge-endpoints">
              <button type="button" class="rm-ep-link" onclick={() => { selectNode(selectedEdge.source); centerOn(selectedEdge.source); }}>{src?.label ?? selectedEdge.source}</button>
              <span class="rm-dir" style:color={selectedEdge.color}>{selectedEdge.mutual ? '↔' : '→'}</span>
              <button type="button" class="rm-ep-link" onclick={() => { selectNode(selectedEdge.target); centerOn(selectedEdge.target); }}>{tgt?.label ?? selectedEdge.target}</button>
            </div>
            {#if selectedEdge.label}
              <span class="rm-edge-pill" style:border-color={selectedEdge.color} style:color={selectedEdge.color}>{selectedEdge.label}</span>
            {/if}
          </div>
          <button type="button" class="rm-close-btn" aria-label={zh ? '关闭' : 'Close'} onclick={() => { selectedEdgeId = null; }}>×</button>
        </div>
        {#if selectedEdge.summary}<p class="rm-pop-summary">{selectedEdge.summary}</p>{/if}
        {#if selectedEdge.details.length}
          <dl class="rm-pop-dl">
            {#each selectedEdge.details as detail}
              <dt>{detail.label}</dt>
              <dd><Value value={detail.raw} /></dd>
            {/each}
          </dl>
        {/if}
        {#if selectedEdge.links.length}
          <div class="rm-pop-links">
            {#each selectedEdge.links as url}<a href={url} target="_blank" rel="noopener noreferrer">{zh ? '来源' : 'Source'} ↗</a>{/each}
          </div>
        {/if}
      </aside>
    {/if}

    <!-- Bottom-left status -->
    <div class="rm-bottom-left">
      <span class="rm-count-pill">
        {visibleNodes.length} {zh ? '角色' : 'characters'} · {visibleEdges.length} {zh ? '关系' : 'relationships'}
        {#if model.omitted} · {model.omitted} {zh ? '未载入' : 'omitted'}{/if}
      </span>
      {#if savingLayout || saveError}
        <span class="rm-count-pill" class:err={Boolean(saveError)}>
          {saveError || (zh ? '保存位置中…' : 'Saving…')}
        </span>
      {/if}
    </div>

    <!-- Bottom-right Zoom & Arrange Controls -->
    <div class="rm-bottom-right">
      <div class="rm-zoom-bar">
        <button type="button" class="rm-z-btn" aria-label={zh ? '缩小' : 'Zoom out'} onclick={() => zoomBy(0.82)}>−</button>
        <button type="button" class="rm-z-pct" aria-label={zh ? '适应画布' : 'Fit view'} onclick={fitView}>{Math.round(camera.zoom * 100)}%</button>
        <button type="button" class="rm-z-btn" aria-label={zh ? '放大' : 'Zoom in'} onclick={() => zoomBy(1.22)}>+</button>
        <span class="rm-sep"></span>
        <button type="button" class="rm-mini-btn" onclick={autoArrange}>
          {customCount ? (zh ? '重置布局' : 'Reset') : (zh ? '重排' : 'Arrange')}
        </button>
      </div>
    </div>
  </div>
</section>

<style>
  .rm-work{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--cp-bg);color:var(--cp-fg);overflow:hidden}
  .rm-work:fullscreen{width:100%;height:100%}
  .rm-stage{position:relative;flex:1 1 auto;min-height:0;min-width:0;overflow:hidden;cursor:grab;user-select:none;background-color:var(--cp-bg);background-image:radial-gradient(circle,color-mix(in srgb,var(--cp-line-strong) 62%,transparent) 1px,transparent 1px);background-size:24px 24px}
  .rm-stage.minimal{background-image:none}
  .rm-stage.dragging{cursor:grabbing}
  .rm-svg{display:block;width:100%;height:100%}
  .rm-empty{position:absolute;inset:0;display:grid;place-items:center;color:var(--cp-muted);font-size:14px}

  /* Hulls */
  .rm-hull-minimal{fill:var(--cp-fg);fill-opacity:.035;stroke:var(--cp-fg);stroke-opacity:.045;stroke-width:16;stroke-linejoin:round;transition:fill-opacity .15s,stroke-opacity .15s}
  .rm-hull-minimal.active-hull{fill-opacity:.07;stroke-opacity:.11}
  .rm-hull-label{font-size:12px;font-weight:650;letter-spacing:.01em;pointer-events:none;opacity:.88;paint-order:stroke;stroke:var(--cp-bg);stroke-width:4px;stroke-linejoin:round}

  /* Edges */
  .rm-edge-hit{cursor:pointer;transition:opacity .15s}
  .rm-edge-label{font-size:10.8px;font-weight:520;pointer-events:none;paint-order:stroke;stroke:var(--cp-bg);stroke-width:4.5px;stroke-linejoin:round}
  .rm-edge-label.bold{font-weight:650;font-size:11.5px}

  /* Nodes */
  .rm-node{cursor:pointer;transition:opacity .15s}
  .rm-node.dimmed,.rm-edge-hit.dimmed{opacity:.14}
  .rm-initials{font-weight:680;pointer-events:none}
  .rm-node-label{fill:var(--cp-fg);font-size:12px;font-weight:630;pointer-events:none;paint-order:stroke;stroke:var(--cp-bg);stroke-width:4px;stroke-linejoin:round}
  .rm-node-sub{fill:var(--cp-muted);font-size:10px;pointer-events:none;paint-order:stroke;stroke:var(--cp-bg);stroke-width:3.5px;stroke-linejoin:round}

  /* Minimal dot nodes (图二) */
  .rm-dot-node{fill:var(--cp-fg);stroke:var(--cp-bg);stroke-width:1.8;transition:r .12s ease}
  .rm-dot-node.selected{fill:var(--cp-accent-ink)}
  .rm-dot-label{fill:var(--cp-fg);font-size:11.5px;font-weight:500;pointer-events:none;paint-order:stroke;stroke:var(--cp-bg);stroke-width:4px;stroke-linejoin:round}
  .rm-dot-label.strong{font-weight:680}

  /* Top-left search & minimal editorial title */
  .rm-top-left{position:absolute;top:14px;left:14px;display:flex;align-items:center;gap:12px;z-index:3;max-width:calc(100% - 260px)}
  .rm-editorial-title{margin:0;font-family:Georgia,"Times New Roman",serif;font-style:italic;font-weight:500;font-size:clamp(18px,2cqw,24px);letter-spacing:-.01em;color:var(--cp-fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .rm-search-wrap{position:relative}
  .rm-search-wrap input{width:min(190px,42cqw);height:32px;padding:0 11px;border:1px solid var(--cp-line);border-radius:8px;background:color-mix(in srgb,var(--cp-surface) 94%,transparent);color:var(--cp-fg);font-size:12px;box-shadow:0 2px 8px color-mix(in srgb,var(--cp-shadow) 38%,transparent)}
  .rm-search-menu{position:absolute;top:38px;left:0;width:230px;max-height:250px;overflow:auto;border:1px solid var(--cp-line-strong);border-radius:10px;background:var(--cp-surface);box-shadow:0 10px 26px var(--cp-shadow);padding:4px;display:flex;flex-direction:column}
  .rm-search-menu button{display:flex;align-items:center;gap:8px;padding:7px 9px;border:0;border-radius:6px;background:transparent;color:var(--cp-fg);font-size:12.5px;text-align:left;cursor:pointer}
  .rm-search-menu button:hover{background:var(--cp-hover)}
  .rm-search-menu small{margin-left:auto;color:var(--cp-muted);font-size:11px}
  .rm-search-empty{padding:10px;color:var(--cp-muted);font-size:12px;text-align:center}

  /* Top-right controls */
  .rm-top-right{position:absolute;top:14px;right:14px;display:flex;align-items:center;gap:7px;z-index:3}
  .rm-style-seg{display:inline-flex;padding:2px;border:1px solid var(--cp-line);border-radius:9px;background:color-mix(in srgb,var(--cp-surface) 94%,transparent);box-shadow:0 2px 8px color-mix(in srgb,var(--cp-shadow) 38%,transparent)}
  .rm-style-seg button{border:0;background:transparent;color:var(--cp-muted);padding:4px 10px;border-radius:6px;font-size:12px;font-weight:560;cursor:pointer;white-space:nowrap}
  .rm-style-seg button[aria-pressed=true]{background:var(--cp-selected);color:var(--cp-accent-ink)}
  .rm-pill-btn{height:30px;padding:0 11px;border:1px solid var(--cp-line);border-radius:8px;background:color-mix(in srgb,var(--cp-surface) 94%,transparent);color:var(--cp-fg);font-size:12px;font-weight:550;cursor:pointer;box-shadow:0 2px 8px color-mix(in srgb,var(--cp-shadow) 38%,transparent)}
  .rm-pill-btn.accent{border-color:var(--cp-accent);background:var(--cp-selected);color:var(--cp-accent-ink)}
  .rm-pill-icon{display:grid;place-items:center;width:30px;height:30px;border:1px solid var(--cp-line);border-radius:8px;background:color-mix(in srgb,var(--cp-surface) 94%,transparent);color:var(--cp-muted);cursor:pointer;box-shadow:0 2px 8px color-mix(in srgb,var(--cp-shadow) 38%,transparent)}
  .rm-pill-icon:hover{color:var(--cp-fg)}
  .rm-pill-icon svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}

  /* Groups popover */
  .rm-groups-pop{position:absolute;top:50px;right:14px;width:min(216px,calc(100% - 28px));max-height:calc(100% - 110px);overflow:auto;padding:10px 11px;border:1px solid var(--cp-line-strong);border-radius:10px;background:color-mix(in srgb,var(--cp-surface) 96%,transparent);backdrop-filter:blur(8px);box-shadow:0 8px 22px var(--cp-shadow);z-index:4;display:flex;flex-direction:column;gap:9px}
  .rm-pop-sec h4{margin:0 0 5px;font-size:10.5px;color:var(--cp-muted);text-transform:uppercase;letter-spacing:.04em}
  .rm-chips{display:flex;flex-wrap:wrap;gap:4px}
  .rm-chip{display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border:1px solid var(--cp-line);border-radius:999px;background:var(--cp-bg);color:var(--cp-fg);font-size:11px;cursor:pointer}
  .rm-chip span{color:var(--cp-muted);font-size:10px}
  .rm-chip.active{border-color:var(--cp-accent);background:var(--cp-selected);color:var(--cp-accent-ink)}
  .rm-dot{width:7px;height:7px;border-radius:50%;flex:none;display:inline-block}

  /* Floating contextual card (minimal) */
  .rm-popover{position:absolute;top:54px;left:14px;width:min(228px,calc(100% - 28px));max-height:calc(100% - 110px);overflow:auto;padding:11px 12px;border:1px solid var(--cp-line-strong);border-radius:10px;background:color-mix(in srgb,var(--cp-surface) 96%,transparent);backdrop-filter:blur(8px);box-shadow:0 8px 24px var(--cp-shadow);z-index:4;display:flex;flex-direction:column;gap:8px}
  .rm-pop-head{display:flex;align-items:center;gap:8px}
  .rm-pop-avatar{width:30px;height:30px;border-radius:50%;flex:none;display:grid;place-items:center;color:#fff;font-weight:650;font-size:11.5px;overflow:hidden}
  .rm-pop-avatar img{width:100%;height:100%;object-fit:cover}
  .rm-pop-title{flex:1;min-width:0}
  .rm-pop-title h3{margin:0;font-size:13.5px;font-weight:650;line-height:1.25}
  .rm-pop-title p{margin:1px 0 0;font-size:11px;color:var(--cp-muted)}
  .rm-close-btn{width:22px;height:22px;border:0;border-radius:5px;background:transparent;color:var(--cp-muted);font-size:15px;cursor:pointer;flex:none}
  .rm-close-btn:hover{background:var(--cp-hover);color:var(--cp-fg)}
  .rm-pop-tags{display:flex;flex-wrap:wrap;gap:4px}
  .rm-tag{padding:1px 6px;border-radius:999px;border:1px solid var(--cp-line);background:var(--cp-bg);font-size:10.5px;color:var(--cp-muted)}
  .rm-tag.accent{border-color:var(--cp-accent);background:var(--cp-selected);color:var(--cp-accent-ink)}
  .rm-pop-summary{margin:0;font-size:11.5px;line-height:1.5;white-space:pre-line}
  .rm-pop-dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:4px 8px;font-size:11.5px;border-top:1px solid var(--cp-line-soft);padding-top:6px}
  .rm-pop-dl dt{color:var(--cp-muted);font-weight:550}
  .rm-pop-dl dd{margin:0;overflow-wrap:anywhere}
  .rm-pop-links{display:flex;gap:8px;font-size:11px}
  .rm-pop-links a{color:var(--cp-accent-ink)}
  .rm-pop-rels{border-top:1px solid var(--cp-line-soft);padding-top:6px;display:flex;flex-direction:column;gap:3px}
  .rm-pop-rels h4{margin:0 0 2px;font-size:10.5px;color:var(--cp-muted)}
  .rm-pop-rel-btn{display:flex;align-items:center;gap:5px;padding:4px 6px;border:1px solid var(--cp-line-soft);border-radius:6px;background:var(--cp-bg);color:var(--cp-fg);font-size:11.5px;text-align:left;cursor:pointer}
  .rm-pop-rel-btn:hover{border-color:var(--cp-accent)}
  .rm-dir{font-family:var(--mono);font-weight:700;font-size:11px}
  .rm-rel-target{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .rm-pop-foot{display:flex;gap:6px;padding-top:2px}
  .rm-edge-endpoints{display:flex;align-items:center;gap:5px;flex-wrap:wrap;font-size:12.5px;font-weight:620;margin-bottom:4px}
  .rm-ep-link{border:0;background:transparent;color:var(--cp-fg);font:inherit;padding:0;cursor:pointer;text-decoration:underline;text-underline-offset:3px}
  .rm-ep-link:hover{color:var(--cp-accent-ink)}
  .rm-edge-pill{display:inline-block;padding:1px 7px;border-radius:999px;border:1px solid;font-size:11px;font-weight:580}

  /* Bottom overlays */
  .rm-bottom-left{position:absolute;bottom:14px;left:14px;display:flex;gap:6px;z-index:3;pointer-events:none}
  .rm-count-pill{padding:5px 10px;border:1px solid var(--cp-line);border-radius:999px;background:color-mix(in srgb,var(--cp-surface) 92%,transparent);font-size:11px;color:var(--cp-muted)}
  .rm-count-pill.err{border-color:var(--cp-warning-ink);color:var(--cp-warning-ink)}
  .rm-bottom-right{position:absolute;bottom:14px;right:14px;z-index:3}
  .rm-zoom-bar{display:flex;align-items:center;gap:2px;padding:2px 4px;border:1px solid var(--cp-line);border-radius:8px;background:color-mix(in srgb,var(--cp-surface) 94%,transparent);box-shadow:0 2px 8px color-mix(in srgb,var(--cp-shadow) 38%,transparent)}
  .rm-z-btn{width:26px;height:26px;border:0;border-radius:5px;background:transparent;color:var(--cp-muted);font-size:16px;cursor:pointer}
  .rm-z-btn:hover,.rm-z-pct:hover{background:var(--cp-hover);color:var(--cp-fg)}
  .rm-z-pct{border:0;background:transparent;color:var(--cp-fg);font:11px var(--mono);min-width:42px;height:26px;border-radius:5px;cursor:pointer}
  .rm-sep{width:1px;height:14px;background:var(--cp-line);margin:0 3px}
  .rm-mini-btn{height:24px;padding:0 8px;border:1px solid var(--cp-line);border-radius:6px;background:var(--cp-bg);color:var(--cp-fg);font-size:11.5px;font-weight:540;cursor:pointer}
  .rm-mini-btn:hover{border-color:var(--cp-accent);color:var(--cp-accent-ink)}

  @container(max-width:620px){
    .rm-editorial-title{display:none}
    .rm-search-wrap input{width:130px}
    .rm-bottom-left{display:none}
  }
</style>
