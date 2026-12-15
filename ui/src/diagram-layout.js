import dagre from '@dagrejs/dagre';

// Component cards carry a kind line, a label and one responsibility line, so the
// box is wider than a flow step and never resized by text length: an even grid
// of cards is what makes a system diagram scannable.
export const diagramDimensions = (compact) => compact ? { width: 198, height: 72 } : { width: 226, height: 100 };

const labelWidth = (text) => [...(text ?? '')].reduce((sum, char) => sum + (char.codePointAt(0) > 255 ? 12 : 6.5), 0);
const bounded = (value, fallback) => Number.isFinite(value) ? Math.max(24, Math.min(240, value)) : fallback;

// Compound Dagre lays out the components and the boundary frames together, so a
// frame never swallows a component that does not belong to it. Frames are then
// tightened around their members and clamped inside Dagre's own reservation.
export function layoutDiagram(items, edges, boundaries, { compact = false, direction = 'LR', width = 1000, height = 520,
  nodeSpacing, rankSpacing, groupPad = 26 } = {}) {
  const dimensions = diagramDimensions(compact);
  const clusterOf = (item) => item.groupId || '';
  const members = new Map();
  for (const item of items) {
    const id = clusterOf(item);
    if (!id) continue;
    if (!members.has(id)) members.set(id, []);
    members.get(id).push(item.id);
  }
  const framed = new Set([...members.keys()].filter((id) => boundaries.some((boundary) => boundary.id === id)));
  const make = (orientation) => {
    const graph = new dagre.graphlib.Graph({ compound: true, multigraph: true });
    graph.setGraph({ rankdir: orientation, nodesep: bounded(nodeSpacing, compact ? 40 : 48),
      ranksep: bounded(rankSpacing, compact ? 62 : 80), edgesep: 20, marginx: 26, marginy: 26 });
    graph.setDefaultEdgeLabel(() => ({}));
    for (const id of framed) {
      graph.setNode(`cluster:${id}`, {});
      for (const member of members.get(id) ?? []) {
        graph.setNode(member, { ...dimensions });
        graph.setParent(member, `cluster:${id}`);
      }
    }
    for (const item of items) if (!framed.has(clusterOf(item))) graph.setNode(item.id, { ...dimensions });
    let index = 0;
    for (const edge of edges) {
      const text = labelWidth(edge.label);
      graph.setEdge(edge.source, edge.target, { width: text ? Math.min(260, text + 18) : 0,
        height: text ? 24 : 0, labelpos: 'c' }, `e${index++}`);
    }
    if (items.length) dagre.layout(graph);
    const bounds = graph.graph();
    const positions = new Map();
    for (const item of items) {
      const point = graph.node(item.id);
      if (!point) continue;
      positions.set(item.id, { x: Math.round(point.x - dimensions.width / 2), y: Math.round(point.y - dimensions.height / 2) });
    }
    const frames = new Map();
    for (const id of framed) {
      const cluster = graph.node(`cluster:${id}`);
      const placed = (members.get(id) ?? []).map((member) => positions.get(member)).filter(Boolean);
      if (!placed.length) continue;
      const pad = Math.max(12, groupPad);
      let left = Math.min(...placed.map((point) => point.x)) - pad;
      let top = Math.min(...placed.map((point) => point.y)) - pad - 12;
      let right = Math.max(...placed.map((point) => point.x + dimensions.width)) + pad;
      let bottom = Math.max(...placed.map((point) => point.y + dimensions.height)) + pad * .6;
      if (Number.isFinite(cluster?.x)) {
        const inset = 6;
        left = Math.max(left, cluster.x - cluster.width / 2 + inset);
        top = Math.max(top, cluster.y - cluster.height / 2 + inset);
        right = Math.min(right, cluster.x + cluster.width / 2 - inset);
        bottom = Math.min(bottom, cluster.y + cluster.height / 2 - inset);
      }
      frames.set(id, { x: Math.round(left), y: Math.round(top), width: Math.round(Math.max(dimensions.width + pad, right - left)),
        height: Math.round(Math.max(dimensions.height, bottom - top)) });
    }
    const routes = new Map();
    for (const edge of edges) {
      const source = positions.get(edge.source), target = positions.get(edge.target);
      if (!source || !target || routes.has(edge.id)) continue;
      routes.set(edge.id, { x: (source.x + target.x + dimensions.width) / 2, y: (source.y + target.y + dimensions.height) / 2 });
    }
    return { direction: orientation, dimensions, positions, frames, routes,
      width: bounds.width || 1, height: bounds.height || 1 };
  };
  if (direction !== 'auto') return make(direction === 'TB' ? 'TB' : 'LR');
  const horizontal = make('LR'), vertical = make('TB');
  // Compare how much of the viewport each direction actually fills: a wide graph
  // scales down to a thin band just as easily as a tall one fits by width.
  const coverage = (layout) => {
    const scale = Math.min(Math.max(1, width) / layout.width, Math.max(1, height) / layout.height, 1);
    return (layout.width * scale * layout.height * scale) / (Math.max(1, width) * Math.max(1, height));
  };
  return coverage(vertical) > coverage(horizontal) * 1.02 ? vertical : horizontal;
}

