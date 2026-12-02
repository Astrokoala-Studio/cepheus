<script>
  import { isMissing } from '../../web/client.js';
  import Value from './Value.svelte';
  let { state: view } = $props();
  const options = $derived(view.props.options ?? {});
  const zh = $derived((options.locale ?? document.documentElement.lang).startsWith('zh'));
  const items = $derived(view.model.items);
  const activeId = $derived(view.selection?.id ?? options.id ?? items[0]?.id);
  const active = $derived(items.find(item => item.id === activeId));
  function fields(item) {
    const configured = options.detailFields ?? Object.keys(item.record).filter(key =>
      !['$id','$type',options.labelField,options.summaryField].includes(key));
    return configured.map(key => typeof key === 'string' ? {field:key,label:key} : key)
      .filter(({field}) => Object.hasOwn(item.record, field) && !(options.hideMissing && isMissing(item.record[field])));
  }
</script>

<section class="sheet">
  <header><h2>{zh ? '对象档案' : 'Record files'}</h2><small>{items.length} {zh ? '份档案' : 'records'}</small></header>
  <div class="files" class:single={items.length < 2}>
    {#if items.length > 1}<nav aria-label={zh ? '对象目录' : 'Record index'}>
      {#each items as item}<button aria-pressed={activeId === item.id} onclick={() => view.select(item.id)}><small>{item.type}</small><strong>{item.label}</strong></button>{/each}
    </nav>{/if}
    {#if active}<article>
      <div class="cover"><small>{active.type}</small><h3>{active.label}</h3>{#if active.label !== active.id}<small>{active.id}</small>{/if}
        {#if active.summary}<p>{active.summary}</p>{/if}
      </div>
      <dl>{#each fields(active) as field}<div><dt>{field.label}</dt><dd><Value value={active.record[field.field]} /></dd></div>{/each}</dl>
    </article>{:else}<p class="empty">{zh ? '当前查询中没有对应档案' : 'No record in this query'}</p>{/if}
  </div>
</section>

<style>
  .files{display:grid;grid-template-columns:minmax(120px,1fr) minmax(0,3fr);gap:clamp(16px,3cqw,40px)}.files.single{grid-template-columns:1fr}
  nav{display:flex;flex-direction:column;max-height:70vh;overflow:auto;align-self:start}nav button{display:grid;gap:3px;padding:12px 8px;border-bottom:1px solid var(--rule)!important;overflow-wrap:anywhere}nav button[aria-pressed=true]{border-left:3px solid var(--signal);background:#e4e6df}
  article{background:white;border:1px solid var(--rule);align-self:start}.cover{padding:clamp(16px,3cqw,40px);background:#29383d;color:#fff;border-top:6px solid #ff6947}.cover h3{font-size:clamp(26px,4cqw,60px);line-height:1.2;letter-spacing:-.04em;overflow-wrap:anywhere}.cover small{color:#d8e1dd}.cover p{margin-top:15px;line-height:1.7;white-space:pre-line}
  dl{margin:0;padding:0 clamp(16px,3cqw,40px)}dl div{display:grid;grid-template-columns:minmax(70px,1fr) 3fr;gap:15px;padding:14px 0;border-bottom:1px solid var(--rule)}dl div:last-child{border:0}
  @container(max-width:540px){.files{grid-template-columns:1fr}nav{flex-direction:row;gap:5px;max-width:100%}nav button{min-width:max-content;padding:5px 10px}}
</style>
