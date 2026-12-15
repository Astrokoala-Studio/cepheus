<script>
  import { BaseEdge, EdgeLabel, getSmoothStepPath } from '@xyflow/svelte';
  let { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, label, labelStyle, markerEnd, style, interactionWidth } = $props();
  // Each connection gets its own port on the side of the node it touches, so
  // sibling arrows between the same pair never collapse into a single stem.
  const ax = $derived(Number(data?.from?.x ?? sourceX)), ay = $derived(Number(data?.from?.y ?? sourceY));
  const bx = $derived(Number(data?.to?.x ?? targetX)), by = $derived(Number(data?.to?.y ?? targetY));
  const offset = $derived(Number(data?.offset) || 0);
  const smooth = $derived(getSmoothStepPath({sourceX: ax, sourceY: ay, targetX: bx, targetY: by, sourcePosition, targetPosition}));
  // A second connection between the same pair bows beside the first one instead
  // of covering it; a single connection keeps the orthogonal route.
  const arc = $derived.by(() => {
    const dx = bx - ax, dy = by - ay, length = Math.hypot(dx, dy) || 1;
    const cx = (ax + bx) / 2 + (-dy / length) * offset;
    const cy = (ay + by) / 2 + (dx / length) * offset;
    return { cx, cy };
  });
  const point = (t) => ({
    x: (1 - t) ** 2 * ax + 2 * (1 - t) * t * arc.cx + t ** 2 * bx,
    y: (1 - t) ** 2 * ay + 2 * (1 - t) * t * arc.cy + t ** 2 * by,
  });
  const path = $derived(offset ? `M ${ax},${ay} Q ${arc.cx},${arc.cy} ${bx},${by}` : smooth[0]);
  const anchor = $derived.by(() => {
    const base = offset ? point(Number(data?.labelAt) || .5) : { x: smooth[1], y: smooth[2] };
    return { x: base.x, y: base.y + (Number(data?.labelDy) || 0) };
  });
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

