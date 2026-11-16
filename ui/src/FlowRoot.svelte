<script>
  import { SvelteFlowProvider } from '@xyflow/svelte';
  import Flow from './Flow.svelte';
  let { state } = $props();
</script>
<SvelteFlowProvider><Flow {state} /></SvelteFlowProvider>
