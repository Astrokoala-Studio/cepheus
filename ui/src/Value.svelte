<script>
  import { valueParts } from '../../web/client.js';
  let { value } = $props();
</script>
{#each valueParts(value) as part}
  {#if part.id != null}<button type="button" class="reference" data-cepheus-ref={part.id}>{part.id}</button>{:else}{part.text}{/if}
{/each}
<style>.reference{font:inherit;color:#287a64;border:0;padding:0;background:none;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:3px;cursor:pointer}.reference:focus-visible{outline:2px solid #b98636;outline-offset:2px}</style>
