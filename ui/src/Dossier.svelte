<script>
  import { isMissing } from '../../web/client.js';
  import Value from './Value.svelte';
  import TemplateHeading from './TemplateHeading.svelte';
  let { state: view } = $props();
  let query=$state(''), comparison=$state(null), compareMode=$state(null), differences=$state(false);
  const options=$derived(view.props.options ?? {});
  const zh=$derived((options.locale ?? document.documentElement.lang).startsWith('zh'));
  const items=$derived(view.model.items);
  const comparing=$derived(items.length>1 && (compareMode ?? (options.cardMode==='compare')));
  const active=$derived(items.find(item=>item.id===(view.selection?.id ?? options.id ?? items[0]?.id)));
  const choices=$derived(items.filter(item=>item.id!==active?.id));
  const other=$derived(choices.find(item=>item.id===comparison) ?? choices[0]);
  const matches=$derived(items.filter(item=>[item.label,item.id,item.type].join(' ').toLowerCase().includes(query.trim().toLowerCase())));
  function fields(first,second) {
    if(!first) return [];
    const excluded = new Set(['$id','$type',options.labelField ?? 'label',options.summaryField ?? 'summary']);
    const keys = new Set([...Object.keys(first.record),...Object.keys(second?.record ?? {})]);
    const configured = options.detailFields ?? [...keys].filter(key=>!excluded.has(key));
    return configured.map(key=>typeof key==='string'?{field:key,label:key}:key).filter(({field})=>{
      return [first,second].some(item=>item && Object.hasOwn(item.record,field) && !(options.hideMissing && isMissing(item.record[field])));
    });
  }
  // Compare nested values independently of object-key insertion order.
  function signature(value) {
    return JSON.stringify(value,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))) : v);
  }
  const rows=$derived(fields(active,comparing?other:null).map(field=>{
    const a=active.record[field.field], b=other?.record[field.field];
    const missing=value=>value===undefined || isMissing(value);
    const changed=comparing && (missing(a)||missing(b) ? missing(a)!==missing(b) : signature(a)!==signature(b));
    return {...field,a,b,changed};
  }));
  const visible=$derived(rows.filter(row=>!comparing || !differences || row.changed));
  const small=$derived(items.length===1 && options.compact);
</script>

