<script>
  import dagre from '@dagrejs/dagre';
  import { valueText } from './data.js';

  let { view, zh, nodes } = $props();

  let width = $state(840), height = $state(520);
  let netEl = $state(null);
  let pop = $state(null);
  // 直接开后就能选中一个人：present.html?...&viewmodel=…#pick=林时
  const startPick = () => { const m = /(?:^|[#&])pick=([^&]+)/.exec(globalThis.location?.hash ?? ''); return m ? decodeURIComponent(m[1]) : null; };
  let picked = $state(startPick());
  const ORDER = ['年龄', '工作', '住所', '背景故事'];
  const card = $derived.by(() => {
    const item = picked ? nodes.get(picked) : null;
    if (!item) return null;
    const fields = Object.entries(item.record ?? {})
      .filter(([key, value]) => !key.startsWith('$') && value != null)
      .map(([key, value]) => ({key, label: key, value: valueText(value)}))
      .filter(field => field.value);
    fields.sort((a, b) => (ORDER.indexOf(a.key) + 1 || 99) - (ORDER.indexOf(b.key) + 1 || 99));
    return {item, fields};
  });
  const CARD_W = 88, CARD_H = 88;

  // Layered (Sugiyama-style) layout through dagre: it orders rows to keep
  // crossings down and hands back bend points, so no wire runs through a card.
  const layout = $derived(build(nodes, view.model.edges));
  const scale = $derived(Math.min(1, Math.max(.55, Math.min((width - 6) / layout.width, (height - 6) / layout.height))));

  function build(items, links) {
    const graphic = new dagre.graphlib.Graph({directed: true});
    graphic.setGraph({rankdir: 'LR', nodesep: 18, ranksep: 58, marginx: 8, marginy: 8});
    graphic.setDefaultEdgeLabel(() => ({}));
    for (const id of items.keys()) graphic.setNode(id, {width: CARD_W, height: CARD_H});
    const valid = links.filter(e => items.has(e.source) && items.has(e.target));
    const wired = new Map();
    for (const e of valid) {
      const key = e.source + '→' + e.target;
      if (wired.has(key)) continue;
      wired.set(key, e);
      graphic.setEdge(e.source, e.target, {label: e.label ?? ''});
    }
    dagre.layout(graphic);

    const linked = new Set(wired.size ? [...wired.keys()].flatMap(key => key.split('→')) : []);
    const cards = [...items.keys()].filter(id => linked.has(id)).map(id => {
      const node = graphic.node(id);
      return {id, x: node.x - CARD_W / 2, y: node.y - CARD_H / 2, width: CARD_W, height: CARD_H};
    });

    // 一条线都没有的人（开局还不认识）不进分层，单独排一行，免得线从他们身上穿过去
    const graph = graphic.graph();
    const lonely = [...items.keys()].filter(id => !linked.has(id));
    const lonelyY = Math.max(graph.height ?? 0, 120) + 58;
    lonely.forEach((id, i) => cards.push({id, x: 8 + i * (CARD_W + 18), y: lonelyY, width: CARD_W, height: CARD_H, lonely: true}));

    const edges = [...wired.values()].map(e => {
      const points = graphic.edge(e.source, e.target)?.points ?? [];
      const mid = points.length ? points[Math.floor(points.length / 2)] : null;
      return {edge: e, path: smooth(points), label: mid};
    }).filter(link => link.path && link.label);

    const lonelyWidth = lonely.length ? 16 + lonely.length * (CARD_W + 18) : 0;
    return {width: Math.max(graph.width ?? 0, lonelyWidth, 240),
      height: lonely.length ? lonelyY + CARD_H + 26 : Math.max(graph.height ?? 0, 240), cards, edges, lonely};
  }

  // 点哪个人，就在他旁边弹出人物卡；点空白或再点一次收起
  function popAt(rect) {
    if (!rect || !netEl) return;
    const base = netEl.getBoundingClientRect();
    const W = 300;
    let left = rect.right - base.left + 12;
    if (left + W > netEl.clientWidth - 8) left = Math.max(8, rect.left - base.left - W - 12);
    const top = Math.max(8, Math.min(rect.top - base.top - 6, netEl.clientHeight - 140));
    pop = {x: left, y: top};
  }
  function toggle(id, event) {
    picked = picked === id ? null : id;
    if (!picked) { pop = null; return; }
    popAt(event?.currentTarget?.getBoundingClientRect());
  }
  // 点空白或按 Esc 收起（延后一帧挂监听，避免打开的这一下自己把自己关掉）
  $effect(() => {
    if (!pop) return;
    const away = (e) => {
      if (!e.target?.closest?.('.net-card') && !e.target?.closest?.('.net-pop')) { picked = null; pop = null; }
    };
    const esc = (e) => { if (e.key === 'Escape') { picked = null; pop = null; } };
    const timer = setTimeout(() => document.addEventListener('click', away));
    document.addEventListener('keydown', esc);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('click', away);
      document.removeEventListener('keydown', esc);
    };
  });
  $effect(() => {
    if (!picked) { pop = null; return; }
    if (pop || !netEl || !layout.cards.length) return;   // 等节点真的画出来再定位
    const hit = [...netEl.querySelectorAll('.net-card')].find(btn => btn.dataset.cid === picked);
    if (hit) popAt(hit.getBoundingClientRect());
  });

  // 好感度 −100…100 → 线宽、颜色、虚实。极端粗细约 3 倍，接近 0 是细虚线。
  function favor(link) {
    const raw = link.edge.record?.['好感度'];
    const detail = (link.edge.details ?? []).find(d => d.label === '好感度');
    const value = Number(raw ?? detail?.raw ?? detail?.value);
    return Number.isFinite(value) ? Math.max(-100, Math.min(100, value)) : 0;
  }
  function tone(value) { return value <= -12 ? 'bad' : value >= 12 ? 'good' : 'zero'; }
  function weight(value) { return 1 + Math.abs(value) / 100 * 3; }

  // Catmull-Rom → cubic Bézier, so dagre's bend points read as one soft curve.
  function smooth(points) {
    if (points.length < 2) return '';
    const pts = points.map(p => ({x: p.x, y: p.y}));
    let d = 'M ' + pts[0].x + ' ' + pts[0].y;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? pts[i + 1];
      const c1 = {x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6};
      const c2 = {x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6};
      d += ' C ' + c1.x + ' ' + c1.y + ' ' + c2.x + ' ' + c2.y + ' ' + p2.x + ' ' + p2.y;
    }
    return d;
  }
</script>

<div class="net" bind:this={netEl} bind:clientWidth={width} bind:clientHeight={height} role="region" aria-label={zh ? '关系网' : 'Relation network'}>
  <div class="net-plane" style:width={layout.width * scale + 'px'} style:height={layout.height * scale + 'px'}>
    <svg viewBox={'0 0 ' + layout.width + ' ' + layout.height} width={layout.width * scale} height={layout.height * scale} role="group" aria-label={zh ? '全部关系' : 'All relations'}>
      <defs>
        <marker id="net-arrow-good" viewBox="0 0 8 8" refX="7.5" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 8 4 0 8z" fill="var(--cp-accent-ink)"/></marker>
        <marker id="net-arrow-zero" viewBox="0 0 8 8" refX="7.5" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 8 4 0 8z" fill="var(--cp-muted)"/></marker>
        <marker id="net-arrow-bad" viewBox="0 0 8 8" refX="7.5" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 8 4 0 8z" fill="var(--cp-danger-ink)"/></marker>
      </defs>
      {#each layout.edges as link}
        {@const value = favor(link)}
        {@const kind = tone(value)}
        <path class="net-wire" class:good={kind === 'good'} class:bad={kind === 'bad'} class:zero={kind === 'zero'}
          d={link.path} style:stroke-width={weight(value)}
          stroke-dasharray={kind === 'zero' ? '5 5' : null}
          marker-end={'url(#net-arrow-' + kind + ')'} title={'好感度 ' + value}/>
        {#if link.edge.label}<text class="net-label" class:bad-text={kind === 'bad'} x={link.label.x} y={link.label.y - 9} text-anchor="middle" dominant-baseline="middle">{link.edge.label}</text>{/if}
      {/each}
      {#if layout.lonely.length}
        <text class="net-lonely-label" x="8" y={layout.height - CARD_H - 40}>{zh ? '开局还不认识' : 'Not yet known'}</text>
      {/if}
      {#each layout.cards as card}
        {@const item = nodes.get(card.id)}
        <foreignObject x={card.x} y={card.y} width={card.width} height={card.height}>
          <button class="net-card" class:active={item.id === picked} data-cid={item.id} onclick={(e) => toggle(item.id, e)} title={item.label}>
            <small>{item.type === '主角' ? (zh ? '主角' : 'Protagonist') : (item.group || item.type || '')}</small><strong>{item.label}</strong>
          </button>
        </foreignObject>
      {/each}
    </svg>
  </div>
  {#if card && pop}
    <div class="net-pop" role="dialog" aria-label={zh ? '人物卡' : 'Record card'} style:left={pop.x + 'px'} style:top={pop.y + 'px'}>
      <header><small>{card.item.type || card.item.group || ''}</small><button class="net-pop-close" title={zh ? '关闭' : 'Close'} onclick={() => { picked = null; pop = null; }}>×</button><h3>{card.item.label}</h3></header>
      <dl>{#each card.fields as field}<dt>{field.label}</dt><dd class:prose={field.key === '背景故事'}>{field.value}</dd>{/each}</dl>
    </div>
  {/if}
  {#if !layout.edges.length}<p class="net-empty">{zh ? '还没有任何关系' : 'No relations yet'}</p>{/if}
</div>

<style>
  .net { position: absolute; inset: 0; overflow: auto; overscroll-behavior: contain; outline-offset: -3px !important;
    background-color: var(--cp-bg); background-image: radial-gradient(circle, var(--cp-line) .85px, transparent .95px); background-size: 19px 19px; }
  .net-plane { display: grid; place-items: center; min-width: 100%; min-height: 100% }
  .net svg { display: block; max-width: none }
  .net-wire { fill: none; vector-effect: non-scaling-stroke }
  .net-wire.good { stroke: var(--cp-accent-ink) }
  .net-wire.bad { stroke: var(--cp-danger-ink) }
  .net-wire.zero { stroke: var(--cp-muted); opacity: .85 }
  .net-label.bad-text { fill: var(--cp-danger-ink) }
  .net-lonely-label { font: 600 11px Inter, "Noto Sans CJK SC", system-ui, sans-serif; fill: var(--cp-muted); letter-spacing: .04em }
  .net-label { font: 600 11.5px Inter, "Noto Sans CJK SC", "Microsoft YaHei", system-ui, sans-serif; fill: var(--cp-fg);
    paint-order: stroke; stroke: var(--cp-bg); stroke-width: 4px; stroke-linejoin: round; pointer-events: none }
  .net-card { display: flex; flex-direction: column; justify-content: center; align-items: flex-start; gap: 4px;
    width: 100%; height: 100%; min-width: 0; padding: 6px 10px; text-align: left; overflow: hidden; line-height: 1.25;
    border-radius: 9px; background: var(--cp-surface); border: 1px solid var(--cp-line-strong); color: var(--cp-fg) }
  .net-card:hover { border-color: var(--cp-accent-ink); background: var(--cp-hover) }
  .net-card.active { border-color: var(--cp-accent-ink); background: var(--cp-selected) }
  .net-card small { color: var(--cp-muted); font-size: 10.5px }
  .net-card strong { font-size: 14.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100% }
  .net-card:focus-visible { outline-offset: -4px }
  .net-pop { position: absolute; z-index: 3; width: min(300px, 62vw); max-height: 62vh; overflow: auto;
    padding: 12px 14px; border: 1px solid var(--cp-line-strong); border-radius: 10px;
    background: var(--cp-surface); box-shadow: 0 10px 30px var(--cp-shadow) }
  .net-pop header { position: relative; padding-right: 20px }
  .net-pop header small { color: var(--cp-muted); font-size: 10.5px }
  .net-pop header h3 { margin: 2px 0 9px; font-size: 16px; font-weight: 650; color: var(--cp-fg) }
  .net-pop-close { position: absolute; top: -2px; right: -6px; width: 22px; height: 22px; padding: 0; line-height: 1;
    font-size: 15px; color: var(--cp-muted); background: transparent; border: 0; border-radius: 5px; cursor: pointer }
  .net-pop-close:hover { background: var(--cp-hover); color: var(--cp-fg) }
  .net-pop dl { display: grid; grid-template-columns: 50px 1fr; gap: 6px 10px; margin: 0 }
  .net-pop dt { color: var(--cp-muted); font-size: 11.5px; line-height: 1.6 }
  .net-pop dd { margin: 0; color: var(--cp-fg); font-size: 12.5px; line-height: 1.6; overflow-wrap: anywhere }
  .net-pop dd.prose { color: var(--cp-muted) }
  .net-empty { position: absolute; inset: auto 0 40% 0; text-align: center; color: var(--cp-muted); font-size: 13px }
</style>
