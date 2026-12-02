<script>
  import { SvelteFlowProvider } from '@xyflow/svelte';
  import Flow from './Flow.svelte';
  import ProcessSheet from './ProcessSheet.svelte';
  import TemplateHeading from './TemplateHeading.svelte';
  let { state: view } = $props();
  let canvas = $state(false);
  const options = $derived(view.props.options ?? {});
  const zh = $derived((options.locale ?? document.documentElement.lang).startsWith('zh'));
</script>

{#if options.flowMode === 'swimlanes'}
  <section class="work flow-work" class:drafting={canvas}>
    <TemplateHeading {view} fallback={zh ? '流程走查' : 'Process review'}>
      <div class="segmented">
        <button aria-pressed={!canvas} onclick={() => canvas = false}>{zh ? '职责泳道' : 'Swimlanes'}</button>
        <button aria-pressed={canvas} onclick={() => canvas = true}>{zh ? '自由画布' : 'Canvas'}</button>
      </div>
    </TemplateHeading>
    {#if canvas}<div class="canvas-pane"><SvelteFlowProvider><Flow state={view}/></SvelteFlowProvider></div>
    {:else}<ProcessSheet {view} {zh}/>{/if}
  </section>
{:else}<SvelteFlowProvider><Flow state={view}/></SvelteFlowProvider>{/if}

<style>
  .flow-work{height:100%;min-height:0;overflow:auto;--paper:#f2f5ee;--ink:#223b31;--muted:#547061;--rule:#ccd6cb}
  .drafting{display:flex;flex-direction:column}.canvas-pane{flex:1;min-height:300px;border:1px solid var(--rule);border-radius:8px;overflow:hidden}
  :global(.cepheus-component:has(.flow-work)){height:100%}
</style>
