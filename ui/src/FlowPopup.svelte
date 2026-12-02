<script>
  import { fade } from 'svelte/transition';
  import Value from './Value.svelte';
  let { item, anchor, width, height, words, animated, close, position, custom, saving, unsaved, resetPosition } = $props();
  let popupHeight = $state(0);
  const popupWidth = $derived(Math.min(320, Math.max(120, width - 16)));
  const left = $derived(Math.max(8, Math.min(anchor.x, width - popupWidth - 8)));
  const top = $derived(anchor.y + anchor.height + popupHeight + 12 <= height - 8
    ? anchor.y + anchor.height + 12
    : Math.max(8, Math.min(anchor.y - popupHeight - 12, height - popupHeight - 8)));
</script>

<div class="node-popup nodrag nopan nowheel" role="dialog" tabindex="-1" aria-label={`${item.label} · ${words.details}`}
  style:left={`${left}px`} style:top={`${top}px`} style:width={`${popupWidth}px`} style:max-height={`${Math.max(40, height - 16)}px`}
  bind:clientHeight={popupHeight} transition:fade|global={{duration:animated ? 140 : 0}}>
  <header><strong>{item.label}</strong><button type="button" aria-label={words.close} onclick={close}>×</button></header>
  <div class="body">
    {#if item.group}<p class="group">{item.group}</p>{/if}
    {#if item.summary}<p class="summary">{item.summary}</p>{/if}
    {#if (item.type && item.type !== item.group) || item.details.length}<dl>{#if item.type && item.type !== item.group}<dt>{words.type}</dt><dd>{item.type}</dd>{/if}{#each item.details as detail}<dt>{detail.label}</dt><dd><Value value={detail.raw} /></dd>{/each}</dl>{/if}
    {#if item.links.length}<div class="sources">{#each item.links as url}<a href={url} target="_blank" rel="noopener noreferrer">{words.source} ↗</a>{/each}</div>{/if}
    {#if position && (resetPosition || custom)}
      <div class="position-info">
        <span>{custom ? (unsaved ? words.unsaved : words.customPosition) : words.automaticPosition}</span>
        {#if custom}<code>x {Math.round(position.x)} · y {Math.round(position.y)}</code>{/if}
        {#if custom && resetPosition}<button disabled={saving} onclick={resetPosition}>{words.resetPosition}</button>{/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .node-popup{position:absolute;z-index:10;display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--cp-line);border-radius:9px;background:var(--cp-surface);box-shadow:0 8px 28px var(--cp-shadow);color:var(--cp-fg);font-size:12px;line-height:1.65}
  header{display:flex;align-items:flex-start;gap:12px;padding:10px 12px;border-bottom:1px solid var(--cp-line)}strong{font-size:14px;font-weight:650;overflow-wrap:anywhere}
  header button{flex:0 0 24px;margin:-2px -3px -2px auto;width:24px;height:24px;display:grid;place-items:center;border:0;border-radius:4px;background:none;color:var(--cp-muted);font:18px system-ui;cursor:pointer;transition:background-color .15s,color .15s}header button:hover{background:var(--cp-hover);color:var(--cp-accent-ink)}
  .body{padding:10px 12px;overflow:auto;min-height:0;overscroll-behavior:contain}.summary{margin:0;white-space:pre-line;overflow-wrap:anywhere}.group{margin:0 0 5px;font-size:10px;color:var(--cp-muted)}
  dl{display:grid;grid-template-columns:minmax(45px,auto) 1fr;gap:5px 12px;margin:10px 0 0;padding-top:9px;border-top:1px solid var(--cp-line)}dt{color:var(--cp-muted)}dd{margin:0;white-space:pre-line;overflow-wrap:anywhere}.sources{display:flex;gap:10px;flex-wrap:wrap;margin-top:10px}.sources a{color:var(--cp-accent-ink)}
  .position-info{display:flex;align-items:center;flex-wrap:wrap;gap:5px 9px;margin-top:10px;padding-top:8px;border-top:1px solid var(--cp-line);color:var(--cp-muted);font-size:11px}.position-info code{font-size:10px}.position-info button{margin-left:auto;border:0;border-radius:4px;padding:3px 6px;background:var(--cp-hover);color:var(--cp-fg);font:inherit;cursor:pointer}.position-info button:disabled{opacity:.5}
</style>
