<script>
  import Timeline from 'flowbite-svelte/Timeline.svelte';
  import TimelineItem from 'flowbite-svelte/TimelineItem.svelte';
  import { isSelected, messages } from './data.js';
  import Value from './Value.svelte';
  let { state: view } = $props();
  let query = $state(''), group = $state('');
  const options = $derived(view.props.options ?? {});
  const words = $derived(messages(options));
  const orientation = $derived(options.orientation === 'horizontal' ? 'horizontal' : 'vertical');
  const groups = $derived([...new Set(view.model.items.map((item) => item.group).filter(Boolean))]);
  const matching = $derived(view.model.items.filter((item) => (!group || item.group === group)
    && `${item.label} ${item.summary} ${item.group}`.toLowerCase().includes(query.trim().toLowerCase())));
  $effect(() => { if (group && !groups.includes(group)) group = ''; });
</script>

<section class="timeline-view" class:compact={options.compact} aria-label={options.title ?? words.timeline}>
  <header class="toolbar"><h2 class="view-title">{options.title ?? words.timeline}</h2><span class="count" role="status">{matching.length} {words.count}</span>
    <label class="search"><input aria-label={words.search} placeholder={words.search} type="search" bind:value={query} /></label>
    {#if groups.length > 1}<select aria-label={words.all} bind:value={group}><option value="">{words.all}</option>{#each groups as value}<option value={value}>{value.replace(/^@/, '')}</option>{/each}</select>{/if}
    <button class="action" onclick={() => view.select(null)}>{words.clear}</button>
  </header>
  {#if view.model.partial || view.model.invalid}<div class="notice" role="status">{view.model.partial ? words.partial : ''} {view.model.invalid ? `${view.model.invalid} ${words.invalid}` : ''}</div>{/if}
  <div class="entries" class:horizontal={orientation === 'horizontal'}>
    {#if !matching.length}<div class="empty">{words.empty}</div>{/if}
    {#key orientation}
      <Timeline order={orientation} class="cepheus-timeline">
        {#each matching as item, index (item.id)}
          <TimelineItem isLast={index === matching.length - 1} class="cepheus-event" data-id={item.id} data-selected={isSelected(item, view.selection)}>
            {#snippet orientationSlot()}<span class="marker" class:chosen={isSelected(item, view.selection)} aria-hidden="true"></span>{/snippet}
            <div class="event-content">
              <div class="when">
              {#if item.date || item.end}<div class="date">{#if item.date}<Value value={item.record[options.dateField ?? 'start']} />{:else}—{/if}{#if item.end} — <Value value={item.record[options.endField ?? 'end']} />{/if}</div>{/if}
              {#if item.group}<span class="group"><Value value={item.record[options.groupField]} /></span>{/if}
              </div><div class="story"><h3><button onclick={() => view.select(options.compact && view.selection?.id === item.id ? null : item.id)} aria-pressed={isSelected(item, view.selection)}>{item.label}</button></h3>
              {#if item.summary}<p class="summary">{item.summary}</p>{/if}
              {#if isSelected(item, view.selection) && item.details.length}<dl>{#each item.details as detail}<dt>{detail.label}</dt><dd><Value value={detail.raw} /></dd>{/each}</dl>{/if}
              {#if isSelected(item, view.selection)}<div class="sources">{#each item.links as url, sourceIndex}<a href={url} target="_blank" rel="noopener noreferrer">{words.source}{item.links.length > 1 ? ` ${sourceIndex + 1}` : ''} ↗</a>{/each}</div>{/if}
              </div>
            </div>
          </TimelineItem>
        {/each}
      </Timeline>
    {/key}
  </div>
  {#if options.caption}<footer class="caption">{options.caption}</footer>{/if}
</section>

<style>
  .timeline-view{background:var(--cp-bg);min-height:100%;color:var(--cp-fg)}
  .entries{padding:clamp(18px,3.5cqw,52px);max-width:1280px;margin:auto}
  .entries :global(.cepheus-timeline){margin:0;padding:0;list-style:none;border:0}
  .entries :global(.cepheus-event){position:relative;padding:0 0 0 24px;margin:0;border-left:1px solid var(--cp-line)}
  .entries :global(.cepheus-event>div[aria-hidden]){display:none}
  .marker{position:absolute;left:-5px;top:22px;width:9px;height:9px;border:2px solid var(--cp-line-strong);border-radius:50%;background:var(--cp-surface)}
  .marker.chosen{background:var(--cp-selected);border-color:var(--cp-accent)}
  .event-content{display:grid;grid-template-columns:minmax(100px,1fr) 3fr;gap:16px;border-top:1px solid var(--cp-line);padding:15px 0 23px;overflow-wrap:anywhere}
  .when{color:var(--cp-accent-ink)}.date{font:600 clamp(14px,2.3cqw,30px)/1.25 "IBM Plex Mono",monospace;letter-spacing:-.04em}.group{font-size:11px;color:var(--cp-muted)}
  .story h3{margin:0 0 4px;font-size:clamp(16px,2cqw,25px);letter-spacing:-.03em}.story button{font:inherit;color:inherit;border:0;padding:0;background:none;text-align:left}
  .summary{margin:0;max-width:78ch;white-space:pre-line;font-size:14px;line-height:1.75;color:var(--cp-muted)}
  .story dl{display:var(--cepheus-timeline-details-display,grid);grid-template-columns:minmax(75px,1fr) 4fr;gap:7px 14px;padding:12px;background:var(--cp-bg);font-size:13px}.story dt{color:var(--cp-muted)}.story dd{margin:0;white-space:pre-line}
  .sources{display:flex;gap:12px;flex-wrap:wrap}.sources a{color:var(--cp-accent-ink)}.compact .toolbar{display:none}
  .horizontal{overflow:auto;max-width:none}.horizontal :global(.cepheus-timeline){display:flex;gap:18px}.horizontal :global(.cepheus-event){flex:0 0 275px;border:0;padding:0}.horizontal .marker{display:none}.horizontal .event-content{display:block;border-top:3px solid var(--cp-line-strong)}.horizontal .when{margin-bottom:10px}
  @container(max-width:540px){.event-content{grid-template-columns:1fr;gap:5px}.entries{padding:16px}.entries :global(.cepheus-event){padding-left:14px}}
</style>
