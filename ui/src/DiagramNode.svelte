<script>
  import { Handle, Position } from '@xyflow/svelte';
  import { KINDS } from './diagram-kinds.js';
  let { id, data, selected } = $props();
  const kind = $derived(KINDS[data.kind] ?? KINDS.other);
</script>

{#each [['l', Position.Left], ['t', Position.Top], ['r', Position.Right], ['b', Position.Bottom]] as [side, place]}
  <Handle id={`s-${side}`} type="source" position={place} isConnectable={false} />
  <Handle id={`t-${side}`} type="target" position={place} isConnectable={false} />
{/each}
<button type="button" class="diagram-node" class:chosen={selected} class:dim={data.dimmed} class:compact={data.compact}
  style:--kind={kind.color} style:width={`${data.width}px`} style:height={`${data.height}px`} aria-pressed={selected}
  aria-expanded={data.hasPopup ? selected : undefined} aria-haspopup={data.hasPopup ? 'dialog' : undefined}
  onclick={(event) => data.select(id, event.currentTarget)}>
  <span class="head">
    <span class="glyph" aria-hidden="true">{@html kind.icon}</span>
    <span class="kind">{data.kindLabel || (data.zh ? kind.zh : kind.en)}</span>
    {#if data.tag}<span class="tag">{data.tag}</span>{/if}
  </span>
  <strong>{data.label}</strong>
  {#if data.sublabel}<span class="sub">{data.sublabel}</span>{/if}
</button>

<style>
  .diagram-node{display:flex;flex-direction:column;justify-content:center;gap:3px;padding:9px 13px;text-align:left;border:1px solid color-mix(in srgb,var(--kind) 24%,var(--cp-line));border-radius:9px;color:var(--cp-fg);background:color-mix(in srgb,var(--kind) 4%,var(--cp-surface));box-shadow:0 1px 2px var(--cp-shadow);font-family:inherit;overflow:hidden;transition:border-color .16s ease,background-color .16s ease,opacity .18s ease,box-shadow .16s ease}
  .diagram-node::before{content:"";position:absolute;inset:0 auto 0 0;width:3px;background:var(--kind);opacity:.85}
  .diagram-node{position:relative;cursor:pointer}
  .head{display:flex;align-items:center;gap:5px;min-width:0;line-height:1.2}
  .glyph{display:inline-flex;width:13px;height:13px;flex:0 0 13px;color:var(--kind)}
  .glyph :global(svg){width:100%;height:100%}
  .kind{font-size:9.5px;font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:var(--cp-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .tag{margin-left:auto;flex:0 0 auto;padding:0 5px;border:1px solid var(--cp-line);border-radius:20px;color:var(--cp-muted);font-size:9px;line-height:1.5;white-space:nowrap;max-width:72px;overflow:hidden;text-overflow:ellipsis}
  strong{font-size:13.5px;font-weight:640;line-height:1.35;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .sub{font-size:11px;line-height:1.4;color:var(--cp-muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .compact strong{font-size:12.5px;-webkit-line-clamp:1}
  .compact .sub{font-size:10.5px;-webkit-line-clamp:1}
  .compact{gap:2px;padding:7px 11px}
  .diagram-node:hover{border-color:var(--cp-line-strong);box-shadow:0 3px 10px var(--cp-shadow)}
  .diagram-node.chosen{border-color:var(--kind);box-shadow:0 0 0 1px var(--kind),0 4px 14px var(--cp-shadow)}
  .diagram-node.chosen .kind{color:var(--cp-fg)}
  .diagram-node.dim{opacity:.3}
  .diagram-node.dim:hover,.diagram-node.dim:focus-visible{opacity:.72}
  button:focus-visible{outline:2px solid var(--cp-accent);outline-offset:2px}
</style>
