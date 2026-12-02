<script>
  import Agenda from './Agenda.svelte';
  import Timeline from './Timeline.svelte';
  let { state } = $props();
</script>
{#if state.props.options?.timelineMode === 'agenda' && state.props.options?.orientation !== 'horizontal'}
  <Agenda {state}/>
{:else}<Timeline {state}/>{/if}
