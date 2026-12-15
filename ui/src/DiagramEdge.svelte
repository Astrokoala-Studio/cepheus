<script>
  import { BaseEdge, EdgeLabel, getSmoothStepPath } from '@xyflow/svelte';
  let { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, label, labelStyle, markerEnd, style, interactionWidth } = $props();
  const offset = $derived(Number(data?.offset) || 0);
  const smooth = $derived(getSmoothStepPath({sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition}));
  // A second connection between the same pair bows beside the first one instead
  // of covering it; a single connection keeps the orthogonal route.
  const arc = $derived.by(() => {
    const dx = targetX - sourceX, dy = targetY - sourceY, length = Math.hypot(dx, dy) || 1;
    const cx = (sourceX + targetX) / 2 + (-dy / length) * offset;
    const cy = (sourceY + targetY) / 2 + (dx / length) * offset;
    return { cx, cy };
  });
  const point = (t) => ({
    x: (1 - t) ** 2 * sourceX + 2 * (1 - t) * t * arc.cx + t ** 2 * targetX,
    y: (1 - t) ** 2 * sourceY + 2 * (1 - t) * t * arc.cy + t ** 2 * targetY,
  });
  const path = $derived(offset ? `M ${sourceX},${sourceY} Q ${arc.cx},${arc.cy} ${targetX},${targetY}` : smooth[0]);
  const anchor = $derived(offset ? point(Number(data?.labelAt) || .5) : { x: smooth[1], y: smooth[2] });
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

