import { rows, display, isMissing } from '/cepheus/client.js';

import { userTheme, themeChange } from '../theme.js';
import { seriesScale, seriesPaint } from '../themes/series.js';
const hashString = (value) => {
  let hash = 2166136261;
  for (const code of String(value)) hash = Math.imul(hash ^ code.codePointAt(0), 16777619);
  return hash >>> 0;
};
const text = (value, fallback = '') => value == null || isMissing(value) ? fallback : display(value);
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function references(value) {
  if (Array.isArray(value)) return value.flatMap(references);
  return value && typeof value === 'object' && typeof value.$ref === 'string' ? [value.$ref] : [];
}

// Normalize supplied view-model outputs; this module never fetches model data.
export function graphData(data, options = {}) {
  const nodes = new Map(), edges = new Map();
  const aliases = (kind) => options[`${kind.slice(0, -1)}Aliases`] ?? [kind];
  for (const alias of aliases('nodes')) {
    for (const record of rows(data[alias])) {
      if (typeof record.$id !== 'string') continue;
      const previous = nodes.get(record.$id);
      const merged = { ...previous?.record };
      for (const [key, value] of Object.entries(record)) if (!isMissing(value) || !(key in merged)) merged[key] = value;
      nodes.set(record.$id, { id: record.$id, label: text(merged[options.labelField ?? '名称'], record.$id),
        type: text(merged.$type, '对象'), record: merged, kind: 'object', partial: false });
    }
  }
  function edge(source, target, meanings, membership = false) {
    if (typeof source !== 'string' || typeof target !== 'string') return;
    const key = JSON.stringify([source, target, membership]);
    const entry = edges.get(key) ?? { source, target, meanings: [], membership };
    entry.meanings = [...new Set([...entry.meanings, ...meanings])];
    edges.set(key, entry);
  }
  for (const alias of aliases('edges')) {
    for (const record of rows(data[alias])) {
      const meaning = record[options.edgeLabelField ?? '语义类型'];
      edge(record.$source, record.$target, Array.isArray(meaning) ? meaning.map((v) => text(v)).filter(Boolean) : [text(meaning, '关系')]);
    }
  }
  for (const node of nodes.values()) {
    for (const field of options.relations ?? options.referenceFields ?? []) {
      const override = options.relationOverrides?.[field];
      const label = typeof override === 'string' ? override : override?.label ?? field;
      for (const target of references(node.record[field])) edge(node.id, target, label ? [label] : []);
    }
  }
  for (const alias of aliases('groups')) {
    for (const record of rows(data[alias])) {
      if (typeof record.$id !== 'string') continue;
      nodes.set(record.$id, { id: record.$id, label: text(record.名称, record.$id), type: '群体', kind: 'group', record, partial: false });
      // A group is a hub with membership links, never inferred pairwise links.
      for (const member of record.$members ?? []) edge(record.$id, member, ['成员'], true);
    }
  }
  if (options.includeEndpoints) {
    for (const entry of edges.values()) for (const id of [entry.source, entry.target]) {
      if (!nodes.has(id)) nodes.set(id, { id, label: id, type: '未展开', kind: 'object', record: { $id: id }, partial: true });
    }
  }
  const visibleEdges = [...edges.values()].filter((entry) => nodes.has(entry.source) && nodes.has(entry.target));
  return { nodes: [...nodes.values()], edges: visibleEdges, omittedEdges: edges.size - visibleEdges.length,
    partial: Object.values(data).some((dataset) => dataset?.truncated) };
}

