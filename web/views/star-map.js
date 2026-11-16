import { rows, display, isMissing } from '/cepheus/client.js';

const palette = ['#e8c886', '#8fc7ff', '#d39bff', '#8ee5c2', '#ff9f9f', '#f3d37a', '#9fd6ff', '#c5b6ff'];
const hashString = (value) => {
  let hash = 2166136261;
  for (const code of String(value)) hash = Math.imul(hash ^ code.codePointAt(0), 16777619);
  return hash >>> 0;
};
function seeded(seed) {
  let state = seed || 1;
  return () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 4294967296; };
}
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
    for (const field of options.referenceFields ?? []) {
      for (const target of references(node.record[field])) edge(node.id, target, [field]);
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
  :host{display:block;position:relative;height:100%;min-height:320px;min-width:0;container-type:inline-size;color:#f2ede2;color-scheme:dark;font:13px ui-sans-serif,system-ui,-apple-system,"Microsoft YaHei",sans-serif}
  *{box-sizing:border-box} [hidden]{display:none!important} button,input,select{font:inherit} button,select{cursor:pointer}
  button:focus-visible,input:focus-visible,select:focus-visible,canvas:focus-visible{outline:2px solid #e8c886;outline-offset:3px}
  .view{height:100%;display:grid;grid-template-rows:auto minmax(0,1fr) auto;background:#060810;overflow:hidden;border:1px solid #202531;border-radius:inherit}
  .toolbar{display:flex;align-items:center;gap:14px;padding:13px 18px;border-bottom:1px solid #202531;background:#0a0d15;position:relative;z-index:3;flex-wrap:wrap}
  .title{font-weight:600;letter-spacing:.03em;white-space:nowrap}.title::before{content:'✦';color:#e8c886;margin-right:9px}
  .count{font-size:11px;color:#9198aa;white-space:nowrap}.search-wrap{margin-left:auto;position:relative;min-width:140px;width:clamp(160px,26%,300px)}
  input{width:100%;height:34px;padding:0 12px;background:#151a25;color:#f2ede2;border:1px solid #303747;border-radius:8px}
  select{height:34px;max-width:120px;background:#151a25;color:#bfc5d3;border:1px solid #303747;border-radius:8px;padding:0 9px;font-size:11px}
  .results{position:absolute;top:41px;left:0;right:0;max-height:300px;overflow:auto;background:#111621;border:1px solid #3c3c37;border-radius:8px;box-shadow:0 16px 30px #0009}
  .result{display:flex;gap:10px;width:100%;padding:10px 12px;border:0;background:none;color:#f2ede2;text-align:left}.result:hover,.result:focus{background:#28281f}.result small{color:#9099ad;margin-left:auto}
  .no-results{padding:14px;color:#9da6b8;font-size:12px}.stage{position:relative;min-height:0;overflow:hidden}.canvas{width:100%;height:100%;display:block;cursor:grab;touch-action:none}.canvas.dragging{cursor:grabbing}
  .legend{position:absolute;top:18px;left:18px;display:flex;gap:9px 15px;flex-wrap:wrap;max-width:min(70%,650px);pointer-events:none;font-size:10px;color:#a1aabd}
  .key{white-space:nowrap}.key i{display:inline-block;width:6px;height:6px;border-radius:50%;margin-right:5px}
  .card{position:absolute;width:250px;max-width:calc(100% - 24px);padding:15px;border:1px solid #6d5b3c;border-radius:10px;background:linear-gradient(#171d2bef,#0c101bf7);box-shadow:0 14px 40px #0008;z-index:2;pointer-events:none;overflow-wrap:anywhere}
  .card .eyebrow{color:#e8c886;font-size:10px;letter-spacing:.12em}.card h3{margin:7px 0 10px;font-size:18px}.card p{margin:8px 0;color:#b9c0ce;font-size:12px;line-height:1.7;white-space:pre-line}.card .links{color:#c8b58f;font-size:11px;line-height:1.8}
  .detail{position:absolute;right:18px;top:18px;width:270px;max-height:calc(100% - 90px);overflow:auto;pointer-events:auto}.detail .close{float:right;background:none;border:0;color:#abb3c4;font-size:19px;line-height:1;padding:0 2px}
  .detail .relation{padding-top:6px;border-top:1px solid #ffffff0d;margin-top:6px}.detail .relation button{background:none;border:0;color:#d6bc87;text-align:left;padding:0}.detail .relation small{color:#8b95a8;font-size:10px;display:block;margin:3px 0 0}
  .controls{position:absolute;bottom:18px;display:flex;gap:6px;z-index:2}.left{left:18px}.right{right:18px}.tool{width:34px;height:34px;border:1px solid #333a49;border-radius:8px;background:#101622e8;color:#abb5c8;font-size:17px}.tool:hover,.tool[aria-pressed=true]{color:#f0d69b;border-color:#8c7447}
  .hint{position:absolute;bottom:26px;left:50%;transform:translateX(-50%);font-size:11px;color:#8991a5;pointer-events:none;white-space:nowrap}
  .empty{position:absolute;inset:0;display:grid;place-content:center;text-align:center;padding:24px;pointer-events:none}.empty h3{font-size:18px;font-weight:500}.empty p{color:#8d97ab;line-height:1.7}
  .footer{display:flex;justify-content:space-between;gap:12px;padding:9px 18px;border-top:1px solid #202531;color:#8993a8;font-size:10px;line-height:1.5}.notice{color:#d6b783}
  @container(max-width:650px){.toolbar{gap:9px;padding:11px 12px}.title{font-size:12px}.count{font-size:10px}.search-wrap{order:3;flex:1 1 calc(100% - 110px);min-width:0;width:auto;margin-left:0}select{order:4}.legend{left:12px;top:12px;max-width:90%;gap:7px 12px}.detail{right:12px;top:auto;bottom:60px;width:calc(100% - 24px);max-height:42%}.hint{display:none}.footer{padding:8px 12px;flex-wrap:wrap}.controls{bottom:14px}.left{left:12px}.right{right:12px}}
`;

export function mount(element, initial) {
  let props = initial;
  const root = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${style}</style><section class="view" aria-label="星图关系视图">
    <header class="toolbar"><span class="title"></span><span class="count" role="status"></span>
      <div class="search-wrap"><input type="search" aria-label="搜索星图节点" placeholder="搜索节点…" autocomplete="off" spellcheck="false"><div class="results" hidden></div></div>
      <select aria-label="筛选节点类型"><option value="">全部类型</option></select></header>
    <div class="stage"><canvas class="canvas" tabindex="0" aria-label="关系星图，拖拽旋转，滚轮缩放。也可使用搜索与缩放按钮。"></canvas>
      <div class="legend"></div><aside class="card hover" hidden></aside><aside class="card detail" aria-label="选中节点详情" hidden></aside>
      <div class="empty" hidden><h3>暂无可展示的节点</h3><p>当前查询或筛选没有匹配内容。</p></div>
      <div class="hint">拖拽旋转 · 滚轮缩放 · 点击聚焦邻居</div>
      <div class="controls left"><button class="tool" data-action="rotate" aria-label="自动旋转" aria-pressed="false">◌</button><button class="tool" data-action="reset" aria-label="回到全景">⟲</button></div>
      <div class="controls right"><button class="tool" data-action="in" aria-label="放大">＋</button><button class="tool" data-action="out" aria-label="缩小">−</button><button class="tool" data-action="fit" aria-label="适应视图">⤢</button></div>
    </div><footer class="footer"><span class="scope"></span><span class="notice" role="status"></span></footer>
  </section>`;
  const $ = (selector) => root.querySelector(selector);
  const canvas = $('.canvas'), ctx = canvas.getContext('2d'), stage = $('.stage');
  if (!ctx) throw new Error('Star map requires a Canvas 2D context.');
  const search = $('input'), filter = $('select'), results = $('.results'), hover = $('.hover'), detail = $('.detail');
  const positions = new Map(), degrees = new Map(), listeners = new AbortController();
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let graph = { nodes: [], edges: [] }, active = [], projected = new Map();
  let width = 1, height = 1, ambient = [], focusId = null, focusMix = 0, hoverId = null, drag = null;
  let autoRotate = !motion.matches && Boolean(props.options?.autoRotate), disposed = false, frame = 0, previousTime = 0;
  let visible = true, dirty = true;
  const camera = { yaw: .42, pitch: -.18, zoom: 1, targetZoom: 1 };
  const on = (target, event, handler, options = {}) => target.addEventListener(event, handler, { ...options, signal: listeners.signal });
  const color = (key) => palette[hashString(key) % palette.length];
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
    const random = seeded(hashString(`${width}:${height}`));
    ambient = Array.from({ length: Math.min(180, Math.round(width * height / 16000)) }, () => ({ x: random() * width, y: random() * height, r: random() * 1.3 + .2, a: random() * .4 + .08, phase: random() * Math.PI * 2 }));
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
    detail.innerHTML = `<button class="close" aria-label="关闭节点详情">×</button><div class="eyebrow">${escapeHtml(node.type)} · ${escapeHtml(cluster(node))}</div><h3>${escapeHtml(node.label)}</h3>
      <p>${node.partial ? '当前视图仅载入了这个关系端点的 ID。' : escapeHtml(describe(node))}</p>
      <p>${related.length} 条当前范围内的直接联系</p>`;
    const summary = document.createElement('div');
    for (const field of ['字', '回目', '相关回目', '地点', '阵营经历', '$members']) {
      const value = node.record[field];
      if (value == null || isMissing(value)) continue;
      const line = document.createElement('p'); line.textContent = `${field === '$members' ? '成员' : field}：${Array.isArray(value) ? value.map(display).join('、') : display(value)}`;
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
    const clusters = [...new Set(active.map(cluster))].sort();
    const centers = new Map(clusters.map((key, index) => {
      const angle = index / Math.max(1, clusters.length) * Math.PI * 2;
      return [key, { x: Math.cos(angle) * (clusters.length > 1 ? 260 : 0), y: Math.sin(index * 2.4) * 100, z: Math.sin(angle) * 260 }];
    }));
    for (const node of active) {
      const random = seeded(hashString(node.id)), center = centers.get(cluster(node));
      const angle = random() * Math.PI * 2, vertical = random() * 2 - 1, radius = 60 + Math.cbrt(random()) * 185;
      const horizontal = Math.sqrt(1 - vertical * vertical);
      positions.set(node.id, { x: center.x + Math.cos(angle) * horizontal * radius, y: center.y + vertical * radius, z: center.z + Math.sin(angle) * horizontal * radius });
      degrees.set(node.id, 0);
    }
    for (const entry of graph.edges) if (positions.has(entry.source) && positions.has(entry.target)) {
      degrees.set(entry.source, degrees.get(entry.source) + 1); degrees.set(entry.target, degrees.get(entry.target) + 1);
    }
    $('.legend').innerHTML = clusters.slice(0, 10).map((key) => `<span class="key"><i style="background:${color(key)}"></i>${escapeHtml(key)}</span>`).join('') + (clusters.length > 10 ? `<span>另 ${clusters.length - 10} 类</span>` : '');
    $('.count').textContent = `${active.length} 节点 · ${graph.edges.filter((e) => positions.has(e.source) && positions.has(e.target)).length} 联系`;
    $('.empty').hidden = active.length !== 0;
    if (focusId && !nodeById(focusId)) setFocus(null); else renderDetail();
    projected.clear(); dirty = true;
  }
  function update(next) {
    if (disposed) return;
    props = next; graph = graphData(props.data, props.options);
    $('.title').textContent = props.options?.title ?? props.scene.presentation.title ?? '关系星图';
    $('.scope').textContent = props.options?.scopeLabel ?? '实线/箭头：有向关系 · 虚线：群体成员 · 空间位置仅为布局';
    const partialNodes = graph.nodes.filter((node) => node.partial).length;
    const notes = [graph.partial ? '部分查询结果有截断' : '', graph.omittedEdges ? `${graph.omittedEdges} 条联系的端点未展示` : '', partialNodes ? `${partialNodes} 个端点仅载入 ID` : ''];
    $('.notice').textContent = notes.filter(Boolean).join(' · ');
    const selectedType = filter.value;
    filter.replaceChildren(new Option('全部类型', ''), ...[...new Set(graph.nodes.map((node) => node.type))].sort().map((kind) => new Option(kind, kind)));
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
  function render(time) {
    ctx.clearRect(0, 0, width, height);
    const background = ctx.createRadialGradient(width / 2, height * .45, 0, width / 2, height * .45, Math.max(width, height) * .7);
    background.addColorStop(0, '#0b0e17'); background.addColorStop(1, '#04050a'); ctx.fillStyle = background; ctx.fillRect(0, 0, width, height);
    for (const star of ambient) {
      ctx.globalAlpha = star.a * (motion.matches ? .8 : .7 + Math.sin(time * .0006 + star.phase) * .25);
      ctx.fillStyle = '#acb8d9'; ctx.beginPath(); ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    const base = positions.get(focusId), neighboursOfFocus = focusId ? neighbours(focusId) : null;
    projected = new Map(active.map((node) => [node.id, { ...project(positions.get(node.id), base), node,
      alpha: focusId ? (neighboursOfFocus.has(node.id) ? 1 : 1 - focusMix) : 1 }]));
    for (const entry of graph.edges) {
      const a = projected.get(entry.source), b = projected.get(entry.target);
      if (!a || !b || (focusId && entry.source !== focusId && entry.target !== focusId)) continue;
      const alpha = Math.min(a.alpha, b.alpha) * (focusId ? .65 : .18);
      if (alpha < .01) continue;
      ctx.globalAlpha = alpha; ctx.strokeStyle = entry.membership ? '#8ebaaa' : focusId ? '#d9c9a0' : '#7f98bd';
      ctx.lineWidth = focusId ? 1.2 : .65; ctx.setLineDash(entry.membership ? [4, 5] : []);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      if (focusId && !entry.membership) {
        const angle = Math.atan2(b.y - a.y, b.x - a.x), x = b.x - Math.cos(angle) * 9, y = b.y - Math.sin(angle) * 9;
        ctx.beginPath(); ctx.moveTo(x - Math.cos(angle - .5) * 6, y - Math.sin(angle - .5) * 6); ctx.lineTo(x, y);
        ctx.lineTo(x - Math.cos(angle + .5) * 6, y - Math.sin(angle + .5) * 6); ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    const ordered = [...projected.values()].filter((point) => point.alpha > .01).sort((a, b) => b.depth - a.depth);
    for (const point of ordered) {
      const selected = point.node.id === focusId, hovered = point.node.id === hoverId;
      const radius = (selected ? 7.2 : hovered ? 5.2 : point.node.kind === 'group' ? 4.6 : 3.2) * Math.max(.65, point.scale);
      const tint = point.node.partial ? '#8b94a5' : color(cluster(point.node)); ctx.globalAlpha = point.alpha;
      const halo = ctx.createRadialGradient(point.x, point.y, 0, point.x, point.y, radius * 5.5);
      halo.addColorStop(0, tint); halo.addColorStop(.22, tint + 'aa'); halo.addColorStop(1, 'transparent');
      ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(point.x, point.y, radius * 5.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fffdf5'; ctx.beginPath(); ctx.arc(point.x, point.y, Math.max(1.5, radius), 0, Math.PI * 2); ctx.fill();
      if (focusId ? neighboursOfFocus.has(point.node.id) : active.length <= 40 || camera.zoom >= 1.6 || hovered) {
        ctx.font = `${selected ? '600' : '500'} ${selected ? 13 : 11}px system-ui,"Microsoft YaHei",sans-serif`;
        ctx.fillStyle = selected ? '#fff0c3' : '#c4cadd'; ctx.fillText(point.node.label, point.x + 10, point.y + 5);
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
      if (dirty || moving || autoRotate || !motion.matches) { render(time); dirty = false; }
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
    if (!matches.length) { const empty = document.createElement('div'); empty.className = 'no-results'; empty.textContent = '当前范围内没有匹配节点'; results.append(empty); }
    for (const node of matches) {
      const button = document.createElement('button'); button.className = 'result'; button.type = 'button'; button.dataset.node = node.id;
      const label = document.createElement('span'), type = document.createElement('small'); label.textContent = node.label; type.textContent = node.type;
      button.append(label, type); results.append(button);
    }
  }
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
    if (action === 'reset' || action === 'fit') { setFocus(null); camera.yaw = .42; camera.pitch = -.18; camera.targetZoom = 1; }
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
