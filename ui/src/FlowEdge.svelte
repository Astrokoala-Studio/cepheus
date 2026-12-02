<script>
  import { BaseEdge, EdgeLabel, getSmoothStepPath } from '@xyflow/svelte';
  import { flowEdgePath } from './flow-layout.js';
  let { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, label, labelStyle, markerEnd, style, interactionWidth } = $props();
  const smooth = $derived(getSmoothStepPath({sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition}));
  const path = $derived(data?.points ? flowEdgePath({x: sourceX, y: sourceY}, {x: targetX, y: targetY}, data.points) : smooth[0]);
</script>

<BaseEdge {id} {path} {markerEnd} {style} {interactionWidth} />
{#if label}
  <EdgeLabel x={data?.points ? data.x : smooth[1]} y={data?.points ? data.y : smooth[2]} style={labelStyle}>
    <button type="button" class="edge-label nodrag nopan" aria-label={data.ariaLabel} aria-pressed={data.chosen}
      onclick={(event)=>{event.stopPropagation();data.select?.(event.currentTarget);}}
      onpointerenter={(event)=>data.hover?.(event)} onpointerleave={()=>data.leave?.()}>{label}</button>
  </EdgeLabel>
{/if}

<style>
  .edge-label{display:block;border:0;padding:0;background:transparent;color:inherit;font:inherit;cursor:pointer}.edge-label:focus-visible{outline:2px solid var(--cp-accent);outline-offset:3px;border-radius:2px}
</style>