{#snippet value(raw)}
  {#if raw===undefined || isMissing(raw)}<span class="unknown">{zh?'未填写':'Missing'}</span>
  {:else if raw===null}<span class="unknown">{zh?'空值':'Null'}</span>
  {:else}<Value value={raw}/>{/if}
{/snippet}
<section class="work files" class:small>
  {#if !small}<TemplateHeading {view} fallback={zh?'对象档案':'Record files'}>
    {#if items.length>1}<div class="segmented"><button aria-pressed={!comparing} onclick={()=>compareMode=false}>{zh?'档案':'Record'}</button>
      <button aria-pressed={comparing} onclick={()=>compareMode=true}>{zh?'并排对比':'Compare'}</button></div>{/if}
  </TemplateHeading>{/if}
  <div class="cabinet" class:indexed={items.length>1}>
    {#if items.length>1}<nav aria-label={zh?'对象目录':'Record index'}>
      <div class="index-head"><h3>{zh?'对象索引':'Index'}</h3><span>{items.length}</span></div>
      <input type="search" bind:value={query} aria-label={zh?'搜索档案':'Search records'} placeholder={zh?'搜索档案':'Find a record'}/>
      <div class="index-list">{#each matches as item}<button class="file-tab" aria-pressed={item.id===active?.id} onclick={()=>view.select(item.id)}>
        <i aria-hidden="true"></i><span>{item.label}</span><small>{item.type}</small>
      </button>{:else}<p>{zh?'无匹配档案':'No matches'}</p>{/each}</div>
    </nav>{/if}
    {#if active}<article>
      <div class="covers" class:double={comparing}>
        {#each (comparing ? [active,other] : [active]) as item,i}
          <div class="cover" class:second={i===1}>
            <div class="kind">{item.type}{#if i===1}<select aria-label={zh?'对比对象':'Comparison record'} value={other.id} onchange={e=>comparison=e.currentTarget.value}>{#each choices as candidate}<option value={candidate.id}>{candidate.label}</option>{/each}</select>{/if}</div>
            <h3>{item.label}</h3>{#if item.id!==item.label}<code>{item.id}</code>{/if}
            {#if item.summary}<p>{item.summary}</p>{/if}
          </div>
        {/each}
      </div>
      <div class="field-bar"><h4>{zh?'字段':'Fields'} <span>{rows.length}</span></h4>
        {#if comparing}<label><input type="checkbox" bind:checked={differences}/> {zh?'只看差异':'Differences only'} · {rows.filter(r=>r.changed).length}</label>{/if}
      </div>
      <div class="field-scroll"><table class:comparison={comparing}>
        {#if comparing}<thead><tr><th scope="col">{zh?'字段名':'Field'}</th><th scope="col">{active.label}</th><th scope="col">{other.label}</th></tr></thead>{/if}
        <tbody>{#each visible as row}<tr class:changed={row.changed}>
          <th scope="row">{row.label}</th><td>{@render value(row.a)}</td>{#if comparing}<td>{@render value(row.b)}</td>{/if}
        </tr>{/each}</tbody>
      </table></div>
      {#if !visible.length}<p class="empty">{comparing && differences?(zh?'绑定字段的值一致':'All bound field values match'):(zh?'没有可显示的字段':'No fields to display')}</p>{/if}
    </article>{:else}<p class="empty">{zh?'当前查询中没有对应档案':'No matching record in this query'}</p>{/if}
  </div>
</section>

<style>
  .cabinet{display:grid;grid-template-columns:minmax(0,1fr);border:1px solid var(--cp-line);border-radius:8px;overflow:hidden;background:var(--cp-surface)}.cabinet.indexed{grid-template-columns:clamp(190px,21cqw,290px) minmax(0,1fr)}
  nav{background:var(--cp-panel);color:var(--cp-fg);padding:18px 12px}.index-head{display:flex;align-items:center;justify-content:space-between;margin:0 3px 13px}.index-head h3{font-size:14px}.index-head span{font:12px var(--mono);color:var(--cp-muted)}
  nav input[type=search]{width:100%;padding:7px 9px;background:var(--cp-surface);border-color:var(--cp-line-strong);color:var(--cp-fg)}nav input::placeholder{color:var(--cp-muted)}.index-list{margin-top:10px;max-height:52vh;overflow:auto}.index-list p{padding:8px;font-size:12px}
  .file-tab{display:flex;align-items:center;gap:9px;width:100%;padding:9px 7px;border:0;border-bottom:1px solid var(--cp-line-strong);border-radius:2px;background:transparent;color:var(--cp-fg);text-align:left}.file-tab i{display:block;width:9px;height:12px;flex:none;border:1px solid currentColor;border-radius:1px}.file-tab span{font-size:13px;overflow-wrap:anywhere}.file-tab small{margin-left:auto;white-space:nowrap;font-size:10px;opacity:.8}.file-tab[aria-pressed=true]{background:var(--cp-selected);color:var(--cp-accent-ink)}.file-tab:hover:not([aria-pressed=true]){background:var(--cp-selected)}
  article{min-width:0}.covers{display:grid;grid-template-columns:1fr}.covers.double{grid-template-columns:1fr 1fr}.cover{padding:clamp(15px,2.4cqw,36px);background:var(--cp-hover);border-top:4px solid var(--cp-series-1);min-width:0}.cover.second{background:var(--cp-emphasis);border-color:var(--cp-series-2);border-left:1px solid var(--cp-line)}
  .cover h3{font:650 clamp(23px,3.2cqw,45px)/1.3 var(--serif);overflow-wrap:anywhere}.kind{display:flex;align-items:center;justify-content:space-between;gap:5px;min-height:28px;margin-bottom:5px;color:var(--cp-muted);font-size:12px}.kind select{max-width:80%;padding:3px 4px;background:var(--cp-hover)}
  .cover p{margin-top:9px;color:var(--cp-muted);line-height:1.8;font-size:13px;white-space:pre-line;overflow-wrap:anywhere}.cover code{font:11px var(--mono);color:var(--cp-muted);overflow-wrap:anywhere}
  .field-bar{padding:12px 18px;display:flex;align-items:center;justify-content:space-between;gap:6px;border-block:1px solid var(--cp-line)}.field-bar h4{font-size:14px}.field-bar span,.field-bar label{color:var(--cp-muted);font-size:11px}.field-bar input{accent-color:var(--cp-accent)}
  .field-scroll{overflow:auto;padding:0 16px}table{width:100%;border-collapse:collapse;font-size:13px;table-layout:fixed}th,td{padding:11px 9px;text-align:left;border-bottom:1px solid var(--cp-line);overflow-wrap:anywhere}th{width:25%;color:var(--cp-muted);font-weight:550}td{white-space:pre-wrap}.comparison th:not(:first-child){width:38%}thead th{font-size:11px}.changed td{background:var(--cp-warning-soft)}.changed th:first-child{box-shadow:inset 3px 0 var(--cp-warning)}.unknown{color:var(--cp-muted);font-size:12px}.small{padding:0}.small .cabinet{border:0}.small .cover{padding:12px}.small .field-bar{padding:8px 12px}
  @container(max-width:650px){.cabinet.indexed{grid-template-columns:1fr}nav{padding:10px}.index-head{display:none}.index-list{display:flex;gap:6px;max-height:none;overflow:auto;margin-top:6px}.file-tab{width:auto;flex:none;max-width:180px;gap:4px;padding:4px 7px}.file-tab small,.file-tab i{display:none}.cover{padding:12px}.covers.double{grid-template-columns:1fr 1fr}.kind{display:block}.kind select{max-width:100%}.field-scroll{padding:0 5px}th,td{padding:8px 5px}}
</style>