const style = `
  :host{display:block;position:relative;height:100%;min-height:320px;min-width:0;container-type:inline-size;color:var(--cp-fg);color-scheme:inherit;font:13px ui-sans-serif,system-ui,-apple-system,"Microsoft YaHei",sans-serif}
  *{box-sizing:border-box} [hidden]{display:none!important} button,input,select{font:inherit} button,select{cursor:pointer}
  button:focus-visible,input:focus-visible,select:focus-visible,canvas:focus-visible{outline:2px solid var(--cp-accent-ink);outline-offset:3px}
  .view{height:100%;display:grid;grid-template-rows:auto minmax(0,1fr) auto;background:var(--cp-bg);overflow:hidden;border:1px solid var(--cp-line-strong);border-radius:inherit}
  .toolbar{display:flex;align-items:center;gap:14px;padding:13px 18px;border-bottom:1px solid var(--cp-line-strong);background:var(--cp-bg);position:relative;z-index:3;flex-wrap:wrap}
  .title{font-weight:600;letter-spacing:.03em;white-space:nowrap}.title::before{content:'';display:inline-block;width:8px;height:18px;background:var(--cp-accent);vertical-align:middle;margin-right:10px}
  .count{font-size:11px;color:var(--cp-muted);white-space:nowrap}.search-wrap{margin-left:auto;position:relative;min-width:140px;width:clamp(160px,26%,300px)}
  input{width:100%;height:34px;padding:0 12px;background:var(--cp-surface);color:var(--cp-fg);border:1px solid var(--cp-line-strong);border-radius:4px}
  select{height:34px;max-width:120px;background:var(--cp-surface);color:var(--cp-fg);border:1px solid var(--cp-line-strong);border-radius:4px;padding:0 9px;font-size:11px}
  .results{position:absolute;top:41px;left:0;right:0;max-height:300px;overflow:auto;background:var(--cp-surface);border:1px solid var(--cp-line-strong);border-radius:4px;box-shadow:0 16px 30px var(--cp-shadow)}
  .result{display:flex;gap:10px;width:100%;padding:10px 12px;border:0;background:none;color:var(--cp-fg);text-align:left}.result:hover,.result:focus{background:var(--cp-hover)}.result small{color:var(--cp-muted);margin-left:auto}
  .no-results{padding:14px;color:var(--cp-muted);font-size:12px}.stage{position:relative;min-height:0;overflow:hidden}.canvas{width:100%;height:100%;display:block;cursor:grab;touch-action:none}.canvas.dragging{cursor:grabbing}
  .legend{position:absolute;top:18px;left:18px;display:flex;gap:9px 15px;flex-wrap:wrap;max-width:min(70%,650px);pointer-events:none;font-size:10px;color:var(--cp-muted)}
  .key{white-space:nowrap}.key i{display:inline-block;width:6px;height:6px;border-radius:50%;margin-right:5px}
  .card{position:absolute;width:250px;max-width:calc(100% - 24px);padding:15px;border:1px solid var(--cp-line-strong);border-radius:10px;background:color-mix(in srgb,var(--cp-panel) 97%,transparent);box-shadow:0 14px 40px var(--cp-shadow);z-index:2;pointer-events:none;overflow-wrap:anywhere}
  .card .eyebrow{color:var(--cp-accent-ink);font-size:10px;letter-spacing:.12em}.card h3{margin:7px 0 10px;font-size:18px}.card p{margin:8px 0;color:var(--cp-muted);font-size:12px;line-height:1.7;white-space:pre-line}.card .links{color:var(--cp-muted);font-size:11px;line-height:1.8}
  .detail{position:absolute;right:18px;top:18px;width:270px;max-height:calc(100% - 90px);overflow:auto;pointer-events:auto}.detail .close{float:right;background:none;border:0;color:var(--cp-muted);font-size:19px;line-height:1;padding:0 2px}
  .detail .relation{padding-top:6px;border-top:1px solid color-mix(in srgb,var(--cp-line) 5%,transparent);margin-top:6px}.detail .relation button{background:none;border:0;color:var(--cp-muted);text-align:left;padding:0}.detail .relation small{color:var(--cp-muted);font-size:10px;display:block;margin:3px 0 0}
  .controls{position:absolute;bottom:18px;display:flex;gap:6px;z-index:2}.left{left:18px}.right{right:18px}.tool{width:34px;height:34px;border:1px solid var(--cp-line-strong);border-radius:4px;background:color-mix(in srgb,var(--cp-panel) 91%,transparent);color:var(--cp-muted);font-size:17px}.tool:hover,.tool[aria-pressed=true]{color:var(--cp-accent-ink);border-color:var(--cp-accent)}
  .hint{position:absolute;bottom:26px;left:50%;transform:translateX(-50%);font-size:11px;color:var(--cp-muted);pointer-events:none;white-space:nowrap}
  .empty{position:absolute;inset:0;display:grid;place-content:center;text-align:center;padding:24px;pointer-events:none}.empty h3{font-size:18px;font-weight:500}.empty p{color:var(--cp-muted);line-height:1.7}
  .footer{display:flex;justify-content:space-between;gap:12px;padding:9px 18px;border-top:1px solid var(--cp-line-strong);color:var(--cp-muted);font-size:10px;line-height:1.5}.notice{color:var(--cp-warning-ink)}
  .atlas{min-height:0;min-width:0;display:flex}.atlas .stage{flex:1;min-width:0}
  .cluster-index{width:clamp(156px,18cqw,245px);flex:none;overflow:auto;background:var(--cp-panel);border-right:1px solid var(--cp-line-strong);padding:18px 12px}.cluster-index h3{margin:0 5px 12px;font-size:15px;color:var(--cp-muted)}
  .cluster-key{display:flex;align-items:center;gap:8px;width:100%;padding:10px 8px;border:0;border-bottom:1px solid var(--cp-line-strong);background:transparent;color:var(--cp-muted);text-align:left;font-size:13px}.cluster-key i{width:8px;height:8px;flex:none;border-radius:50%}.cluster-key b{margin-left:auto;font:12px ui-monospace,monospace;color:var(--cp-muted)}.cluster-key[aria-pressed=true]{background:var(--cp-accent);color:var(--cp-on-accent)}.cluster-members{display:grid;padding:3px 0 8px 24px}.cluster-members button{padding:5px 2px;border:0;background:transparent;color:var(--cp-muted);text-align:left;font-size:12px}
  .toolbar,.footer{background:var(--cp-surface)}.toolbar .title::before{display:none}.title{font-size:18px;white-space:normal;overflow-wrap:anywhere}.detail{background:var(--cp-panel);border-color:var(--cp-line-strong)}.view input,.view select,.tool{background:var(--cp-surface);color:var(--cp-fg);border-color:var(--cp-line-strong)}
  @container(max-width:700px){.atlas{flex-direction:column}.cluster-index{width:100%;padding:4px 7px;display:flex;align-items:center;gap:7px;border:0;border-bottom:1px solid var(--cp-line-strong);overflow:auto}.cluster-index h3{flex:none;margin:0;font-size:11px}.index-keys,.cluster-members{display:flex;gap:4px;align-items:center}.cluster-key,.cluster-members button{width:auto;white-space:nowrap;border:1px solid var(--cp-line-strong);border-radius:3px;padding:4px 6px;font-size:11px}.cluster-key b{font-size:10px}.cluster-members{padding:0}}
  @container(max-width:650px){.toolbar{gap:9px;padding:11px 12px}.title{font-size:12px}.count{font-size:10px}.search-wrap{order:3;flex:1 1 calc(100% - 110px);min-width:0;width:auto;margin-left:0}select{order:4}.legend{left:12px;top:12px;max-width:90%;gap:7px 12px}.detail{right:12px;top:auto;bottom:60px;width:calc(100% - 24px);max-height:42%}.hint{display:none}.footer{padding:8px 12px;flex-wrap:wrap}.controls{bottom:14px}.left{left:12px}.right{right:12px}}
`;

