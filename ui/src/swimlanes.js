import { layoutFlow } from './flow-layout.js';

// Dagre orders the ranks, including graphs with cycles. Each lane gets enough
// vertical tracks for all records that share a rank within that lane.
export function swimlanes(items, edges, fallback) {
  const { positions } = layoutFlow(items, edges, { direction: 'LR', compact: true });
  const ranks = [...new Set(items.map(item => positions.get(item.id).x))].sort((a,b) => a-b);
  const columnOf = new Map(ranks.map((x,index) => [x,index]));
  const lanes = new Map(), nodes = new Map();
  const entries = new Set(edges.map(edge => edge.target));
  const exits = new Map();
  for (const edge of edges) exits.set(edge.source, 1 + (exits.get(edge.source) ?? 0));

  for (const item of items) {
    const owner = item.group || fallback;
    if (!lanes.has(owner)) lanes.set(owner, {owner, counts:new Map(), depth:1, total:0});
    const lane = lanes.get(owner);
    const col = columnOf.get(positions.get(item.id).x);
    const slot = lane.counts.get(col) ?? 0;
    lane.counts.set(col, slot + 1);
    lane.depth = Math.max(lane.depth, slot + 1);
    lane.total++;
    const degree = exits.get(item.id) ?? 0;
    const kind = degree > 1 ? 'fork' : !degree ? 'end' : !entries.has(item.id) ? 'start' : 'step';
    nodes.set(item.id, {item,lane,slot,col,kind});
  }

  const rail = 110, pitch = 146, card = 110, band = 71, nodeHeight = 42;
  let height = 0;
  for (const lane of lanes.values()) {
    lane.y = height;
    lane.height = band * lane.depth;
    height += lane.height;
  }
  for (const node of nodes.values()) {
    node.x = rail + node.col*pitch + 18;
    node.y = node.lane.y + node.slot*band + (band-nodeHeight)/2;
  }
  const wires = edges.map(edge => {
    const from = nodes.get(edge.source), to = nodes.get(edge.target);
    const x = from.x+card, y = from.y+nodeHeight/2, end = to.x-2, dest = to.y+nodeHeight/2;
    const gutter = from.y + nodeHeight + 7;
    let points;
    if (to.col === from.col+1 && y === dest) {
      points = [[x,y],[end,dest]];
    } else if (to.col === from.col+1) {
      const turn = (x+end)/2;
      points = [[x,y],[turn,y],[turn,dest],[end,dest]];
    } else {
      points = [[x,y],[x+9,y],[x+9,gutter],[end-7,gutter],[end-7,dest],[end,dest]];
    }
    // Put each branch label in its target's upper margin so it stays beside
    // the receiving step and clear of other lane crossings.
    return {edge, labelX:to.x+card/2, labelY:to.y-3,
      points:points.map(pair=>pair.join(',')).join(' ')};
  });
  return {lanes:[...lanes.values()],nodes:[...nodes.values()],wires,height,width:rail+Math.max(1,ranks.length)*pitch,rail,card,nodeHeight};
}
