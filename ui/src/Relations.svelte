<script>
  import ItemFacts from './ItemFacts.svelte';
  let { state: view } = $props();
  const options = $derived(view.props.options ?? {});
  const zh = $derived((options.locale ?? document.documentElement.lang).startsWith('zh'));
  const nodes = $derived(new Map(view.model.items.map(item => [item.id,item])));
  const focus = $derived(nodes.get(view.selection?.id) ?? nodes.get(options.focusId) ?? view.model.items[0]);
  const incoming = $derived(view.model.edges.filter(edge => edge.target === focus?.id));
  const outgoing = $derived(view.model.edges.filter(edge => edge.source === focus?.id));
</script>

<section class="sheet">
  <header><h2>{zh ? '关系追踪' : 'Relation explorer'}</h2>
    {#if focus}<select aria-label={zh ? '选择对象' : 'Select object'} value={focus.id} onchange={event => view.select(event.currentTarget.value)}>
      {#each view.model.items as node}<option value={node.id}>{node.label}</option>{/each}
    </select>{/if}
  </header>
  {#snippet branch(edges, key, title)}
    <div class="branch">
      <h3>{title}<small>{edges.length}</small></h3>
      {#each edges as edge}
        {@const node = nodes.get(edge[key])}
        <button class="neighbor" onclick={() => view.select(node.id)}>
          <small>{edge.label || node.type}</small><strong>{node.label}</strong>
        </button>
      {:else}<p>—</p>{/each}
    </div>
  {/snippet}
  {#if focus}
    <div class="network">
      {@render branch(incoming, 'source', zh ? '指向此对象' : 'Incoming')}
      <div class="hub" class:has-input={incoming.length > 0} class:has-output={outgoing.length > 0}><small>{focus.type}</small><strong>{focus.label}</strong>{#if focus.group}<span>{focus.group}</span>{/if}</div>
      {@render branch(outgoing, 'target', zh ? '此对象指向' : 'Outgoing')}
    </div>
    <ItemFacts item={focus} {zh} />
  {:else}<p class="empty">{zh ? '没有匹配的对象' : 'No matching objects'}</p>{/if}
  {#if view.model.omitted}<p class="footnote">{view.model.omitted} {zh ? '条关系的端点未载入' : 'links with unloaded endpoints'}</p>{/if}
  {#if options.caption}<p class="footnote">{options.caption}</p>{/if}
</section>

<style>
  select{max-width:100%;background:white}.network{display:grid;grid-template-columns:1fr minmax(120px,.85fr) 1fr;gap:clamp(18px,4cqw,65px);align-items:center;margin:clamp(22px,6cqw,90px) 0}
  .branch{min-width:0}.branch h3{font-size:13px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--rule);padding-bottom:9px}.branch p{color:var(--muted);margin-top:10px}
  .neighbor,.hub{display:flex;flex-direction:column;gap:4px;overflow-wrap:anywhere}.neighbor{width:100%;padding:12px 0;border-bottom:1px solid var(--rule)!important}.neighbor:hover strong{color:var(--signal)}
  .hub{position:relative;padding:clamp(16px,2.5cqw,36px);background:var(--ink);color:white;border:1px solid #49566c;border-radius:8px}.hub strong{font-size:clamp(17px,2.7cqw,40px);line-height:1.25;letter-spacing:-.045em}.hub small,.hub span{color:#c9d2d2}
  .hub.has-input:before,.hub.has-output:after{content:'→';position:absolute;top:50%;transform:translateY(-50%);color:var(--signal);font-size:18px}.hub:before{right:105%}.hub:after{left:105%}
  @container(max-width:580px){.network{grid-template-columns:1fr;gap:16px}.hub.has-input:before,.hub.has-output:after{content:none}.hub{grid-row:1}.branch h3{font-size:12px}.neighbor{padding:8px 0}}
</style>
