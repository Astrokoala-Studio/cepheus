<script>
  import { seriesScale, seriesPaint } from '../../web/themes/series.js';
  import { calendarWindow, day, isoDay } from './schedule-data.js';
  import TemplateHeading from './TemplateHeading.svelte';
  import Value from './Value.svelte';
  import { refs } from './data.js';
  import ItemFacts from './ItemFacts.svelte';
  let { state: view } = $props();
  let scale = $state('fit'), page = $state(0), showLinks = $state(true), owner = $state('');
  const options = $derived(view.props.options ?? {});
  const zh = $derived((options.locale ?? document.documentElement.lang).startsWith('zh'));
  const model = $derived(view.model);
  const groups = $derived([...new Set(model.tasks.map(t=>t.item.group).filter(Boolean))]);
  const filter = $derived(groups.includes(owner) ? owner : '');
  const tasks = $derived(model.tasks.filter(t => !filter || t.item.group === filter));
  const window = $derived(calendarWindow(model.first,model.last,scale,page));
  const selected = $derived(tasks.find(t => t.item.id === view.selection?.id));
  const palette = $derived(seriesScale(groups));
  const taskColor = group => seriesPaint(palette.get(group) ?? 'muted');
  const rowHeight = 50;
  const position = stamp => Math.max(0,Math.min(1,(stamp-window.from)/(window.until-window.from)));
  const onAxis = t => t.scheduled && t.end >= window.from && t.start < window.until;
  const lookup = $derived(new Map(model.tasks.map(t => [t.item.id,t])));
  const external = $derived.by(() => {
    if (!selected) return [];
    const result=[];
    for (const field of options.relations ?? options.referenceFields ?? []) {
      for (const id of refs(selected.item.record[field])) if (!lookup.has(id)) result.push({field,id});
    }
    return result;
  });
  const wires = $derived.by(() => {
    const rows = new Map(tasks.map((task,i) => [task.item.id,{task,i}]));
    const drawn = [];
    for (const edge of model.edges) {
      const a=rows.get(edge.source), b=rows.get(edge.target);
      if (!a || !b || !onAxis(a.task) || !onAxis(b.task) || a.task.end+day > window.until || b.task.start < window.from) continue;
      const x = position(a.task.end+day)*960+20, end = position(b.task.start)*960+20;
      const y = a.i*rowHeight+25, dest = b.i*rowHeight+25;
      const gutter = y + (dest>=y ? 21 : -21);
      const path = 'M'+x+' '+y+'h8V'+gutter+'H'+(end-8)+'V'+dest+'H'+end;
      drawn.push({edge,path});
    }
    return drawn;
  });
  function changeScale(value) { scale=value; page=0; }
  function reveal(id) {
    const task=lookup.get(id);
    if (!task) return;
    if (owner && owner !== task.item.group) owner='';
    if (task.scheduled && scale !== 'fit') page=Math.floor((task.start-model.first)/day/(scale==='day'?14:84));
    view.select(id);
  }
</script>

