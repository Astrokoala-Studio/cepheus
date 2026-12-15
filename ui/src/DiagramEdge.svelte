<script>
  import { BaseEdge, EdgeLabel } from '@xyflow/svelte';
  import { routeCorners, pointAlong } from './diagram-layout.js';
  let { id, sourceX, sourceY, targetX, targetY, data, label, labelStyle, markerEnd, style, interactionWidth } = $props();
  // Each connection gets its own port on the side of the node it touches, so
  // sibling arrows never collapse into a single stem at the border.
  const from = $derived(data?.from ?? { x: sourceX, y: sourceY });
  const to = $derived(data?.to ?? { x: targetX, y: targetY });
  const lane = $derived(Number(data?.lane) || 0);
  const offset = $derived(Number(data?.offset) || 0);
  const corners = $derived(routeCorners(from, to, data?.fromSide ?? 'r', lane));
  const rounded = (points) => {
    const radius = 9;
    let path = `M ${points[0][0]},${points[0][1]}`;
    for (let index = 1; index < points.length - 1; index++) {
      const [px, py] = points[index - 1], [cx, cy] = points[index], [nx, ny] = points[index + 1];
      const first = Math.hypot(cx - px, cy - py), second = Math.hypot(nx - cx, ny - cy);
      if (!first || !second) { path += ` L ${cx},${cy}`; continue; }
      const pull = Math.min(radius, first / 2, second / 2);
      path += ` L ${cx - ((cx - px) / first) * pull},${cy - ((cy - py) / first) * pull}`
        + ` Q ${cx},${cy} ${cx + ((nx - cx) / second) * pull},${cy + ((ny - cy) / second) * pull}`;
    }
    const last = points[points.length - 1];
    return `${path} L ${last[0]},${last[1]}`;
  };
  // A second line between the same pair bows beside the first instead of
  // covering it.
  const arc = $derived.by(() => {
    const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy) || 1;
    return { cx: (from.x + to.x) / 2 + (-dy / length) * offset, cy: (from.y + to.y) / 2 + (dx / length) * offset };
  });
  const point = (t) => ({
    x: (1 - t) ** 2 * from.x + 2 * (1 - t) * t * arc.cx + t ** 2 * to.x,
    y: (1 - t) ** 2 * from.y + 2 * (1 - t) * t * arc.cy + t ** 2 * to.y,
  });
  const at = $derived(Number(data?.labelAt) || .5);
  const path = $derived(offset ? `M ${from.x},${from.y} Q ${arc.cx},${arc.cy} ${to.x},${to.y}` : rounded(corners));
  const anchor = $derived(offset ? point(at) : pointAlong(corners, at));
</script>

<BaseEdge {id} {path} {markerEnd} {style} {interactionWidth} />
{#if label}
  <EdgeLabel x={anchor.x} y={anchor.y} style={labelStyle}>
    <button type="button" class="edge-label nodrag nopan" aria-label={data.ariaLabel} aria-pressed={data.chosen}
      onclick={(event)=>{event.stopPropagation();data.select?.(event.currentTarget);}}
      onpointerenter={(event)=>data.hover?.(event)} onpointerleave={()=>data.leave?.()}>{label}</button>
  </EdgeLabel>
{/if}

<style>
  .edge-label{display:block;border:0;padding:0;background:transparent;color:inherit;font:inherit;cursor:pointer}.edge-label:focus-visible{outline:2px solid var(--cp-accent);outline-offset:3px;border-radius:2px}
</style>