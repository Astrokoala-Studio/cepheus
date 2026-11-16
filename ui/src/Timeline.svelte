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
          <TimelineItem isLast={index === matching.length - 1} color="green" class="cepheus-event" data-id={item.id} data-selected={isSelected(item, view.selection)}>
            {#snippet orientationSlot()}<span class="marker" class:chosen={isSelected(item, view.selection)} aria-hidden="true">{index + 1}</span>{/snippet}
            <div class="event-content">
              {#if item.date || item.end}<div class="date">{#if item.date}<Value value={item.record[options.dateField ?? 'start']} />{:else}—{/if}{#if item.end} — <Value value={item.record[options.endField ?? 'end']} />{/if}</div>{/if}
              {#if item.group}<span class="group"><Value value={item.record[options.groupField]} /></span>{/if}
              <h3><button onclick={() => view.select(options.compact && view.selection?.id === item.id ? null : item.id)} aria-pressed={isSelected(item, view.selection)}>{item.label}</button></h3>
              {#if item.summary}<p class="summary">{item.summary}</p>{/if}
              {#if isSelected(item, view.selection) && item.details.length}<dl>{#each item.details as detail}<dt>{detail.label}</dt><dd><Value value={detail.raw} /></dd>{/each}</dl>{/if}
              {#if isSelected(item, view.selection)}<div class="sources">{#each item.links as url, sourceIndex}<a href={url} target="_blank" rel="noopener noreferrer">{words.source}{item.links.length > 1 ? ` ${sourceIndex + 1}` : ''} ↗</a>{/each}</div>{/if}
            </div>
          </TimelineItem>
        {/each}
      </Timeline>
    {/key}
  </div>
  {#if options.caption}<footer class="caption">{options.caption}</footer>{/if}
</section>

<style>
  .timeline-view{border:1px solid #dce5e1;border-radius:12px;background:#fff;overflow:hidden}.entries{padding:24px 26px 4px 28px}.entries :global(.cepheus-timeline){margin:0;padding:0;list-style:none}.entries :global(.cepheus-event){margin:0 0 0 14px;padding:0 0 22px 20px;position:relative}.entries :global(.cepheus-event>div[aria-hidden]){background:#d8e5df}
  .marker{position:absolute;left:-13px;top:14px;display:grid;place-items:center;width:26px;height:26px;border:1px solid #b8cec3;background:#f6faf7;color:#648375;border-radius:50%;font-size:11px;font-weight:700;z-index:1}.marker.chosen{background:#257b69;color:white;border-color:#257b69}
  .event-content{border:1px solid #e1e7e2;border-radius:9px;padding:16px 18px;background:#fdfefc;overflow-wrap:anywhere}.entries :global(.cepheus-event[data-selected=true] .event-content){background:#f0f8f3;border-color:#83b09f;box-shadow:0 2px 8px #21583d08}
  .date{font-size:11px;color:#8b754f;letter-spacing:.04em}.group{font-size:10px;color:#7e9087}.event-content h3{margin:5px 0 7px;font-size:17px;line-height:1.5}.event-content h3 button{padding:0;background:none;border:0;color:#263f36;font:inherit;font-weight:650;text-align:left}.summary{font-size:13px;line-height:1.8;color:#66796f;margin:0;white-space:pre-line}
  dl{display:var(--cepheus-timeline-details-display,block);margin:16px 0 0;border-top:1px solid #d9e5dd;padding-top:11px}dt{font-size:10px;color:#7b8c81;margin-top:8px}dd{font-size:12px;line-height:1.75;margin:3px 0;color:#41594b;white-space:pre-line}.sources{display:flex;gap:14px;flex-wrap:wrap;font-size:11px;margin-top:12px}.sources:empty{display:none}.sources a{color:#28745e;text-underline-offset:4px}
  .horizontal{overflow-x:auto;padding-bottom:24px}.horizontal :global(.cepheus-timeline){display:flex;align-items:stretch;gap:18px;min-width:100%}.horizontal :global(.cepheus-event){flex:0 0 290px;margin:0;padding:32px 0 0;border-top:1px solid #d8e5df}.horizontal .marker{top:-13px;left:0}.horizontal .event-content{height:100%}
  @container(max-width:600px){.entries{padding:20px 14px 0 16px}.entries :global(.cepheus-event){padding-left:17px}.event-content{padding:14px}.search{flex-basis:100%}}
  .timeline-view.compact{border:0;border-radius:0}.compact .toolbar{display:none}.compact .entries{padding:10px 10px 0 17px}.compact .entries :global(.cepheus-event){padding:0 0 9px 14px;margin-left:9px}.compact .marker{width:18px;height:18px;left:-10px;top:10px;font-size:9px}.compact .event-content{padding:8px 11px;border-radius:6px}.compact .event-content h3{font-size:14px;margin:2px 0 3px}.compact .date,.compact .group{display:inline;font-size:10px;margin-right:8px}.compact .summary{font-size:12px;line-height:1.65}.compact :global(.cepheus-event:not([data-selected=true]) .summary){display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.compact .caption{padding:3px 8px;font-size:10px}.compact dl{margin-top:9px;padding-top:4px}.compact .sources{margin-top:7px}.compact .horizontal :global(.cepheus-event){padding:20px 0 0;margin:0}.compact .horizontal .marker{top:-10px;left:0}
</style>


