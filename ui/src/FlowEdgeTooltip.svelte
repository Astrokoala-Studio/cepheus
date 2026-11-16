<script>
  let {edge, point, width, height, words} = $props();
  let tooltipWidth=$state(0),tooltipHeight=$state(0);
  const left=$derived(Math.max(8,Math.min(point.x+12,width-tooltipWidth-8)));
  const top=$derived(Math.max(8,Math.min(point.y+12,height-tooltipHeight-8)));
</script>
<div class="edge-tooltip" role="tooltip" style:left={`${left}px`} style:top={`${top}px`}
  bind:clientWidth={tooltipWidth} bind:clientHeight={tooltipHeight}>
  <strong>{edge.sourceLabel} → {edge.targetLabel}</strong>
  <span>{edge.label || words.inspectConnection}</span>
</div>
<style>
  .edge-tooltip{position:absolute;z-index:12;display:flex;flex-direction:column;gap:3px;max-width:260px;padding:7px 10px;border:1px solid #bfd5c9;border-radius:6px;background:#fff;box-shadow:0 4px 15px #193e3020;color:#294237;font:11px/1.5 system-ui;pointer-events:none;overflow-wrap:anywhere}strong{font-weight:600}span{color:#648074}
</style>
