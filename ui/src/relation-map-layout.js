import { hashString } from './relation-map-data.js';

function seededAngle(id) {
  return ((hashString(id) % 3600) / 3600) * Math.PI * 2;
}

/**
 * Deterministic force-directed + group-clustered layout.
 * Respects pinned `savedPositions` (from `.cepv` `layout.positions`).
 */
export function computeRelationLayout(items, edges, groups, savedPositions = {}) {
  const positions = new Map();
  if (!items.length) return positions;

  const count = items.length;
  const baseRadius = Math.max(150, Math.sqrt(count) * 85);

  // Place group anchors evenly on a ring
  const groupAnchors = new Map();
  const groupCount = Math.max(1, groups.length);
  groups.forEach((g, idx) => {
    const angle = (idx / groupCount) * Math.PI * 2 - Math.PI / 2;
    const dist = groups.length > 1 ? baseRadius * 0.62 : 0;
    groupAnchors.set(g.id, {
      x: Math.cos(angle) * dist,
      y: Math.sin(angle) * dist,
    });
  });

  // Initialize node state
  const state = items.map((item, idx) => {
    const saved = savedPositions?.[item.id];
    const hasSaved = saved && Number.isFinite(saved.x) && Number.isFinite(saved.y);
    const anchor = item.groupId ? groupAnchors.get(item.groupId) : null;
    const spread = anchor ? Math.max(65, Math.sqrt(count) * 28) : baseRadius * 0.85;
    const angle = (idx / count) * Math.PI * 2 + (seededAngle(item.id) * 0.08);
    return {
      id: item.id,
      groupId: item.groupId,
      pinned: hasSaved,
      x: hasSaved ? saved.x : (anchor ? anchor.x : 0) + Math.cos(angle) * spread,
      y: hasSaved ? saved.y : (anchor ? anchor.y : 0) + Math.sin(angle) * spread,
      vx: 0,
      vy: 0,
    };
  });

  const indexById = new Map(state.map((node, i) => [node.id, i]));
  const linkPairs = edges
    .map((e) => [indexById.get(e.source), indexById.get(e.target)])
    .filter(([a, b]) => a != null && b != null && a !== b);

  const idealLink = Math.max(145, Math.min(220, 125 + count * 3));
  const minDist = 110;
  const iterations = Math.min(180, 90 + count * 3);

  for (let iter = 0; iter < iterations; iter++) {
    const alpha = 1 - iter / iterations;
    const step = 0.25 + 0.55 * alpha;

    // 1. Repulsion between all pairs
    for (let i = 0; i < state.length; i++) {
      for (let j = i + 1; j < state.length; j++) {
        const a = state[i], b = state[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distSq = dx * dx + dy * dy;
        if (distSq < 1) {
          const ang = seededAngle(`${a.id}:${b.id}`);
          dx = Math.cos(ang);
          dy = Math.sin(ang);
          distSq = 1;
        }
        const dist = Math.sqrt(distSq);
        const sameGroup = a.groupId && a.groupId === b.groupId;
        const repulse = (sameGroup ? 13000 : 22000) / distSq;
        const overlap = dist < minDist ? (minDist - dist) * 0.45 : 0;
        const fx = (dx / dist) * (repulse + overlap);
        const fy = (dy / dist) * (repulse + overlap);
        if (!a.pinned) { a.vx -= fx; a.vy -= fy; }
        if (!b.pinned) { b.vx += fx; b.vy += fy; }
      }
    }

    // 2. Spring attraction along edges
    for (const [ai, bi] of linkPairs) {
      const a = state[ai], b = state[bi];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const force = (dist - idealLink) * 0.045;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      if (!a.pinned) { a.vx += fx; a.vy += fy; }
      if (!b.pinned) { b.vx -= fx; b.vy -= fy; }
    }

    // 3. Gentle group cohesion & global centering
    for (const node of state) {
      if (node.pinned) continue;
      const anchor = node.groupId ? groupAnchors.get(node.groupId) : null;
      if (anchor) {
        node.vx += (anchor.x - node.x) * 0.028;
        node.vy += (anchor.y - node.y) * 0.028;
      } else {
        node.vx += -node.x * 0.015;
        node.vy += -node.y * 0.015;
      }
      const speed = Math.hypot(node.vx, node.vy);
      const maxSpeed = 32 * step;
      if (speed > maxSpeed) {
        node.vx = (node.vx / speed) * maxSpeed;
        node.vy = (node.vy / speed) * maxSpeed;
      }
      node.x += node.vx;
      node.y += node.vy;
      node.vx *= 0.6;
      node.vy *= 0.6;
    }
  }

  for (const node of state) {
    positions.set(node.id, {
      x: Math.round(node.x * 10) / 10,
      y: Math.round(node.y * 10) / 10,
    });
  }
  return positions;
}

function cross(o, a, b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function convexHull(points) {
  if (points.length <= 2) return points;
  const sorted = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const lower = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

function smoothClosedPath(pts) {
  if (pts.length < 3) return '';
  const n = pts.length;
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const start = mid(pts[n - 1], pts[0]);
  let d = `M ${start.x.toFixed(1)} ${start.y.toFixed(1)}`;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const next = pts[(i + 1) % n];
    const m = mid(p, next);
    d += ` Q ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${m.x.toFixed(1)} ${m.y.toFixed(1)}`;
  }
  return `${d} Z`;
}

function polygonPath(pts) {
  if (pts.length < 3) return '';
  return `M ${pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ')} Z`;
}

/**
 * Compute translucent padded group hull SVG paths behind member nodes.
 * Supports smooth organic hulls (avatar mode) and crisp polygonal hulls (minimal mode).
 */
export function computeGroupHulls(groups, positions, nodeRadius = 28, style = 'avatar') {
  const pad = style === 'minimal' ? Math.max(22, nodeRadius + 16) : nodeRadius + 36;
  const hulls = [];
  for (const group of groups) {
    const pts = group.members.map((id) => positions.get(id)).filter(Boolean);
    if (pts.length < 2) continue;

    let expanded;
    if (pts.length === 2) {
      const [a, b] = pts;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.max(1, Math.hypot(dx, dy));
      const nx = -dy / len;
      const ny = dx / len;
      const ex = dx / len;
      const ey = dy / len;
      const sidePad = style === 'minimal' ? pad * 0.72 : pad * 0.85;
      expanded = [
        { x: a.x - ex * pad + nx * sidePad, y: a.y - ey * pad + ny * sidePad },
        { x: b.x + ex * pad + nx * sidePad, y: b.y + ey * pad + ny * sidePad },
        { x: b.x + ex * pad - nx * sidePad, y: b.y + ey * pad - ny * sidePad },
        { x: a.x - ex * pad - nx * sidePad, y: a.y - ey * pad - ny * sidePad },
      ];
    } else {
      const hull = convexHull(pts);
      const cx = hull.reduce((s, p) => s + p.x, 0) / hull.length;
      const cy = hull.reduce((s, p) => s + p.y, 0) / hull.length;
      expanded = hull.map((p) => {
        const dx = p.x - cx;
        const dy = p.y - cy;
        const len = Math.max(1, Math.hypot(dx, dy));
        return { x: p.x + (dx / len) * pad, y: p.y + (dy / len) * pad };
      });
    }

    const minY = Math.min(...expanded.map((p) => p.y));
    const avgX = expanded.reduce((s, p) => s + p.x, 0) / expanded.length;
    hulls.push({
      id: group.id,
      label: group.label,
      color: group.color,
      count: pts.length,
      path: style === 'minimal' ? polygonPath(expanded) : smoothClosedPath(expanded),
      labelX: avgX,
      labelY: minY + 18,
    });
  }
  return hulls;
}

/**
 * Compute straight or smoothly curved SVG path and midpoint label coordinates for an edge.
 * Accepts per-endpoint radii so minimal mode can scale dot radii by degree.
 */
export function computeEdgeGeometry(edge, sourcePos, targetPos, sourceRadius = 28, targetRadius = sourceRadius, hasArrow = true) {
  if (!sourcePos || !targetPos) return null;
  const dx = targetPos.x - sourcePos.x;
  const dy = targetPos.y - sourcePos.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return null;

  const ux = dx / dist;
  const uy = dy / dist;
  // Canonical normal direction based on sorted endpoints so multi-edges fan symmetrically
  const flip = edge.source > edge.target ? -1 : 1;
  const nx = -uy * flip;
  const ny = ux * flip;

  const spread = edge.pairCount > 1
    ? (edge.pairIndex - (edge.pairCount - 1) / 2) * (hasArrow ? 34 : 24)
    : 0;

  const padStart = sourceRadius + (hasArrow ? (edge.mutual ? 9 : 5) : 3);
  const padEnd = targetRadius + (hasArrow ? 9 : 3);
  if (dist <= padStart + padEnd + 4) return null;

  const sx = sourcePos.x + ux * padStart;
  const sy = sourcePos.y + uy * padStart;
  const tx = targetPos.x - ux * padEnd;
  const ty = targetPos.y - uy * padEnd;

  const mx = (sx + tx) / 2 + nx * spread;
  const my = (sy + ty) / 2 + ny * spread;

  // Quadratic bezier midpoint at t = 0.5
  const labelX = 0.25 * sx + 0.5 * mx + 0.25 * tx;
  const labelY = 0.25 * sy + 0.5 * my + 0.25 * ty;

  const path = Math.abs(spread) < 0.5
    ? `M ${sx.toFixed(1)} ${sy.toFixed(1)} L ${tx.toFixed(1)} ${ty.toFixed(1)}`
    : `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}`;

  return { path, labelX, labelY, sx, sy, tx, ty };
}

export function computeBounds(positions, pad = 120) {
  const pts = [...positions.values()];
  if (!pts.length) return { minX: -300, minY: -200, maxX: 300, maxY: 200, width: 600, height: 400 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  minX -= pad; minY -= pad; maxX += pad; maxY += pad;
  return { minX, minY, maxX, maxY, width: Math.max(320, maxX - minX), height: Math.max(240, maxY - minY) };
}