export function mount(element, initial) {
  let props = initial;
  const english = String(initial.options?.locale ?? document.documentElement.lang).startsWith('en');
  const l = (cn,en) => english ? en : cn;
  const root = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${style}</style><section class="view" aria-label="星图关系视图">
    <header class="toolbar"><span class="title"></span><span class="count" role="status"></span>
      <div class="search-wrap"><input type="search" aria-label="搜索星图节点" placeholder="搜索节点…" autocomplete="off" spellcheck="false"><div class="results" hidden></div></div>
      <select aria-label="筛选节点类型"><option value="">全部类型</option></select></header>
    <div class="atlas"><nav class="cluster-index" aria-label="${l('分组索引','Cluster index')}"><h3></h3><div class="index-keys"></div></nav>
    <div class="stage"><canvas class="canvas" tabindex="0" aria-label="关系星图，拖拽旋转，滚轮缩放。也可使用搜索与缩放按钮。"></canvas>
      <div class="legend"></div><aside class="card hover" hidden></aside><aside class="card detail" aria-label="选中节点详情" hidden></aside>
      <div class="empty" hidden><h3>暂无可展示的节点</h3><p>当前查询或筛选没有匹配内容。</p></div>
      <div class="hint">拖拽旋转 · 滚轮缩放 · 点击聚焦邻居</div>
      <div class="controls left"><button class="tool" data-action="rotate" aria-label="自动旋转" aria-pressed="false">◌</button><button class="tool" data-action="reset" aria-label="回到全景">⟲</button></div>
      <div class="controls right"><button class="tool" data-action="in" aria-label="放大">＋</button><button class="tool" data-action="out" aria-label="缩小">−</button><button class="tool" data-action="fit" aria-label="适应视图">⤢</button></div>
    </div></div><footer class="footer"><span class="scope"></span><span class="notice" role="status"></span></footer>
  </section>`;
  const $ = (selector) => root.querySelector(selector);
  if (english) {
    $('.view').setAttribute('aria-label','Relationship atlas');
    $('input').setAttribute('aria-label','Search nodes'); $('input').placeholder='Find a node…';
    $('select').setAttribute('aria-label','Filter node type');
    $('.canvas').setAttribute('aria-label','Relationship atlas. Drag to rotate, scroll to zoom or use search.');
    $('.detail').setAttribute('aria-label','Selected node'); $('.empty h3').textContent='No nodes';
    $('.empty p').textContent='No matching nodes in this query or filter.';
    $('.hint').textContent='Drag to rotate · Scroll to zoom · Select to trace';
    for (const [key,label] of Object.entries({rotate:'Auto rotate',reset:'Overview',in:'Zoom in',out:'Zoom out',fit:'Fit view'})) {
      $('[data-action='+key+']').setAttribute('aria-label',label);
    }
  }
  const canvas = $('.canvas'), ctx = canvas.getContext('2d'), stage = $('.stage');
  if (!ctx) throw new Error('Star map requires a Canvas 2D context.');
  const search = $('input'), filter = $('select'), results = $('.results'), hover = $('.hover'), detail = $('.detail');
  const positions = new Map(), degrees = new Map(), listeners = new AbortController();
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let graph = { nodes: [], edges: [] }, active = [], projected = new Map();
  let width = 1, height = 1, focusId = null, focusMix = 0, hoverId = null, drag = null;
  let autoRotate = !motion.matches && Boolean(props.options?.autoRotate), disposed = false, frame = 0, previousTime = 0;
  let visible = true, dirty = true;
  const camera = { yaw: .42, pitch: -.18, zoom: 1, targetZoom: 1 };
  const on = (target, event, handler, options = {}) => target.addEventListener(event, handler, { ...options, signal: listeners.signal });
  let inks = userTheme().colors, swatches = new Map();
  on(window, themeChange, ({detail}) => { inks = detail.colors; dirty = true; });
  let highlighted = null, clusterGroups = new Map();
  const role = key => swatches.get(key) ?? 'muted';
  const color = key => inks[role(key)];
  function renderIndex() {
    const rail = $('.cluster-index');
    rail.hidden = !props.options?.clusterField || !clusterGroups.size;
    $('.legend').hidden = !rail.hidden;
    rail.querySelector('h3').textContent = props.options?.clusterField ?? l('分组','Clusters');
    const keys = rail.querySelector('.index-keys');
    keys.replaceChildren();
    for (const [key,members] of clusterGroups) {
      const button=document.createElement('button');
      button.className='cluster-key'; button.dataset.group=key;
      button.setAttribute('aria-pressed',String(key===highlighted));
      const dot=document.createElement('i'); dot.style.backgroundColor=seriesPaint(role(key));
      const name=document.createElement('span'); name.textContent=key;
      const count=document.createElement('b'); count.textContent=members.length;
      button.append(dot,name,count); keys.append(button);
      if(key!==highlighted) continue;
      const list=document.createElement('div'); list.className='cluster-members';
      for(const node of members) {
        const member=document.createElement('button');
        member.dataset.member=node.id; member.textContent=node.label;
        list.append(member);
      }
      keys.append(list);
    }
  }
  const nodeById = (id) => active.find((node) => node.id === id);
  function cluster(node) {
    const value = node.record[props.options?.clusterField];
    return value && !isMissing(value) ? text(Array.isArray(value) ? value[0] : value, node.type).replace(/^@/, '') : node.type;
  }
  function resize() {
    width = Math.max(1, stage.clientWidth); height = Math.max(1, stage.clientHeight);
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    dirty = true;
  }
  function neighbours(id) {
    const set = new Set([id]);
    for (const entry of graph.edges) if (entry.source === id || entry.target === id) {
      set.add(entry.source); set.add(entry.target);
    }
    return set;
  }
  function connections(id) {
    return graph.edges.filter((entry) => entry.source === id || entry.target === id)
      .filter((entry) => nodeById(entry.source) && nodeById(entry.target));
  }
  function describe(node) {
    return text(node.record[props.options?.summaryField ?? '简介'], text(node.record.结果, text(node.record.叙事范围, text(node.record.性质))));
  }
  function linkedText(node, limit = 7) {
    return connections(node.id).slice(0, limit).map((entry) => {
      const outgoing = entry.source === node.id;
      const other = nodeById(outgoing ? entry.target : entry.source);
      return `${outgoing ? '→' : '←'} ${other?.label ?? '未知'} · ${entry.meanings.join(' / ')}`;
    });
  }
  function showHover(node, x, y) {
    hover.innerHTML = `<div class="eyebrow">${escapeHtml(node.type)} · ${escapeHtml(cluster(node))}</div><h3>${escapeHtml(node.label)}</h3>
      <p>${escapeHtml(describe(node))}</p><div class="links">${linkedText(node).map(escapeHtml).join('<br>')}</div>`;
    hover.hidden = false;
    hover.style.left = `${Math.max(12, Math.min(width - 262, x + 16))}px`;
    hover.style.top = `${Math.max(12, Math.min(height - hover.offsetHeight - 12, y - hover.offsetHeight - 16))}px`;
  }
  function renderDetail() {
    const node = nodeById(focusId);
    detail.hidden = !node;
    if (!node) { detail.replaceChildren(); return; }
    const related = connections(node.id);
    detail.innerHTML = `<button class="close" aria-label="${l('关闭节点详情','Close details')}">×</button><div class="eyebrow">${escapeHtml(node.type)} · ${escapeHtml(cluster(node))}</div><h3>${escapeHtml(node.label)}</h3>
      <p>${node.partial ? '当前视图仅载入了这个关系端点的 ID。' : escapeHtml(describe(node))}</p>
      <p>${related.length} ${l('条当前范围内的直接联系','direct connections in scope')}</p>`;
    const summary = document.createElement('div');
    for (const binding of props.options?.detailFields ?? ['字','回目','相关回目','地点','阵营经历','$members']) {
      const field = typeof binding === 'string' ? binding : binding.field;
      const label = typeof binding === 'string' ? binding : binding.label ?? field;
      const value = node.record[field];
      if (value == null || isMissing(value)) continue;
      const line = document.createElement('p'); line.textContent = `${field === '$members' ? l('成员','Members') : label}：${Array.isArray(value) ? value.map(display).join('、') : display(value)}`;
      summary.append(line);
    }
    detail.append(summary);
    // Reuse one listener on the container so updates do not retain old cards.
    for (const entry of related) {
      const otherId = entry.source === node.id ? entry.target : entry.source;
      const row = document.createElement('div'); row.className = 'relation';
      const button = document.createElement('button'); button.type = 'button'; button.dataset.node = otherId;
      button.textContent = `${entry.source === node.id ? '→' : '←'} ${nodeById(otherId)?.label ?? otherId}`;
      const meaning = document.createElement('small'); meaning.textContent = entry.meanings.join(' / ');
      row.append(button, meaning); detail.append(row);
    }
  }
  function setFocus(id, broadcast = true) {
    focusId = nodeById(id) ? id : null;
    if (focusId) { camera.targetZoom = Math.max(1.1, camera.zoom); camera.yaw = .42; camera.pitch = -.18; }
    else camera.targetZoom = 1;
    search.value = ''; results.hidden = true; hover.hidden = true; hoverId = null;
    $('.hint').hidden = Boolean(focusId); dirty = true; renderDetail();
    if (broadcast) props.context.select(focusId ? { id: focusId, kind: nodeById(focusId).kind } : null);
  }
  function applyFilter() {
    active = graph.nodes.filter((node) => !filter.value || node.type === filter.value);
    positions.clear(); degrees.clear();
    const byCluster = new Map();
    for (const node of active) {
      const key = cluster(node);
      if (!byCluster.has(key)) byCluster.set(key, []);
      byCluster.get(key).push(node);
    }
    const clusters = [...byCluster.keys()].sort();
    clusterGroups = new Map(clusters.map(key=>[key,byCluster.get(key)]));
    if (!clusterGroups.has(highlighted)) highlighted = null;
    renderIndex();
    // Keep categories apart on the initial reading plane. The spiral separates
    // records within a category without a moving force simulation.
    clusters.forEach((key, index) => {
      const angle = 2 * Math.PI * index / clusters.length - Math.PI / 2;
      const centerRadius = clusters.length === 1 ? 0 : 345;
      const spread = clusters.length === 1 ? 390 : Math.min(145, 470 / Math.sqrt(clusters.length));
      const members = byCluster.get(key).sort((a,b) => a.id.localeCompare(b.id));
      members.forEach((node, rank) => {
        const theta = rank * Math.PI * (3 - Math.sqrt(5));
        const radius = members.length === 1 ? 0 : spread * Math.sqrt((rank + .5) / members.length);
        positions.set(node.id, {
          x: centerRadius * Math.cos(angle) + radius * Math.cos(theta),
          y: centerRadius * Math.sin(angle) + radius * Math.sin(theta),
          z: (hashString(node.id) % 141) - 70,
        });
        degrees.set(node.id, 0);
      });
    });
    for (const entry of graph.edges) if (positions.has(entry.source) && positions.has(entry.target)) {
      degrees.set(entry.source, degrees.get(entry.source) + 1); degrees.set(entry.target, degrees.get(entry.target) + 1);
    }
    $('.legend').innerHTML = clusters.slice(0, 10).map((key) => `<span class="key"><i style="background:${seriesPaint(role(key))}"></i>${escapeHtml(key)}</span>`).join('') + (clusters.length > 10 ? `<span>另 ${clusters.length - 10} 类</span>` : '');
    $('.count').textContent = `${active.length} ${l('节点','nodes')} · ${graph.edges.filter((e) => positions.has(e.source) && positions.has(e.target)).length} ${l('联系','links')}`;
    $('.empty').hidden = active.length !== 0;
    if (focusId && !nodeById(focusId)) setFocus(null); else renderDetail();
    projected.clear(); dirty = true;
  }
  function update(next) {
    if (disposed) return;
    props = next; graph = graphData(props.data, props.options);
    swatches = seriesScale(graph.nodes.map(cluster));
    $('.title').textContent = props.options?.title ?? props.scene.presentation.title ?? '关系星图';
    $('.scope').textContent = props.options?.scopeLabel ?? l('点越大，当前关联越多 · 虚线表示群体成员','Node size reflects degree · Dashed links show membership');
    const partialNodes = graph.nodes.filter((node) => node.partial).length;
    const notes = [graph.partial ? '部分查询结果有截断' : '', graph.omittedEdges ? `${graph.omittedEdges} 条联系的端点未展示` : '', partialNodes ? `${partialNodes} 个端点仅载入 ID` : ''];
    $('.notice').textContent = notes.filter(Boolean).join(' · ');
    const selectedType = filter.value;
    filter.replaceChildren(new Option(l('全部类型','All types'), ''), ...[...new Set(graph.nodes.map((node) => node.type))].sort().map((kind) => new Option(kind, kind)));
    filter.value = [...filter.options].some((option) => option.value === selectedType) ? selectedType : '';
    applyFilter();
    const selected = props.context.selection?.id;
    if (selected && nodeById(selected) && selected !== focusId) setFocus(selected, false);
  }
  function project(point, base) {
    const x = point.x - (base?.x ?? 0) * focusMix, y = point.y - (base?.y ?? 0) * focusMix, z = point.z - (base?.z ?? 0) * focusMix;
    const rx = x * Math.cos(camera.yaw) - z * Math.sin(camera.yaw), rz = x * Math.sin(camera.yaw) + z * Math.cos(camera.yaw);
    const ry = y * Math.cos(camera.pitch) - rz * Math.sin(camera.pitch), depth = y * Math.sin(camera.pitch) + rz * Math.cos(camera.pitch);
    const depthScale = 2100 / Math.max(500, 2100 + depth), scale = Math.min(width, height) * .9 * camera.zoom * depthScale / 1100;
    return { x: width / 2 + rx * scale, y: height / 2 + ry * scale, depth, scale: depthScale };
  }
  function render() {
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = inks.bg; ctx.fillRect(0, 0, width, height);
    const base = positions.get(focusId), neighboursOfFocus = focusId ? neighbours(focusId) : null;
    projected = new Map(active.map((node) => [node.id, { ...project(positions.get(node.id), base), node,
      alpha: focusId ? (neighboursOfFocus.has(node.id) ? 1 : 1-focusMix) : highlighted!==null && cluster(node)!==highlighted ? .28 : 1 }]));
    if (!focusId && props.options?.clusterField) {
      for (const [key,members] of clusterGroups) {
        if ((clusterGroups.size>12 || highlighted!==null) && key!==highlighted) continue;
        const points=members.map(node=>projected.get(node.id));
        const xs=points.map(p=>p.x), ys=points.map(p=>p.y);
        const left=Math.min(...xs), right=Math.max(...xs), top=Math.min(...ys), bottom=Math.max(...ys);
        const cx=(left+right)/2,cy=(top+bottom)/2;
        ctx.fillStyle=color(key); ctx.strokeStyle=color(key); ctx.lineWidth=1; ctx.setLineDash([3,4]);
        ctx.beginPath(); ctx.ellipse(cx,cy,(right-left)*.65+38,(bottom-top)*.65+29,0,0,Math.PI*2);
        ctx.globalAlpha=.07;ctx.fill();ctx.globalAlpha=.48;ctx.stroke();
        ctx.setLineDash([]);ctx.globalAlpha=1;ctx.fillStyle=inks[role(key)+'-ink'] ?? inks.fg;ctx.font='600 12px system-ui,sans-serif';
        ctx.fillText(key,cx-ctx.measureText(key).width/2,cy-(bottom-top)*.65-33);
      }
    }
    for (const entry of graph.edges) {
      const a = projected.get(entry.source), b = projected.get(entry.target);
      if (!a || !b || (focusId && entry.source !== focusId && entry.target !== focusId)) continue;
      const alpha = Math.min(a.alpha, b.alpha) * (focusId ? .95 : .65);
      if (alpha < .01) continue;
      ctx.globalAlpha = alpha; ctx.strokeStyle = entry.membership ? inks['series-3'] : focusId ? inks.accent : inks.muted;
      ctx.lineWidth = focusId ? 1.8 : 1.25; ctx.setLineDash(entry.membership ? [4, 5] : []);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      if ((focusId || highlighted!==null || active.length<=24) && !entry.membership) {
        const angle = Math.atan2(b.y - a.y, b.x - a.x), x = b.x - Math.cos(angle) * 9, y = b.y - Math.sin(angle) * 9;
        ctx.beginPath(); ctx.moveTo(x - Math.cos(angle - .5) * 6, y - Math.sin(angle - .5) * 6); ctx.lineTo(x, y);
        ctx.lineTo(x - Math.cos(angle + .5) * 6, y - Math.sin(angle + .5) * 6); ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    const ordered = [...projected.values()].filter((point) => point.alpha > .01).sort((a, b) => b.depth - a.depth);
    for (const point of ordered) {
      const selected = point.node.id === focusId, hovered = point.node.id === hoverId;
      const radius = (selected || hovered ? 8 : 3 + Math.min(5, Math.sqrt(degrees.get(point.node.id)))) * Math.max(.65, point.scale);
      const tint = point.node.partial ? inks.muted : color(cluster(point.node)); ctx.globalAlpha = point.alpha;
      ctx.fillStyle = tint; ctx.beginPath(); ctx.arc(point.x,point.y,radius,0,Math.PI*2); ctx.fill();
      if (selected || hovered) { ctx.strokeStyle = inks.fg; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(point.x,point.y,radius+4,0,Math.PI*2); ctx.stroke(); }
      if (focusId ? neighboursOfFocus.has(point.node.id) : active.length <= 40 || camera.zoom >= 1.6 || hovered) {
        ctx.font = `${selected ? '600' : '500'} ${selected ? 14 : 12}px system-ui,"Microsoft YaHei",sans-serif`;
        ctx.fillStyle = selected ? inks['accent-ink'] : inks.fg; ctx.fillText(point.node.label, point.x + 10, point.y + 5);
      }
    }
    ctx.globalAlpha = 1;
  }
  function tick(time) {
    if (disposed) return;
    const delta = Math.min(50, time - (previousTime || time)); previousTime = time;
    if (visible) {
      const target = focusId ? 1 : 0;
      const moving = Math.abs(focusMix - target) > .002 || Math.abs(camera.zoom - camera.targetZoom) > .002;
      const blend = motion.matches ? 1 : 1 - Math.exp(-delta / 150);
      focusMix += (target - focusMix) * blend; camera.zoom += (camera.targetZoom - camera.zoom) * blend;
      // Camera motion happens once per frame, independent of node count/hit tests.
      if (autoRotate && !drag && !focusId) camera.yaw += delta * .00008;
      if (dirty || moving || autoRotate) { render(); dirty = false; }
    }
    frame = requestAnimationFrame(tick);
  }
  function hitTest(point) {
    let best = null, distance = 18;
    for (const entry of projected.values()) {
      if (entry.alpha < .3) continue;
      const value = Math.hypot(entry.x - point.x, entry.y - point.y);
      if (value < 9 + 4 * entry.scale && value < distance) { best = entry.node; distance = value; }
    }
    return best;
  }
  const pointer = (event) => { const rect = canvas.getBoundingClientRect(); return { x: event.clientX - rect.left, y: event.clientY - rect.top }; };
  on(canvas, 'pointerdown', (event) => {
    if (event.button !== 0) return;
    const point = pointer(event); drag = { ...point, yaw: camera.yaw, pitch: camera.pitch, moved: 0 };
    canvas.classList.add('dragging'); canvas.setPointerCapture(event.pointerId);
  });
  on(canvas, 'pointermove', (event) => {
    const point = pointer(event);
    if (drag) {
      const dx = point.x - drag.x, dy = point.y - drag.y; drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
      camera.yaw = drag.yaw + dx * .006; camera.pitch = Math.max(-1.2, Math.min(1.2, drag.pitch + dy * .005));
      hover.hidden = true; dirty = true; return;
    }
    const node = hitTest(point); hoverId = node?.id ?? null; canvas.style.cursor = node ? 'pointer' : 'grab';
    if (node && !focusId) showHover(node, point.x, point.y); else hover.hidden = true;
    dirty = true;
  });
  on(canvas, 'pointerup', (event) => {
    if (drag && drag.moved < 5) setFocus(hitTest(pointer(event))?.id ?? null);
    drag = null; canvas.classList.remove('dragging');
  });
  const cancelDrag = () => { drag = null; canvas.classList.remove('dragging'); };
  on(canvas, 'pointercancel', cancelDrag); on(canvas, 'lostpointercapture', cancelDrag);
  on(canvas, 'pointerleave', () => { hover.hidden = true; hoverId = null; dirty = true; });
  on(canvas, 'wheel', (event) => { event.preventDefault(); camera.targetZoom = Math.max(.4, Math.min(4, camera.targetZoom - event.deltaY * .0012)); dirty = true; }, { passive: false });
  on(detail, 'click', (event) => {
    const button = event.target.closest('button');
    if (button?.classList.contains('close')) setFocus(null);
    else if (button?.dataset.node) setFocus(button.dataset.node);
  });
  function runSearch() {
    const term = search.value.trim().toLowerCase();
    results.hidden = !term; results.replaceChildren();
    if (!term) return;
    const matches = active.filter((node) => `${node.id} ${node.label} ${node.type} ${cluster(node)}`.toLowerCase().includes(term)).slice(0, 10);
    if (!matches.length) { const empty = document.createElement('div'); empty.className = 'no-results'; empty.textContent = l('当前范围内没有匹配节点','No matching nodes'); results.append(empty); }
    for (const node of matches) {
      const button = document.createElement('button'); button.className = 'result'; button.type = 'button'; button.dataset.node = node.id;
      const label = document.createElement('span'), type = document.createElement('small'); label.textContent = node.label; type.textContent = node.type;
      button.append(label, type); results.append(button);
    }
  }
  on($('.index-keys'),'click',event=>{
    const button=event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-member')) {setFocus(button.dataset.member);return;}
    highlighted=highlighted===button.dataset.group ? null : button.dataset.group;
    setFocus(null); renderIndex();
    [...$('.index-keys').querySelectorAll('[data-group]')].find(b=>b.dataset.group===button.dataset.group)?.focus({preventScroll:true});
  });
  on(search, 'input', runSearch);
  on(results, 'click', (event) => { const id = event.target.closest('button')?.dataset.node; if (id) { setFocus(id); search.focus(); } });
  on(search, 'keydown', (event) => {
    if (event.key === 'Enter') { const id = results.querySelector('button')?.dataset.node; if (id) { event.preventDefault(); setFocus(id); } }
    if (event.key === 'ArrowDown') { results.querySelector('button')?.focus(); event.preventDefault(); }
  });
  on(root, 'keydown', (event) => { if (event.key === 'Escape') { setFocus(null); event.stopPropagation(); } });
  on(filter, 'change', () => { applyFilter(); runSearch(); });
  for (const button of root.querySelectorAll('[data-action]')) on(button, 'click', () => {
    const action = button.dataset.action;
    if (action === 'rotate') { autoRotate = !autoRotate; button.setAttribute('aria-pressed', String(autoRotate)); }
    if (action === 'in') camera.targetZoom = Math.min(4, camera.targetZoom + .2);
    if (action === 'out') camera.targetZoom = Math.max(.4, camera.targetZoom - .2);
    if (action === 'reset' || action === 'fit') { highlighted=null; renderIndex(); setFocus(null); camera.yaw = .42; camera.pitch = -.18; camera.targetZoom = 1; }
    dirty = true;
  });
  $('[data-action=rotate]').setAttribute('aria-pressed', String(autoRotate));
  on(motion, 'change', () => { if (motion.matches) { autoRotate = false; $('[data-action=rotate]').setAttribute('aria-pressed', 'false'); } dirty = true; });
  const unsubscribe = props.context.subscribe((identity) => {
    if ((identity?.id ?? null) !== focusId) setFocus(identity?.id ?? null, false);
  });
  const resizeObserver = new ResizeObserver(resize); resizeObserver.observe(stage);
  const visibilityObserver = new IntersectionObserver((entries) => { visible = entries[0].isIntersecting; dirty = true; }); visibilityObserver.observe(element);
  update(initial); resize(); frame = requestAnimationFrame(tick);
  return { update, dispose() {
    if (disposed) return;
    disposed = true; cancelAnimationFrame(frame); listeners.abort(); unsubscribe();
    resizeObserver.disconnect(); visibilityObserver.disconnect(); root.replaceChildren();
    graph = { nodes: [], edges: [] }; active = []; projected.clear(); positions.clear();
  } };
}
