<script>
  import { Handle, Position } from '@xyflow/svelte';
  let { id, data, selected } = $props();
  let card;
  const tooltipId = $derived(`position-tip-${encodeURIComponent(id)}`);
  const hasPopup = $derived(Boolean(data.editable || data.custom || data.summary || data.details.length || data.links.length));
</script>

<Handle type="target" position={data.direction === 'LR' ? Position.Left : Position.Top} isConnectable={false} />
<button bind:this={card} class:chosen={selected} class:compact={data.compact} class:nodrag={!data.editable} class:movable={data.editable} class:fork={data.exits > 1} class:terminal={data.exits === 0} class="node-card" aria-pressed={selected}
  aria-expanded={hasPopup ? selected : undefined} aria-haspopup={hasPopup ? 'dialog' : undefined} onclick={(event) => data.select(id,event.currentTarget)}>
  <span class="category">{data.group || data.type}{#if data.exits > 1}<span class="split">⑂ {data.exits}</span>{/if}</span>
  <strong>{data.label}</strong>
  {#if data.summary}<span class="summary">{data.summary}</span>{/if}
</button>
{#if data.custom}
  <span class="position-control nodrag nopan">
    {#if data.clearPosition}
      <button type="button" class="position-mark nodrag nopan" disabled={data.positionBusy}
        aria-label={data.clearPositionLabel} aria-describedby={tooltipId}
        onpointerdown={(event) => event.stopPropagation()}
        onclick={(event) => { event.stopPropagation(); data.clearPosition(id); card?.focus({preventScroll:true}); }}>
        <span aria-hidden="true">◆</span>
      </button>
      <span class="position-tooltip" role="tooltip" id={tooltipId}>{data.clearPositionLabel}</span>
    {:else}
      <span class="position-mark readonly" aria-label={data.customPositionLabel}>◆</span>
    {/if}
  </span>
{/if}
<Handle type="source" position={data.direction === 'LR' ? Position.Right : Position.Bottom} isConnectable={false} />

<style>
  .node-card{display:flex;flex-direction:column;justify-content:center;gap:6px;width:260px;height:128px;text-align:left;padding:15px 19px;border:1px solid var(--cp-line);border-radius:8px;color:var(--cp-fg);background:var(--cp-surface);box-shadow:0 3px 9px var(--cp-shadow);font-family:inherit;cursor:pointer;overflow:hidden}
  .node-card.fork{background:var(--cp-warning-soft);border-color:var(--cp-warning);box-shadow:inset 3px 0 var(--cp-warning),0 3px 9px var(--cp-shadow)}
  .node-card.terminal{border-radius:40px;background:var(--cp-panel);color:var(--cp-fg)}.terminal .category,.terminal .summary{color:var(--cp-muted)}
  .split{color:var(--cp-muted);margin-left:8px;font:600 12px monospace}
  .node-card{transition:border-color .18s ease,background .18s ease,box-shadow .18s ease;animation:node-in .3s ease-out}
  .node-card.movable{cursor:grab}.node-card.movable:active{cursor:grabbing}
  .position-control{position:absolute;right:1px;top:0;z-index:4;display:block;width:20px;height:20px}
  .position-mark{display:grid;place-items:center;width:20px;height:20px;border:0;border-radius:5px;padding:0;background:transparent;color:var(--cp-muted);font:8px system-ui;cursor:pointer;transition:background-color .12s,color .12s}.position-mark:hover,.position-mark:focus-visible{background:var(--cp-hover);color:var(--cp-accent-ink)}.position-mark:disabled{opacity:.5;cursor:default}.position-mark.readonly{pointer-events:none}
  .position-tooltip{position:absolute;right:0;top:24px;z-index:5;width:max-content;max-width:220px;padding:4px 7px;border-radius:4px;background:var(--cp-panel);color:var(--cp-fg);font:11px/1.4 system-ui;white-space:nowrap;box-shadow:0 2px 6px var(--cp-shadow);pointer-events:none;visibility:hidden;opacity:0}
  .position-mark:hover+.position-tooltip,.position-mark:focus-visible+.position-tooltip{visibility:visible;opacity:1}
  .node-card:hover{border-color:var(--cp-line-strong);box-shadow:0 4px 14px var(--cp-shadow)}.node-card.chosen{outline:2px solid var(--cp-accent);outline-offset:3px}
  @keyframes node-in{from{opacity:0}to{opacity:1}}
  strong{font-size:15px;line-height:1.45;font-weight:650;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .category{font-size:10px;letter-spacing:.08em;color:var(--cp-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.summary{font-size:12px;line-height:1.55;color:var(--cp-muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  button:focus-visible{outline:3px solid var(--cp-accent);outline-offset:4px}
  .node-card.compact{width:184px;height:56px;padding:7px 12px;gap:0}.compact strong{font-size:14px}.compact .summary{display:none}.compact .category{font-size:9px}.category:empty{display:none}
</style>
