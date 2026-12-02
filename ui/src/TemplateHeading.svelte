<script>
  let { view, fallback, children } = $props();
  const options = $derived(view.props.options ?? {});
  const scene = $derived(view.props.scene);
  const presentation = $derived((scene?.views?.length ?? 1) === 1 ? scene?.presentation ?? {} : {});
</script>

<div class="work-heading">
  <div class="heading-copy">
    <h2>{options.title || presentation.title || fallback}</h2>
    {#if options.purpose || presentation.purpose}<p>{options.purpose || presentation.purpose}</p>{/if}
  </div>
  {#if children}<div class="heading-tools">{@render children()}</div>{/if}
</div>
