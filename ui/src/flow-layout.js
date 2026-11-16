import dagre from '@dagrejs/dagre';

export const flowDimensions = (compact) => compact ? { width: 184, height: 56 } : { width: 260, height: 128 };

// Reserve actual room for labels as well as the connector's bends. Keeping
// layout pure also lets resize decisions use the graph's bounds, not a breakpoint.
export function layoutFlow(items, edges, { compact = false, direction = 'LR', width = 1000, height = 420,
  nodeSpacing, rankSpacing } = {}) {
  const dimensions = flowDimensions(compact);
  const bounded = (value, fallback) => Number.isFinite(value) ? Math.max(24, Math.min(240, value)) : fallback;
  const make = (orientation) => {
    const graph = new dagre.graphlib.Graph().setDefaultEdgeLabel(() => ({}));
    graph.setGraph({ rankdir: orientation, nodesep: bounded(nodeSpacing, compact ? 44 : 52),
      ranksep: bounded(rankSpacing, compact ? 64 : 85), edgesep: 24, marginx: 20, marginy: 20 });
    const key = (id) => `cepheus:${id}`;
    for (const item of items) graph.setNode(key(item.id), { ...dimensions });
    for (const edge of edges) {
      const labelWidth = [...(edge.label ?? '')].reduce((sum, char) => sum + (char.codePointAt(0) > 255 ? 12 : 6.5), 0);
      graph.setEdge(key(edge.source), key(edge.target), { width: labelWidth ? Math.min(240, labelWidth + 16) : 0,
        height: labelWidth ? 24 : 0, labelpos: 'c' });
    }
    if (items.length) dagre.layout(graph);
    const bounds = graph.graph();
    return { direction: orientation, dimensions, width: bounds.width || 1, height: bounds.height || 1,
      routes: new Map(edges.map((edge) => [edge.id, graph.edge(key(edge.source), key(edge.target))])),
      positions: new Map(items.map((item) => {
        const point = graph.node(key(item.id));
        return [item.id, { x: point.x - dimensions.width / 2, y: point.y - dimensions.height / 2 }];
      })) };
  };
  if (direction !== 'auto') return make(direction === 'TB' ? 'TB' : 'LR');
  const horizontal = make('LR'), vertical = make('TB');
  const fit = (layout) => Math.min(Math.max(1, width) / layout.width, Math.max(1, height) / layout.height, 1);
  // Preserve a familiar horizontal reading when both orientations fit equally.
  return fit(vertical) > fit(horizontal) * 1.08 ? vertical : horizontal;
}

// Round Dagre's routed polyline without replacing it with a midpoint shortcut
// through intervening nodes. Endpoints stay attached to Svelte Flow's handles.
export function flowEdgePath(source, target, routed = []) {
  const points = [source, ...routed.slice(1, -1), target]
    .filter((point, at, all) => !at || point.x !== all[at - 1].x || point.y !== all[at - 1].y);
  let path = `M${source.x},${source.y}`;
  for (let at = 1; at < points.length - 1; at++) {
    const before = points[at - 1], point = points[at], after = points[at + 1];
    const incoming = Math.hypot(point.x - before.x, point.y - before.y);
    const outgoing = Math.hypot(after.x - point.x, after.y - point.y);
    const radius = Math.min(12, incoming / 2, outgoing / 2);
    const start = { x: point.x - (point.x - before.x) / incoming * radius, y: point.y - (point.y - before.y) / incoming * radius };
    const end = { x: point.x + (after.x - point.x) / outgoing * radius, y: point.y + (after.y - point.y) / outgoing * radius };
    path += ` L${start.x},${start.y} Q${point.x},${point.y} ${end.x},${end.y}`;
  }
  return `${path} L${target.x},${target.y}`;
}
