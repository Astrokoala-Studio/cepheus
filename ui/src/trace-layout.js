// All dimensions are CSS pixels. Give additional neighbors more scrollable space
// while keeping names legible at every host size.
export function traceLayout(width, height, incoming, outgoing) {
  const w = Math.max(220, Math.round(width));
  const narrow = w < 640;
  const step = narrow ? 74 : 105;
  const rowHeight = narrow ? 52 : 64;
  const groupRows = Math.max(incoming.length, outgoing.length, 1);
  const h = Math.max(Math.round(height), narrow
    ? 212 + (incoming.length + outgoing.length) * step
    : 146 + groupRows * step);
  const box = (cx, cy, width, height) => ({ x: cx - width/2, y: cy - height/2, width, height });
  const items = [];

  if (narrow) {
    const cardWidth = Math.min(246, w * .64);
    const top = (h - (incoming.length + outgoing.length) * step - 80) / 2;
    const hubY = top + incoming.length * step + 40;
    const hub = box(w / 2, hubY, cardWidth, 76);
    for (const [links, before] of [[incoming, true], [outgoing, false]]) {
      links.forEach((edge, i) => {
        const cy = hubY + (before ? i - links.length : i + 1) * step;
        const node = box(w / 2, cy, cardWidth - 16, rowHeight);
        const port = before ? node.x : node.x + node.width;
        const hubPort = before ? hub.x : hub.x + hub.width;
        const outer = before ? hub.x - 17 : hub.x + hub.width + 17;
        const fromX = before ? port : hubPort, toX = before ? hubPort : port;
        const fromY = before ? cy : hubY, toY = before ? hubY : cy;
        const bend = before ? -7 : 7;
        const path = 'M '+fromX+' '+fromY+' H '+(outer-bend)+' Q '+outer+' '+fromY+' '+outer+' '+(fromY+7)
          +' V '+(toY-7)+' Q '+outer+' '+toY+' '+(outer-bend)+' '+toY+' H '+toX;
        items.push({edge, before, node, path, label: {x: Math.min(Math.max(outer, 34), w - 34), y: (fromY + toY) / 2}});
      });
    }
    return { width: w, height: h, hub, items };
  }

  const cardWidth = Math.min(252, Math.max(154, w * .174));
  const hubWidth = Math.min(262, Math.max(168, w * .176));
  const hub = box(w / 2, h / 2, hubWidth, 86);
  const spread = Math.min(152, (h - 124) / groupRows);
  const inset = Math.max(26, Math.min(145, w * .09));
  for (const [links, before] of [[incoming, true], [outgoing, false]]) {
    links.forEach((edge, i) => {
      const cy = h / 2 + (i - (links.length - 1) / 2) * spread;
      const node = box(before ? inset + cardWidth/2 : w - inset - cardWidth/2, cy, cardWidth, rowHeight);
      const x1 = before ? node.x + node.width : hub.x + hub.width;
      const x2 = before ? hub.x : node.x;
      const y1 = before ? cy : h / 2, y2 = before ? h / 2 : cy;
      const mid = (x1 + x2) / 2;
      const path = 'M '+x1+' '+y1+' C '+mid+' '+y1+' '+mid+' '+y2+' '+x2+' '+y2;
      items.push({edge, before, node, path, label: {x: (x1 + x2) / 2, y: (y1 + y2) / 2}});
    });
  }
  return { width: w, height: h, hub, items };
}
