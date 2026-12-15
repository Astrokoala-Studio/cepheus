<script>
  import { SvelteFlowProvider } from '@xyflow/svelte';
  import Diagram from './Diagram.svelte';
  let { state: view } = $props();
</script>

<SvelteFlowProvider><Diagram state={view} /></SvelteFlowProvider>