<script>
  import Value from './Value.svelte';
  let { item, zh } = $props();
</script>

<div class="facts">
  <h3>{item.label}</h3>
  {#if item.summary}<p>{item.summary}</p>{/if}
  {#if item.details?.length}
    <dl class="fields">{#each item.details as detail}<dt>{detail.label}</dt><dd><Value value={detail.raw} /></dd>{/each}</dl>
  {/if}
  {#each item.links ?? [] as url}<a href={url} target="_blank" rel="noopener noreferrer">{zh ? '来源' : 'Source'} ↗</a>{/each}
</div>
