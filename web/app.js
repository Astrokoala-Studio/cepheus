'use strict';

const canvas = document.getElementById('scene');
const ctx = canvas.getContext('2d');
const card = document.getElementById('card');
const results = document.getElementById('results');
const empty = document.getElementById('empty');
const hint = document.getElementById('hint');
const search = document.getElementById('search');

let width = 0, height = 0, dpr = 1;
let graph = { nodes: [], edges: [], revision: null };
let status = null;
const positions = new Map();
const degrees = new Map();
const typeColors = new Map();
let focusId = null;
let focusMix = 0;
let focusAnim = 0;
let hoverId = null;
let autoRotate = false;
let drag = null;
let lastPointer = { x: 0, y: 0 };
let ambient = [];
const camera = { yaw: 0.42, pitch: -0.18, zoom: 1, targetZoom: 1 };

const palette = ['#e8c886', '#8fc7ff', '#d39bff', '#8ee5c2', '#ff9f9f', '#f3d37a', '#9fd6ff', '#c5b6ff'];

function hashString(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seeded(seed) {
  let state = seed || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

function colorFor(type) {
  if (!typeColors.has(type)) {
    typeColors.set(type, palette[typeColors.size % palette.length]);
  }
  return typeColors.get(type);
}

function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  width = window.innerWidth;
  height = window.innerHeight - 56;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = width + 'px';
  canvas.style.height = height + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ambient = Array.from({ length: Math.round(width * height / 16000) }, () => ({
    x: Math.random() * width,
    y: Math.random() * height,
    r: Math.random() * 1.3 + 0.2,
    a: Math.random() * 0.45 + 0.08,
    phase: Math.random() * Math.PI * 2,
  }));
}

function buildGraph(data) {
  graph = data;
  positions.clear();
  degrees.clear();
  typeColors.clear();
  const types = [...new Set(graph.nodes.map((n) => n.type))].sort();
  const centers = new Map();
  types.forEach((type, index) => {
    const angle = (index / Math.max(types.length, 1)) * Math.PI * 2;
    centers.set(type, {
      x: Math.cos(angle) * (types.length > 8 ? 700 : 260),
      y: (index % 2 ? -1 : 1) * (types.length > 8 ? 300 : 120),
      z: Math.sin(angle) * (types.length > 8 ? 700 : 260),
    });
  });

  const groups = new Map();
  for (const node of graph.nodes) {
    if (!groups.has(node.type)) groups.set(node.type, []);
    groups.get(node.type).push(node);
  }
  for (const [type, nodes] of groups) {
    const center = centers.get(type) || { x: 0, y: 0, z: 0 };
    nodes.forEach((node, index) => {
      const random = seeded(hashString(String(node.id)));
      const count = nodes.length;
      const ring = count === 1 ? 0 : 120 + Math.floor(index / 9) * 78;
      const angle = (index / Math.max(count, 1)) * Math.PI * 2 + (random() - 0.5) * 0.28;
      positions.set(node.id, {
        x: center.x + Math.cos(angle) * ring,
        y: center.y + (random() * 2 - 1) * (count > 18 ? 330 : 82),
        z: center.z + Math.sin(angle) * ring,
      });
      degrees.set(node.id, 0);
    });
  }
  for (const edge of graph.edges) {
    if (positions.has(edge.source) && positions.has(edge.target)) {
      degrees.set(edge.source, (degrees.get(edge.source) || 0) + 1);
      degrees.set(edge.target, (degrees.get(edge.target) || 0) + 1);
    }
  }
  // Keep graph nodes within a consistent visual volume.
  const scale = graph.nodes.length > 150 ? 0.72 : graph.nodes.length > 60 ? 0.86 : 1;
  for (const point of positions.values()) {
    point.x *= scale;
    point.y *= scale;
    point.z *= scale;
  }
  empty.hidden = graph.nodes.length !== 0;
  document.getElementById('project').textContent = data.project || 'project';
}

function neighborSet(id) {
  const set = new Set([id]);
  for (const edge of graph.edges) {
    if (edge.source === id) set.add(edge.target);
    if (edge.target === id) set.add(edge.source);
  }
  return set;
}

function project(point, focusBase) {
  const mix = focusMix;
  let x = point.x - (focusBase ? focusBase.x * mix : 0);
  let y = point.y - (focusBase ? focusBase.y * mix : 0);
  let z = point.z - (focusBase ? focusBase.z * mix : 0);

  if (autoRotate && !drag && focusMix < 0.02) camera.yaw += 0.0013;
  const cosY = Math.cos(camera.yaw), sinY = Math.sin(camera.yaw);
  let rx = x * cosY - z * sinY;
  let rz = x * sinY + z * cosY;
  const cosX = Math.cos(camera.pitch), sinX = Math.sin(camera.pitch);
  let ry = y * cosX - rz * sinX;
  rz = y * sinX + rz * cosX;

  const perspective = 2100;
  const depthScale = perspective / Math.max(500, perspective + rz);
  const scale = Math.min(width, height) * 0.9 * camera.zoom * depthScale;
  return {
    x: width / 2 + rx * scale / 1100,
    y: height / 2 + ry * scale / 1100,
    depth: rz,
    scale: depthScale,
  };
}

function render() {
  ctx.clearRect(0, 0, width, height);

  // A quiet ambient star field: no node glow is applied to these.
  const bg = ctx.createRadialGradient(width * 0.5, height * 0.45, 0, width * 0.5, height * 0.45, Math.max(width, height) * 0.7);
  bg.addColorStop(0, '#0b0e17');
  bg.addColorStop(1, '#04050a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  for (const star of ambient) {
    const twinkle = 0.5 + 0.5 * Math.sin(performance.now() * 0.0006 + star.phase);
    ctx.globalAlpha = star.a * (0.55 + twinkle * 0.45);
    ctx.fillStyle = '#acb8d9';
    ctx.beginPath();
    ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  if (!graph.nodes.length) return;

  const focusBase = focusId ? positions.get(focusId) : null;
  const visible = focusId ? neighborSet(focusId) : null;
  const projected = new Map();
  for (const node of graph.nodes) {
    const point = positions.get(node.id);
    if (!point) continue;
    const screen = project(point, focusBase);
    const alpha = focusId ? (visible.has(node.id) ? Math.min(1, focusMix * 1.8) : 1 - focusMix) : 1;
    projected.set(node.id, { ...screen, alpha, node });
  }

  // Edges only where both endpoints are rendered; in focus mode only the
  // selected node's direct edges survive.
  for (const edge of graph.edges) {
    const a = projected.get(edge.source), b = projected.get(edge.target);
    if (!a || !b) continue;
    if (focusId) {
      const direct = edge.source === focusId || edge.target === focusId;
      if (!direct) continue;
    }
    const alpha = Math.min(a.alpha, b.alpha) * (focusId ? 0.55 : 0.22);
    if (alpha <= 0.01) continue;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = focusId ? '#d9c9a0' : '#7f98bd';
    ctx.lineWidth = focusId ? 1.05 : 0.65;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  const nodes = [...projected.values()]
    .filter((p) => p.alpha > 0.01)
    .sort((a, b) => a.depth - b.depth);

  for (const p of nodes) {
    const isFocus = p.node.id === focusId;
    const isHover = p.node.id === hoverId;
    const radius = (isFocus ? 7.2 : isHover ? 5.2 : 3.2) * Math.max(0.65, p.scale) * (focusId && !isFocus ? 0.9 : 1);
    const color = colorFor(p.node.type);
    ctx.globalAlpha = p.alpha;

    // Node halo. This is the only place a glow is used, so ambient stars stay flat.
    const halo = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, radius * 5.5);
    halo.addColorStop(0, color);
    halo.addColorStop(0.22, color + 'aa');
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius * 5.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#fffdf5';
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(1.5, radius), 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Without edges every node has degree 0; hiding low-degree labels would then
  // blank the whole view, so only filter labels when there is something to
  // filter against.
  const hideIsolated = graph.edges.length > 0;
  const showLabels = focusId || graph.nodes.length <= 40 || camera.zoom >= 1.6;
  if (showLabels) {
    for (const p of nodes) {
      const isFocus = p.node.id === focusId;
      if (focusId && !isFocus && !visible.has(p.node.id)) continue;
      if (hideIsolated && !focusId && graph.nodes.length > 40 && camera.zoom < 2.2 && (degrees.get(p.node.id) || 0) < 1) continue;
      const label = String(p.node.id);
      ctx.font = isFocus ? '600 12px ui-sans-serif, -apple-system, "PingFang SC", sans-serif' : '500 10px ui-sans-serif, -apple-system, "PingFang SC", sans-serif';
      const metrics = ctx.measureText(label);
      const padX = isFocus ? 8 : 4;
      const x = p.x + 8;
      const y = p.y + 5;
      if (isFocus) {
        ctx.fillStyle = 'rgba(9,10,15,.92)';
        roundRect(x - padX, y - 10, metrics.width + padX * 2, 18, 5);
        ctx.fill();
        ctx.strokeStyle = 'rgba(232,200,134,.48)';
        ctx.lineWidth = 1;
        roundRect(x - padX, y - 10, metrics.width + padX * 2, 18, 5);
        ctx.stroke();
        ctx.fillStyle = '#fff4d6';
      } else {
        ctx.fillStyle = focusId ? 'rgba(242,224,184,.9)' : 'rgba(199,205,222,.72)';
      }
      ctx.fillText(label, x, y);
    }
  }

  if (hoverId && !focusId) {
    const p = projected.get(hoverId);
    if (p) {
      ctx.strokeStyle = 'rgba(232,200,134,.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function hitTest(x, y) {
  if (!graph.nodes.length) return null;
  const focusBase = focusId ? positions.get(focusId) : null;
  const visible = focusId ? neighborSet(focusId) : null;
  let best = null, bestDistance = 18;
  for (const node of graph.nodes) {
    if (visible && !visible.has(node.id)) continue;
    const p = project(positions.get(node.id), focusBase);
    const distance = Math.hypot(p.x - x, p.y - y);
    const threshold = (focusId ? 12 : 9) + 4 * p.scale;
    if (distance < threshold && distance < bestDistance) {
      bestDistance = distance;
      best = node;
    }
  }
  return best;
}

function showCard(node, x, y) {
  const neighbors = [];
  for (const edge of graph.edges) {
    if (edge.source === node.id) neighbors.push(edge.target);
    if (edge.target === node.id) neighbors.push(edge.source);
  }
  const unique = [...new Set(neighbors)];
  card.innerHTML = `
    <div class="eyebrow">${escapeHtml(node.type || 'node')}</div>
    <h3>${escapeHtml(node.id)}</h3>
    <div class="meta"><span>${unique.length} 条直接关系</span><span>revision ${graph.revision ?? '—'}</span></div>
    <div class="neighbors">${unique.length ? unique.slice(0, 8).map(escapeHtml).join(' · ') + (unique.length > 8 ? ' …' : '') : '暂无直接关系'}</div>
  `;
  card.hidden = false;
  const w = card.offsetWidth || 232;
  const h = card.offsetHeight || 100;
  card.style.left = Math.min(width - w - 12, Math.max(12, x + 16)) + 'px';
  card.style.top = Math.min(height - h - 12, Math.max(12, y - h - 16)) + 'px';
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function setFocus(id) {
  focusId = id;
  focusAnim = 1;
  if (id) {
    camera.targetZoom = Math.max(1.12, camera.zoom);
    camera.yaw = 0.42;
    camera.pitch = -0.18;
  } else {
    camera.targetZoom = 1;
  }
  search.value = '';
  hideResults();
  card.hidden = true;
  hint.style.opacity = id ? '0' : '1';
}

function hideResults() {
  results.hidden = true;
  results.innerHTML = '';
}

function runSearch() {
  const term = search.value.trim().toLowerCase();
  if (!term) {
    hideResults();
    return;
  }
  const matches = graph.nodes
    .filter((n) => String(n.id).toLowerCase().includes(term) || String(n.type).toLowerCase().includes(term))
    .slice(0, 9);
  if (!matches.length) {
    hideResults();
    return;
  }
  results.innerHTML = `<div class="results-head">${matches.length} 个匹配</div>` + matches.map((n, i) =>
    `<button class="result" data-index="${i}"><strong>${escapeHtml(n.id)}</strong><small>${escapeHtml(n.type)}</small></button>`
  ).join('');
  results.hidden = false;
  results.querySelectorAll('.result').forEach((button) => {
    button.addEventListener('click', () => {
      const node = matches[Number(button.dataset.index)];
      if (node) setFocus(node.id);
    });
  });
}

function pointerPosition(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

canvas.addEventListener('pointerdown', (event) => {
  const p = pointerPosition(event);
  drag = { x: p.x, y: p.y, yaw: camera.yaw, pitch: camera.pitch, moved: 0 };
  canvas.classList.add('dragging');
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', (event) => {
  const p = pointerPosition(event);
  lastPointer = p;
  if (drag) {
    const dx = p.x - drag.x, dy = p.y - drag.y;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    camera.yaw = drag.yaw + dx * 0.006;
    camera.pitch = Math.max(-1.2, Math.min(1.2, drag.pitch + dy * 0.005));
    card.hidden = true;
    return;
  }
  const node = hitTest(p.x, p.y);
  if (node?.id !== hoverId) {
    hoverId = node?.id ?? null;
    canvas.style.cursor = node ? 'pointer' : 'grab';
    if (node) showCard(node, p.x, p.y); else card.hidden = true;
  } else if (node) {
    showCard(node, p.x, p.y);
  }
});

canvas.addEventListener('pointerup', (event) => {
  const p = pointerPosition(event);
  if (drag && drag.moved < 5) {
    const node = hitTest(p.x, p.y);
    setFocus(node?.id ?? null);
  }
  drag = null;
  canvas.classList.remove('dragging');
});

canvas.addEventListener('pointerleave', () => {
  if (!drag) {
    hoverId = null;
    card.hidden = true;
    canvas.style.cursor = 'grab';
  }
});

canvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  camera.targetZoom = Math.max(0.45, Math.min(3.6, camera.targetZoom - event.deltaY * 0.0012));
}, { passive: false });

search.addEventListener('input', runSearch);
search.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    search.value = '';
    hideResults();
    setFocus(null);
    search.blur();
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') setFocus(null);
});

document.getElementById('autorotate').addEventListener('click', (event) => {
  autoRotate = !autoRotate;
  event.currentTarget.setAttribute('aria-pressed', String(autoRotate));
});
document.getElementById('reset').addEventListener('click', () => setFocus(null));
document.getElementById('fit').addEventListener('click', () => {
  setFocus(null);
  camera.targetZoom = 1;
  camera.yaw = 0.42;
  camera.pitch = -0.18;
});
document.getElementById('zoomin').addEventListener('click', () => { camera.targetZoom = Math.min(3.6, camera.targetZoom + 0.18); });
document.getElementById('zoomout').addEventListener('click', () => { camera.targetZoom = Math.max(0.45, camera.targetZoom - 0.18); });

function tick() {
  focusMix += (focusAnim - focusMix) * 0.09;
  if (Math.abs(focusAnim - focusMix) < 0.002) focusMix = focusAnim;
  camera.zoom += (camera.targetZoom - camera.zoom) * 0.08;
  render();
  requestAnimationFrame(tick);
}

async function load() {
  resize();
  try {
    const statusResponse = await fetch('/api/status');
    const statusBody = await statusResponse.json();
    if (statusBody.ok) {
      status = statusBody.status;
      const pill = document.getElementById('status');
      const dot = pill.querySelector('.dot');
      dot.className = 'dot ' + (status.indexState === 'ready' ? 'ok' : status.indexState === 'error' ? 'error' : '');
      pill.querySelector('span:last-child').textContent =
        `${status.recordCount ?? 0} records · r${status.revision ?? '—'}`;
    }
    const graphResponse = await fetch('/api/graph');
    const graphBody = await graphResponse.json();
    if (!graphBody.ok) throw new Error(graphBody.error?.message || 'Cannot load graph.');
    buildGraph(graphBody);
  } catch (error) {
    document.getElementById('status').querySelector('span:last-child').textContent = 'offline';
    empty.hidden = false;
    empty.querySelector('h2').textContent = '无法读取模型';
    empty.querySelector('p').textContent = String(error.message || error);
  }
}

window.addEventListener('resize', resize);
tick();
load();
