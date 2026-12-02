<script>
  import TemplateHeading from './TemplateHeading.svelte';
  import { calendarDate, day, isoDay } from './schedule-data.js';
  import { isSelected, messages } from './data.js';
  import Value from './Value.svelte';
  let { state: view } = $props();
  let query=$state(''), owner=$state(''), monthChoice=$state(''), dateChoice=$state(null);
  const options=$derived(view.props.options ?? {});
  const zh=$derived((options.locale ?? document.documentElement.lang).startsWith('zh'));
  const words=$derived(messages(options)), items=$derived(view.model.items);
  const groups=$derived([...new Set(items.map(i=>i.group).filter(Boolean))]);
  const filtered=$derived(items.filter(item=>(!groups.includes(owner)||item.group===owner) &&
    [item.label,item.summary,item.date,item.group].join(' ').toLowerCase().includes(query.trim().toLowerCase())));
  const dates=$derived.by(()=>{const count=new Map();for(const item of filtered) count.set(item.date,(count.get(item.date)??0)+1);return count;});
  const months=$derived([...new Set([...dates.keys()].filter(s=>calendarDate(s)!==null).map(s=>s.slice(0,7)))].sort());
  const month=$derived(months.includes(monthChoice)?monthChoice:months[0]);
  const chosen=$derived(dates.has(dateChoice)?dateChoice:null);
  const agenda=$derived.by(()=>{
    const result=[];
    for(const item of filtered) {
      if(chosen!==null && chosen!==item.date) continue;
      if(result.at(-1)?.date!==item.date) result.push({date:item.date,items:[]});
      result.at(-1).items.push(item);
    }
    return result;
  });
  const days=$derived.by(()=>{
    if(!month) return [];
    const start=calendarDate(month+'-01'), date=new Date(start);
    const count=new Date(start);count.setUTCMonth(count.getUTCMonth()+1,0);
    return [...Array((date.getUTCDay()+6)%7).fill(null),...Array.from({length:count.getUTCDate()},(_,i)=>isoDay(start+i*day))];
  });
  const dateFmt=$derived(new Intl.DateTimeFormat(zh?'zh-CN':'en',{month:'long',year:'numeric',timeZone:'UTC'}));
  const weekday=$derived(new Intl.DateTimeFormat(zh?'zh-CN':'en',{weekday:'short',timeZone:'UTC'}));
  const weekLabels=$derived(zh?['一','二','三','四','五','六','日']:['M','T','W','T','F','S','S']);
  function choose(date) {dateChoice=chosen===date?null:date;}
  function turn(offset) {monthChoice=months[months.indexOf(month)+offset];dateChoice=null;}
