import { rows, display } from '/cepheus/client.js';

const ns = 'http://www.w3.org/2000/svg';
function svg(tag, attributes = {}) {
  const element = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

export function mount(element, initial) {
  let props = initial;
  const canvas = svg('svg', { viewBox: '0 0 760 480', role: 'group', 'aria-label': initial.options.label ?? 'Directed relationship graph' });
  canvas.style.cssText = 'width:100%;height:100%;min-height:280px;display:block';
  element.replaceChildren(canvas);
  function render() {
    const focusedId = canvas.contains(document.activeElement) ? document.activeElement.getAttribute('data-node-id') : null;
    const width = Math.max(280, element.clientWidth || 760), height = Math.max(280, element.clientHeight || 480);
    canvas.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const nodes = rows(props.data.nodes), edges = rows(props.data.edges);
    const positions = new Map(nodes.map((node, index) => {
      const angle = index * Math.PI * 2 / Math.max(nodes.length, 1) - Math.PI / 2;
      return [node.$id, { x: width / 2 + Math.cos(angle) * (width / 2 - 65), y: height / 2 + Math.sin(angle) * (height / 2 - 65), node }];
    }));
    canvas.replaceChildren();
    const defs = svg('defs'), markerId = `arrow-${initial.scene.presentation.id.replace(/[^a-z0-9]/gi, '')}-${initial.options.markerId ?? element.id}`;
    const marker = svg('marker', { id: markerId, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse' });
    marker.append(svg('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill: '#9b8060' }));
    defs.append(marker); canvas.append(defs);
    for (const edge of edges) {
      const from = positions.get(edge.$source), to = positions.get(edge.$target);
      if (!from || !to) continue;
      const dx = to.x - from.x, dy = to.y - from.y, distance = Math.hypot(dx, dy) || 1;
      const line = svg('line', { x1: from.x + dx * 19 / distance, y1: from.y + dy * 19 / distance,
        x2: to.x - dx * 24 / distance, y2: to.y - dy * 24 / distance,
        stroke: '#9b8060', 'stroke-width': 1.6, 'marker-end': `url(#${markerId})` });
      const title = svg('title');
      title.textContent = `${edge.$source} → ${edge.$target}`;
      line.append(title); canvas.append(line);
    }
    for (const { x, y, node } of positions.values()) {
      const group = svg('g', { role: 'button', tabindex: 0, 'aria-label': `Select ${node.$id}`, 'aria-pressed': String(props.context.selection?.id === node.$id), 'data-node-id': node.$id });
      group.style.cursor = 'pointer';
      const selected = props.context.selection?.id === node.$id;
      group.append(svg('circle', { cx: x, cy: y, r: selected ? 19 : 15, fill: selected ? '#bd6f36' : '#d5ad72', stroke: '#fff6e8', 'stroke-width': 3 }));
      const label = svg('text', { x, y: y + 39, 'text-anchor': 'middle', fill: '#e8ddcc', 'font-size': 16 });
      label.textContent = display(node[props.options.labelField ?? '$id']);
      group.append(label);
      const title = svg('title');
      title.textContent = Object.entries(node).map(([key, value]) => `${key}: ${display(value)}`).join('\n');
      group.append(title);
      const select = () => props.context.select({ id: node.$id });
      group.addEventListener('click', select);
      group.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(); } });
      canvas.append(group);
      if (focusedId === node.$id) group.focus();
    }
    if (!nodes.length) {
      const text = svg('text', { x: width / 2, y: height / 2, 'text-anchor': 'middle', fill: 'currentColor' });
      text.textContent = 'No matching objects.'; canvas.append(text);
    }
  }
  const unsubscribe = initial.context.subscribe(render);
  const resize = new ResizeObserver(render);
  resize.observe(element);
  render();
  return { update(next) { props = next; render(); }, dispose() { resize.disconnect(); unsubscribe(); element.replaceChildren(); } };
}
