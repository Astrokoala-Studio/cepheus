<script>
  import { isMissing } from '../../web/client.js';
  import Value from './Value.svelte';
  let { state: view } = $props();
  let query=$state(''), comparison=$state(null), compareMode=$state(null), differences=$state(false);
  const options=$derived(view.props.options ?? {});
  const zh=$derived((options.locale ?? document.documentElement.lang).startsWith('zh'));
  const items=$derived(view.model.items);
  const presentation=$derived(view.props.scene?.views?.length===1 ? view.props.scene.presentation : {});
  const title=$derived(options.title || presentation?.title || (zh?'对象档案':'Record files'));
  const purpose=$derived(options.purpose || presentation?.purpose);
  const mixedTypes=$derived(new Set(items.map(item=>item.type)).size>1);
  const missing=value=>value===undefined || isMissing(value);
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
    const changed=comparing && (missing(a)||missing(b) ? missing(a)!==missing(b) : signature(a)!==signature(b));
    return {...field,a,b,changed};
  }));
  const visible=$derived(rows.filter(row=>!comparing || !differences || row.changed));
  const small=$derived(items.length===1 && options.compact);
</script>

{#snippet value(raw)}
  {#if missing(raw)}<span class="unknown">{zh?'未填写':'Missing'}</span>
  {:else if raw===null}<span class="unknown">{zh?'空值':'Null'}</span>
  {:else if Array.isArray(raw) && raw.length}
    <ul class="values">{#each raw as part}<li><Value value={part}/></li>{/each}</ul>
  {:else if raw?.$map}
    <dl class="structured">{#each Object.entries(raw.$map) as [key,part]}<div><dt>{key}</dt><dd><Value value={part}/></dd></div>{/each}</dl>
  {:else}<span class:fixed={typeof raw==='number' || typeof raw==='string' && /^\d{4}-\d\d-\d\d$/.test(raw)}><Value value={raw}/></span>{/if}
{/snippet}

<section class="work files" class:small>
  {#if !small}
    <header class="file-toolbar"><div class="toolbar-name">
      <svg class="file-mark" viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 6V4h5l2 2H17v9.5H3.5z"/><path d="M4 8h12"/></svg>
      <div><h2>{title}</h2>{#if purpose}<p>{purpose}</p>{/if}</div>
    </div>
    {#if items.length>1}<div class="segmented"><button aria-pressed={!comparing} onclick={()=>compareMode=false}>{zh?'档案':'Record'}</button>
      <button aria-pressed={comparing} onclick={()=>compareMode=true}>{zh?'并排对比':'Compare'}</button></div>{/if}</header>
  {/if}
  <div class="cabinet" class:indexed={items.length>1}>
    {#if items.length>1}<nav aria-label={zh?'对象目录':'Record index'}>
      <div class="index-head"><h3>{zh?'对象索引':'Records'}</h3><span>{items.length}</span></div>
      <label class="file-search"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.7" cy="8.7" r="5.7"/><path d="m13 13 4 4"/></svg>
        <input type="search" bind:value={query} aria-label={zh?'搜索档案':'Search records'} placeholder={zh?'搜索档案':'Search records'}/></label>
      <div class="index-list">{#each matches as item}<button class="file-tab" aria-pressed={item.id===active?.id} onclick={()=>view.select(item.id)}>
        <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4.5 2.5h6l3 3v10h-9zM10 3v3h3M7 9h4m-4 3h3"/></svg>
        <span>{item.label}</span>{#if mixedTypes}<small>{item.type}</small>{/if}
      </button>{:else}<p class="empty">{zh?'无匹配档案':'No matches'}</p>{/each}</div>
    </nav>{/if}
    {#if active}<article class:paired={comparing}>
      <div class="record-sheet">
        <div class="covers" class:double={comparing}>
          {#each (comparing ? [active,other] : [active]) as item,i}
            <div class="cover" class:second={i===1}>
              <div class="kind">
                {#if item.type}<span class="type-name"><i></i>{item.type}</span>{/if}
                {#if i===1}<select aria-label={zh?'对比对象':'Comparison record'} value={other.id} onchange={e=>comparison=e.currentTarget.value}>
                  {#each choices as candidate}<option value={candidate.id}>{candidate.label}</option>{/each}
                </select>{/if}
              </div>
              <h3>{item.label}</h3>{#if item.id!==item.label}<code>{item.id}</code>{/if}
              {#if item.summary}<p>{item.summary}</p>{/if}
            </div>
          {/each}
        </div>
        <div class="field-bar"><h4>{zh?'字段':'Properties'} <span>{rows.length}</span></h4>
          {#if comparing}<label><input type="checkbox" bind:checked={differences}/> {zh?'只看差异':'Differences only'} <b>{rows.filter(r=>r.changed).length}</b></label>{/if}
        </div>
        {#if comparing}
          <div class="field-scroll"><table class="comparison">
            <thead><tr><th scope="col">{zh?'字段名':'Field'}</th><th scope="col">{active.label}</th><th scope="col">{other.label}</th></tr></thead>
            <tbody>{#each visible as row}<tr class:changed={row.changed}>
              <th scope="row">{row.label}</th><td>{@render value(row.a)}</td><td>{@render value(row.b)}</td>
            </tr>{/each}</tbody>
          </table></div>
        {:else}
          <dl class="properties">{#each visible as row}<div><dt>{row.label}</dt><dd>{@render value(row.a)}</dd></div>{/each}</dl>
        {/if}
        {#if !visible.length}<p class="empty">{comparing && differences?(zh?'绑定字段的值一致':'All bound field values match'):(zh?'没有可显示的字段':'No fields to display')}</p>{/if}
      </div>
    </article>{:else}<p class="empty">{zh?'当前查询中没有对应档案':'No matching record in this query'}</p>{/if}
  </div>
</section>

<style>
  .work.files{display:flex;flex-direction:column;min-height:100%;padding:0;background:var(--cp-surface);color:var(--cp-fg);font-family:Inter,"Noto Sans CJK SC",system-ui,sans-serif}
  .file-toolbar,.toolbar-name,.index-head,.field-bar,.kind,.file-tab,.file-search,.type-name{display:flex;align-items:center}
  .file-toolbar{flex:none;justify-content:space-between;gap:12px;padding:13px clamp(15px,2.4cqw,34px);border-bottom:1px solid var(--cp-line)}
  .toolbar-name{min-width:0;gap:12px}.toolbar-name h2{font-size:clamp(17px,1.65cqw,22px);font-weight:650;letter-spacing:-.025em;line-height:1.35}.toolbar-name p{margin-top:3px;color:var(--cp-muted);font-size:12px}
  .file-mark,.file-search svg,.file-tab svg{width:17px;height:17px;flex:none;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
  .file-mark{width:31px;height:31px;padding:5px;border:1px solid var(--cp-line);border-radius:7px;color:var(--cp-accent-ink)}
  .segmented{flex:none;flex-wrap:nowrap;background:var(--cp-bg);border-color:var(--cp-line)}.segmented button{font-size:12px;font-weight:550}.segmented button[aria-pressed=true]{background:var(--cp-surface);color:var(--cp-fg);box-shadow:0 1px 3px var(--cp-shadow)}
  .cabinet{display:grid;grid-template-columns:minmax(0,1fr);flex:1;min-height:0}.cabinet.indexed{grid-template-columns:clamp(206px,19cqw,290px) minmax(0,1fr)}
  nav{min-width:0;background:var(--cp-bg);border-inline-end:1px solid var(--cp-line);padding:20px 11px}.index-head{justify-content:space-between;padding:0 8px 12px}.index-head h3{font-size:13px;font-weight:620}.index-head span{color:var(--cp-muted);font:11px var(--mono)}
  .file-search{gap:7px;background:var(--cp-surface);border:1px solid var(--cp-line);border-radius:6px;padding:0 9px;color:var(--cp-muted)}.file-search:focus-within{outline:2px solid var(--cp-accent-ink);outline-offset:1px}
  .file-search input[type=search]{height:32px;min-width:0;width:100%;border:0;padding:0;background:transparent;outline:none;font-size:12px}
  .index-list{margin-top:10px;max-height:calc(100dvh - 195px);overflow:auto}.file-tab{gap:9px;width:100%;min-height:36px;padding:6px 9px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--cp-fg);text-align:left;font-size:13px}
  .file-tab svg{width:15px;height:15px;color:var(--cp-muted)}.file-tab span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.file-tab small{margin-left:auto;font-size:10px;color:var(--cp-muted)}.file-tab[aria-pressed=true]{background:var(--cp-selected);color:var(--cp-accent-ink);font-weight:650}.file-tab[aria-pressed=true] svg{color:inherit}.file-tab:hover:not([aria-pressed=true]){background:var(--cp-hover)}
  article{min-width:0}.record-sheet{width:100%;max-width:1000px;margin:0 auto;padding:clamp(25px,4.6cqw,68px) clamp(20px,5.8cqw,82px) 36px}.paired .record-sheet{max-width:1280px}
  .covers{display:grid;grid-template-columns:minmax(0,1fr)}.covers.double{grid-template-columns:1fr 1fr;gap:clamp(12px,2.2cqw,32px)}
  .cover{min-width:0;color:var(--cp-fg)}.kind{gap:8px;min-height:20px;flex-wrap:wrap;margin-bottom:12px}.type-name{gap:6px;font-size:12px;font-weight:580;color:var(--cp-muted)}.type-name i{width:7px;height:7px;border:1.5px solid var(--cp-accent-ink);border-radius:2px;transform:rotate(45deg)}
  .kind select{max-width:100%;padding:3px 6px;font-size:11px}.cover h3{font:660 clamp(27px,3.25cqw,44px)/1.22 Inter,"Noto Sans CJK SC",system-ui,sans-serif;letter-spacing:-.045em;overflow-wrap:anywhere}.covers.double h3{font-size:clamp(21px,2.5cqw,34px)}
  .cover code,.fixed{font:12px/1.6 var(--mono);font-variant-numeric:tabular-nums}.cover code{color:var(--cp-muted)}.cover p{margin-top:10px;max-width:66ch;color:var(--cp-muted);font-size:14px;line-height:1.7;white-space:pre-line;overflow-wrap:anywhere}
  .field-bar{justify-content:space-between;gap:9px;margin-top:clamp(24px,3.8cqw,50px);padding:0 0 10px;border-bottom:1px solid var(--cp-line-strong)}.field-bar h4{font-size:14px;font-weight:650}.field-bar h4 span,.field-bar b{margin-left:4px;color:var(--cp-muted);font:11px var(--mono)}.field-bar label{display:flex;gap:4px;align-items:center;color:var(--cp-muted);font-size:12px}.field-bar input{accent-color:var(--cp-accent)}
  .properties>div{display:grid;grid-template-columns:minmax(110px,29%) minmax(0,1fr);gap:12px;align-items:baseline;padding:13px 2px;border-bottom:1px solid var(--cp-line-soft)}
  .properties dt,th{font-size:12px;font-weight:550;color:var(--cp-muted)}.properties dd,td{font-size:14px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere}.properties dt,.comparison th{overflow-wrap:anywhere}
  .field-scroll{overflow:auto}.comparison{width:100%;border-spacing:0;table-layout:fixed;font-size:13px}.comparison th,.comparison td{text-align:start;vertical-align:top;padding:10px 9px;border-bottom:1px solid var(--cp-line-soft)}.comparison thead th{font-size:11px;background:var(--cp-bg)}.comparison th:first-child{width:26%}.comparison .changed th{color:var(--cp-fg);box-shadow:inset 2px 0 var(--cp-accent-ink)}.comparison .changed td{background:var(--cp-hover)}
  .unknown{color:var(--cp-muted);font-size:12px}.values{display:flex;flex-wrap:wrap;gap:4px;list-style:none;margin:0;padding:0}.values li{max-width:100%;padding:1px 6px;border:1px solid var(--cp-line);border-radius:4px;font-size:12px}.structured>div{display:grid;grid-template-columns:minmax(50px,auto) 1fr;align-items:baseline;gap:10px}.structured dd,.structured dt{margin:0}
  .files{--cepheus-reference-color:var(--cp-accent-ink)}
  .small .record-sheet{padding:16px;max-width:none}.small .cover h3{font-size:23px}.small .field-bar{margin-top:16px}.small .properties>div{padding-block:7px}
  @container(max-width:650px){.file-toolbar{padding:9px 12px;align-items:flex-start}.file-mark,.toolbar-name p{display:none}.segmented button{padding:4px 8px}.cabinet.indexed{grid-template-columns:minmax(0,1fr);grid-template-rows:auto 1fr}.index-head{display:none}nav{padding:9px 12px;border-inline-end:0;border-bottom:1px solid var(--cp-line)}.index-list{display:flex;gap:4px;max-height:none;overflow-x:auto;margin-top:6px}.file-tab{width:auto;flex:none;max-width:180px;min-height:30px;padding:4px 8px}.file-tab small,.file-tab svg{display:none}.record-sheet{padding:24px 17px}.properties>div{grid-template-columns:minmax(82px,30%) minmax(0,1fr)}.covers.double{gap:10px}.field-bar{margin-top:23px}.comparison th,.comparison td{padding:7px 5px}.file-search input[type=search]{height:29px}}
</style>