<section class="work plan">
  <TemplateHeading {view} fallback={zh ? '项目排期' : 'Delivery schedule'}>
    {#if groups.length>1}<select aria-label={zh ? '筛选负责人' : 'Filter owner'} value={filter} onchange={e=>owner=e.currentTarget.value}>
      <option value="">{zh ? '全部负责人' : 'All owners'}</option>{#each groups as group}<option value={group}>{group}</option>{/each}
    </select>{/if}
    <div class="segmented">{#each [['fit',zh?'完整周期':'Fit'],['day',zh?'日':'Day'],['week',zh?'周':'Week']] as [id,label]}
      <button aria-pressed={scale===id} onclick={()=>changeScale(id)}>{label}</button>{/each}
    </div>
  </TemplateHeading>
  <div class="planner">
    <div class="panel-bar">
      <div class="range">{#if model.first!==null}<time>{isoDay(window.from)}</time><span> → </span><time>{isoDay(window.until-day)}</time>{:else}{zh?'日期待确认':'Unscheduled'}{/if}</div>
      <div class="plan-controls">
        {#if window.pages>1}<button class="quiet" aria-label={zh?'上一周期':'Previous period'} disabled={!window.page} onclick={()=>page=window.page-1}>‹</button><span class="meta">{window.page+1} / {window.pages}</span><button class="quiet" aria-label={zh?'下一周期':'Next period'} disabled={window.page+1>=window.pages} onclick={()=>page=window.page+1}>›</button>{/if}
        {#if model.edges.length}<label><input type="checkbox" bind:checked={showLinks}/> {zh ? '显示依赖连线' : 'Show dependency lines'}</label>{/if}
      </div>
    </div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users can scroll this region.) -->
    <div class="plan-scroll" role="region" aria-label={zh?'排期表':'Schedule grid'} tabindex="0">
      <div class="board" style:--axis-min={Math.max(330,window.ticks.length*38)+'px'}>
        <div class="axis-left">{zh?'任务 / 负责人':'Task / Owner'}</div>
        <div class="calendar-head"><div class="months">{#each window.bands as m}<span style:left={m.left+'%'} style:width={m.width+'%'}>{m.label}</span>{/each}</div>
          <div class="ruler">{#each window.ticks as tick}<div class:off={tick.weekend} style:left={tick.left+'%'} style:width={tick.width+'%'}>{tick.label}</div>{/each}</div>
        </div>
        <div class="labels">
          {#each tasks as t (t.item.id)}
            <button class="task" class:active={t===selected} aria-pressed={t===selected} onclick={()=>view.select(t===selected ? null : t.item.id)}>
              <i style:background={taskColor(t.item.group)}></i><span><strong>{t.item.label}</strong>{#if t.item.group}<small>{t.item.group}</small>{/if}</span>
            </button>
          {/each}
        </div>
        <div class="chart">
          <div class="axis-body">
            {#each window.ticks as tick}<i class="guide" class:off={tick.weekend} style:left={tick.left+'%'} style:width={tick.width+'%'}></i>{/each}
            {#each tasks as t (t.item.id)}
              <div class="track" class:active={t===selected}>
                {#if onAxis(t)}
                  <button class="bar" class:chosen={t===selected} style:--color={taskColor(t.item.group)}
                    style:left={position(t.start)*100+'%'} style:width={(position(t.end+day)-position(t.start))*100+'%'}
                    aria-label={t.item.label+' · '+t.item.date+' → '+(t.item.end || t.item.date)}
                    title={t.item.label+' · '+t.item.date+' → '+(t.item.end || t.item.date)}
                    onclick={()=>view.select(t===selected ? null : t.item.id)}><span>{Math.round((t.end-t.start)/day)+1}{zh?' 天':' d'}</span></button>
                {:else if !t.scheduled}<small>{zh?'日期待确认':'Unscheduled'}</small>{/if}
              </div>
            {/each}
          </div>
          {#if tasks.length && showLinks}<svg class="wires" viewBox={'0 0 1000 '+tasks.length*rowHeight} preserveAspectRatio="none" aria-hidden="true">
            <defs><marker id="dependency-end" viewBox="0 0 6 6" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0 6 3 0 6z" fill="var(--cp-muted)"/></marker></defs>
            {#each wires as wire}<path class="link" class:muted={selected && wire.edge.source!==selected.item.id && wire.edge.target!==selected.item.id} d={wire.path} marker-end="url(#dependency-end)"/>{/each}
          </svg>{/if}
        </div>
      </div>
    </div>
    {#if !tasks.length}<p class="empty">{zh?'没有排期条目':'No tasks'}</p>{/if}
    <div class="status"><span>{model.scheduled} / {model.tasks.length} {zh?'项已排期':'scheduled'}</span>{#if model.first!==null}<span>{Math.round((model.last-model.first)/day)+1} {zh?'个日历日':'calendar days'}</span>{/if}</div>
  </div>
  {#if selected}<div class="detail">
    <ItemFacts item={selected.item} {zh}/>
    <div><h4>{zh?'计划日期':'Planned dates'}</h4><p class="num">{selected.item.date || '—'} → {selected.item.end || selected.item.date || '—'}</p></div>
    {#each [['target','source',zh?'前置':'Predecessors'],['source','target',zh?'后续':'Successors']] as [match,key,title]}
      <div><h4>{title}</h4>{#each model.edges.filter(e=>e[match]===selected.item.id) as e}
        <button class="dep" onclick={()=>reveal(e[key])}>{e.label} · {lookup.get(e[key])?.item.label} ↗</button>
      {:else}<span class="meta">—</span>{/each}</div>
    {/each}
    {#if external.length}<div><h4>{zh?'范围外的后续':'Outside this query'}</h4>
      {#each external as link}<p>{link.field} · <Value value={{$ref:link.id}}/></p>{/each}
    </div>{/if}
  </div>{/if}
  {#if model.omitted}<p class="footnote">{model.omitted} {zh?'条关系端点未载入':'links with unloaded endpoints'}</p>{/if}
  {#if options.caption}<p class="footnote">{options.caption}</p>{/if}
</section>

<style>
  .planner{background:var(--cp-surface);border:1px solid var(--cp-line);border-radius:9px;overflow:hidden}.panel-bar{background:var(--cp-panel);color:var(--cp-fg);border:0}.range{font:600 16px var(--mono);letter-spacing:-.035em}.range span{color:var(--cp-muted)}
  .plan-controls,.plan-controls label{display:flex;gap:8px;align-items:center}.plan-controls label{font-size:12px;cursor:pointer}.plan-controls .meta{color:var(--cp-muted)}.plan-controls input{accent-color:var(--cp-accent)}
  .plan-scroll{overflow:auto;max-height:65vh}.board{min-width:calc(175px + var(--axis-min));display:grid;grid-template-columns:clamp(175px,19cqw,290px) minmax(var(--axis-min),1fr)}
  .axis-left,.labels{position:sticky;left:0;z-index:3;border-right:1px solid var(--cp-line);background:var(--cp-surface)}.axis-left,.calendar-head{position:sticky;top:0;z-index:4;height:53px;background:var(--cp-bg);border-bottom:1px solid var(--cp-line)}
  .axis-left{padding:15px 18px;font-weight:650;z-index:5}.calendar-head{padding:0 2%}.months,.ruler{position:relative;height:26px}.months span,.ruler div{position:absolute;top:0;padding:5px 4px;white-space:nowrap;font:11px/16px var(--mono);overflow:hidden}.months{border-bottom:1px solid var(--cp-line)}.months span{font-weight:650;max-width:100%}.ruler div{border-left:1px solid var(--cp-line)}.off{background:var(--cp-bg)}
  .task{display:flex;align-items:center;gap:9px;padding:5px 12px;width:100%;height:50px;border:0;border-bottom:1px solid var(--cp-line);background:var(--cp-surface);text-align:left}.task.active,.task:hover{background:var(--cp-selected)}.task i{width:3px;height:24px;border-radius:2px;flex:none}
  .task span{min-width:0}.task strong,.task small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.task strong{font-size:13px}.task small,.track small{font-size:11px;color:var(--cp-muted)}
  .chart{position:relative;background:var(--cp-surface)}.axis-body{position:relative;margin:0 2%}.guide{position:absolute;inset-block:0;border-left:1px solid var(--cp-line);pointer-events:none}.track{position:relative;height:50px;border-bottom:1px solid var(--cp-line)}.track.active{background:var(--cp-selected)}.track small{position:relative;top:14px;padding:2px 6px;background:var(--cp-bg)}
  .bar{position:absolute;z-index:2;top:12px;height:26px;min-width:3px;padding:0 4px;overflow:hidden;white-space:nowrap;border:1px solid var(--color);border-radius:4px;background:color-mix(in srgb,var(--color) 20%,var(--cp-surface));box-shadow:inset 3px 0 var(--color);color:var(--cp-fg);font:600 11px var(--mono)}.bar.chosen,.bar:hover{outline:2px solid var(--color);outline-offset:1px}
  .wires{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:1}.link{stroke:var(--cp-muted);stroke-width:1.35;fill:none;vector-effect:non-scaling-stroke}.link.muted{opacity:.18}
  .status{display:flex;align-items:center;justify-content:space-between;padding:8px 16px;font:11px var(--mono);color:var(--cp-muted);border-top:1px solid var(--cp-line)}
  .detail{margin-top:14px;padding:18px;display:grid;grid-template-columns:minmax(210px,1.4fr) repeat(3,minmax(110px,1fr));gap:18px;background:var(--cp-surface);border:1px solid var(--cp-line);border-left:3px solid var(--cp-accent);border-radius:5px;overflow-wrap:anywhere}.detail h4{font-size:12px;margin:0 0 7px;color:var(--cp-muted)}.detail p.num{font-size:12px}.dep{display:block;margin:4px 0;border:0;padding:0;background:transparent;text-align:left;font-size:12px;color:var(--cp-fg)}
  @container(max-width:780px){.detail{grid-template-columns:1fr 1fr}.range{font-size:14px}.board{grid-template-columns:138px minmax(var(--axis-min),1fr);min-width:calc(138px + var(--axis-min))}}
</style>