// Attach a connection to the sides that actually face each other, so a vertical
// neighbour does not receive an arrow that loops out to the right.
export const sidePair = (from, to, dimensions) => {
  const dx = to.x - from.x, dy = to.y - from.y;
  if (Math.abs(dx) >= Math.abs(dy) * .8) return dx >= 0 ? ['r', 'l'] : ['l', 'r'];
  return dy >= 0 ? ['b', 't'] : ['t', 'b'];
};

// Connections never share an attachment point: every line arriving on the same
// side gets its own port, ordered by where the far end sits, so parallel arrows
// stay apart instead of merging into one stem at the border. Lines leaving the
// same side also take their own corridor, otherwise two arrows to different
// targets would run down one vertical and read as a single line.
export const corridorGap = 26;

export function portSeats(edges, positions, dimensions) {
  const { width, height } = dimensions;
  const buckets = new Map(), sides = new Map(), ranks = new Map(), seats = new Map();
  for (const edge of edges) {
    const from = positions.get(edge.source), to = positions.get(edge.target);
    if (!from || !to) continue;
    const [fromSide, toSide] = sidePair(from, to, dimensions);
    sides.set(edge.id, { fromSide, toSide });
    for (const [nodeId, side, otherId] of [[edge.source, fromSide, edge.target], [edge.target, toSide, edge.source]]) {
      const key = `${nodeId}|${side}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push({ id: edge.id, other: positions.get(otherId) });
    }
  }
  const fractions = new Map();
  for (const [key, entries] of buckets) {
    const side = key.split('|')[1], horizontal = side === 'l' || side === 'r';
    entries.sort((a, b) => {
      const va = horizontal ? (a.other?.y ?? 0) + height / 2 : (a.other?.x ?? 0) + width / 2;
      const vb = horizontal ? (b.other?.y ?? 0) + height / 2 : (b.other?.x ?? 0) + width / 2;
      return va - vb || a.id.localeCompare(b.id);
    });
    entries.forEach((entry, index) => {
      fractions.set(`${key}|${entry.id}`, (index + 1) / (entries.length + 1));
      ranks.set(`${key}|${entry.id}`, { index, count: entries.length });
    });
  }
  for (const edge of edges) {
    const side = sides.get(edge.id);
    if (!side) continue;
    const point = (node, at, fraction) => at === 'l' || at === 'r'
      ? { x: node.x + (at === 'l' ? 0 : width), y: node.y + height * fraction }
      : { x: node.x + width * fraction, y: node.y + (at === 't' ? 0 : height) };
    seats.set(edge.id, { ...side,
      from: point(positions.get(edge.source), side.fromSide, fractions.get(`${edge.source}|${side.fromSide}|${edge.id}`) ?? .5),
      to: point(positions.get(edge.target), side.toSide, fractions.get(`${edge.target}|${side.toSide}|${edge.id}`) ?? .5) });
  }
  // Two lines whose corridor lands on the same column overlap even when they
  // leave different components — a query engine and the document above it can
  // both drop into the same x. Columns are shared, so the lanes are assigned
  // per column, not per component.
  const columns = new Map();
  for (const [id, seat] of seats) {
    const horizontal = seat.fromSide === 'l' || seat.fromSide === 'r';
    const middle = horizontal ? (seat.from.x + seat.to.x) / 2 : (seat.from.y + seat.to.y) / 2;
    const key = `${horizontal ? 'h' : 'v'}${Math.round(middle / 12)}`;
    if (!columns.has(key)) columns.set(key, []);
    columns.get(key).push({ id, seat, horizontal });
  }
  for (const entries of columns.values()) {
    entries.sort((a, b) => {
      const va = a.horizontal ? a.seat.from.y : a.seat.from.x;
      const vb = b.horizontal ? b.seat.from.y : b.seat.from.x;
      return va - vb || a.id.localeCompare(b.id);
    });
    entries.forEach(({ id, seat }, index) => seats.set(id, { ...seat,
      lane: (index - (entries.length - 1) / 2) * corridorGap,
      labelAt: entries.length > 1 ? (index + 1) / (entries.length + 1) : .5 }));
  }
  return seats;
}

// The orthogonal route a connection takes: straight out of the port, across its
// own corridor, then into the far port. `lane` is what keeps lines that leave
// the same side from sharing a corridor.
export function routeCorners(from, to, fromSide, lane = 0) {
  return fromSide === 'l' || fromSide === 'r'
    ? [[from.x, from.y], [(from.x + to.x) / 2 + lane, from.y], [(from.x + to.x) / 2 + lane, to.y], [to.x, to.y]]
    : [[from.x, from.y], [from.x, (from.y + to.y) / 2 + lane], [to.x, (from.y + to.y) / 2 + lane], [to.x, to.y]];
}

// Where a label sits on that route, as a fraction of its drawn length.
export function pointAlong(corners, fraction = .5) {
  const spans = [];
  let total = 0;
  for (let index = 1; index < corners.length; index++) {
    const length = Math.hypot(corners[index][0] - corners[index - 1][0], corners[index][1] - corners[index - 1][1]);
    spans.push(length); total += length;
  }
  let target = total * fraction;
  for (let index = 0; index < spans.length; index++) {
    if (target <= spans[index] || index === spans.length - 1) {
      const ratio = spans[index] ? Math.min(1, target / spans[index]) : 0;
      const [px, py] = corners[index], [nx, ny] = corners[index + 1];
      return { x: px + (nx - px) * ratio, y: py + (ny - py) * ratio };
    }
    target -= spans[index];
  }
  return { x: corners[0][0], y: corners[0][1] };
}