</script>
<section class="work agenda-view">
  <TemplateHeading {view} fallback={words.timeline}>
    <input type="search" placeholder={words.search} aria-label={words.search} bind:value={query}/>
    {#if groups.length>1}<select bind:value={owner} aria-label={words.all}><option value="">{words.all}</option>{#each groups as g}<option value={g}>{g}</option>{/each}</select>{/if}
  </TemplateHeading>
  <div class="spread" class:solo={!dates.size || (dates.size===1 && !month)}>
    {#if dates.size && (month || dates.size>1)}<aside>
      {#if month}
        <div class="month-head"><h3>{dateFmt.format(calendarDate(month+'-01'))}</h3>
          <div><button aria-label={zh?'上个有记录的月份':'Previous active month'} disabled={months.indexOf(month)===0} onclick={()=>turn(-1)}>‹</button>
            <button aria-label={zh?'下个有记录的月份':'Next active month'} disabled={months.indexOf(month)===months.length-1} onclick={()=>turn(1)}>›</button></div>
        </div>
        <div class="calendar" aria-label={month}>{#each weekLabels as w}<small>{w}</small>{/each}
          {#each days as date}
            {#if date}<button disabled={!dates.has(date)} aria-pressed={date===chosen} aria-label={date+' · '+(dates.get(date)??0)} title={date}
              onclick={()=>choose(date)}><span>{Number(date.slice(8))}</span>{#if dates.has(date)}<i></i>{/if}</button>{:else}<span></span>{/if}
          {/each}
        </div>
      {/if}
      {#if [...dates.keys()].some(date=>calendarDate(date)===null)}<div class="periods">{#each [...dates] as [date,n]}{#if calendarDate(date)===null}
        <button aria-pressed={chosen===date} onclick={()=>choose(date)}>{date || (zh?'日期未定':'Undated')} <small>{n}</small></button>
      {/if}{/each}</div>{/if}
      <div class="calendar-foot"><span>{filtered.length} {zh?'个事件':'events'}</span><button aria-pressed={chosen===null} onclick={()=>dateChoice=null}>{zh?'全部日期':'All dates'}</button></div>
    </aside>{/if}
    <div class="journal">
      {#each agenda as section}
        {@const stamp=calendarDate(section.date)}
        <section class="day-group">
          <div class="date-block">
            {#if stamp!==null}<div><small>{section.date.slice(0,7)}</small><strong>{section.date.slice(8)}</strong></div><span>{weekday.format(stamp)}</span>
            {:else}<b>{section.date || (zh?'日期未定':'Undated')}</b>{/if}
          </div>
          <div class="events">{#each section.items as item (item.id)}
            <div class="cepheus-event" data-id={item.id} data-selected={isSelected(item,view.selection)}>
              <button class="event-toggle" aria-expanded={isSelected(item,view.selection)} onclick={()=>view.select(isSelected(item,view.selection)?null:item.id)}>
                <span class="event-dot"></span><strong>{item.label}</strong>{#if item.group}<small>{item.group}</small>{/if}<span class="chevron" aria-hidden="true">{isSelected(item,view.selection)?'−':'+'}</span>
              </button>
              {#if item.summary}<p>{item.summary}</p>{/if}
              {#if item.end}<time>{zh?'至':'Until'} {item.end}</time>{/if}
              {#if isSelected(item,view.selection)}
                {#if item.details.length}<dl class="fields">{#each item.details as d}<dt>{d.label}</dt><dd><Value value={d.raw}/></dd>{/each}</dl>{/if}
                {#each item.links as url,i}<a href={url} target="_blank" rel="noopener noreferrer">{words.source} {item.links.length>1?i+1:''} ↗</a>{/each}
              {/if}
            </div>
          {/each}</div>
        </section>
      {:else}<p class="empty">{words.empty}</p>{/each}
    </div>
  </div>
  {#if view.model.partial || view.model.invalid}<p class="footnote">{view.model.partial?words.partial:''} {view.model.invalid?view.model.invalid+' '+words.invalid:''}</p>{/if}
  {#if options.caption}<p class="footnote">{options.caption}</p>{/if}
</section>

<style>
  .spread{display:grid;grid-template-columns:clamp(210px,24cqw,330px) minmax(0,1fr);gap:clamp(18px,3cqw,40px);align-items:start}.spread.solo{grid-template-columns:1fr}
  aside{position:sticky;top:10px;background:var(--cp-panel);border:1px solid var(--cp-line);border-radius:8px;padding:16px}.month-head,.calendar-foot,.month-head div{display:flex;align-items:center;justify-content:space-between;gap:5px}.month-head h3{font:650 clamp(16px,1.7cqw,23px) var(--serif)}.month-head button{border:1px solid var(--cp-line);border-radius:4px;background:var(--cp-surface);padding:1px 7px}.month-head button:disabled{opacity:.35}
  .calendar{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:3px;margin:13px 0 10px;text-align:center}.calendar small{color:var(--cp-muted);font-size:11px}.calendar button{position:relative;min-width:0;aspect-ratio:1;font:600 12px var(--mono);padding:2px 0 5px;border:1px solid var(--cp-line);border-radius:4px;background:var(--cp-surface);color:var(--cp-accent-ink);display:grid;place-content:center}.calendar button:disabled{border-color:transparent;color:var(--cp-muted);background:transparent;opacity:.8;font-weight:400}
  .calendar button i{position:absolute;width:4px;height:4px;bottom:3px;left:calc(50% - 2px);border-radius:50%;background:currentColor}.calendar button[aria-pressed=true],.periods button[aria-pressed=true]{color:var(--cp-on-accent);background:var(--cp-accent)}.calendar-foot{border-top:1px solid var(--cp-line);padding-top:10px;font-size:12px;color:var(--cp-muted)}.calendar-foot button,.periods button{border:1px solid var(--cp-line);border-radius:4px;background:var(--cp-surface);padding:3px 8px;font-size:12px}.periods{display:flex;flex-wrap:wrap;gap:6px;max-height:220px;overflow:auto;margin:8px 0}
  .journal{border-top:2px solid var(--cp-line-strong)}.day-group{display:grid;grid-template-columns:clamp(80px,10cqw,140px) minmax(0,1fr);gap:14px;border-bottom:1px solid var(--cp-line);padding:16px 0}
  .date-block small,.date-block span{display:block;font:11px/1.6 var(--mono);color:var(--cp-muted)}.date-block strong{display:block;font:500 clamp(34px,4.3cqw,58px)/1 Georgia,serif;color:var(--cp-accent-ink)}.date-block b{font:600 15px var(--serif);overflow-wrap:anywhere}
  .events{border-left:1px solid var(--cp-line);padding-left:16px}.cepheus-event{position:relative;padding:3px 0 8px}.cepheus-event+.cepheus-event{border-top:1px dotted var(--cp-line);padding-top:9px}
  .event-toggle{display:flex;align-items:center;gap:8px;flex-wrap:wrap;width:100%;text-align:left;padding:0;background:transparent;border:0}.event-toggle strong{font-size:clamp(15px,1.6cqw,21px);overflow-wrap:anywhere}.event-toggle small{color:var(--cp-muted);background:var(--cp-hover);border-radius:3px;padding:2px 6px;font-size:10px}.chevron{margin-left:auto;color:var(--cp-muted);font-size:15px}.event-dot{position:absolute;left:-21px;height:9px;width:9px;border-radius:50%;border:2px solid var(--cp-line-strong);background:var(--cp-surface)}.cepheus-event[data-selected=true] .event-dot{background:var(--cp-accent)}
  .events p{font-size:13px;line-height:1.7;color:var(--cp-muted);margin-top:4px;white-space:pre-line}.events a,.events time{font-size:12px;color:var(--cp-accent-ink)}.events dl{background:var(--cp-hover);padding:10px}.events a{display:inline-block;margin:5px 8px 0 0}
  @container(max-width:630px){.spread{grid-template-columns:1fr;gap:15px}aside{position:static;padding:10px}.calendar{grid-template-columns:repeat(7,minmax(0,1fr));gap:1px;margin:6px 0}.calendar button{aspect-ratio:auto;min-height:24px}.day-group{grid-template-columns:65px 1fr;gap:9px;padding:10px 0}.events{padding-left:12px}.event-dot{left:-17px}}
</style>
