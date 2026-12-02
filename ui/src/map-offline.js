import { geoMercator, geoPath, geoGraticule10, geoDistance, geoArea } from 'd3-geo';
import basemap from './map-basemap.json';
import { mapData } from './map-data.js';

// Natural Earth's GeoJSON follows the planar winding convention; D3's spherical
// polygons use the reverse convention for areas smaller than a hemisphere.
for (const geometry of basemap.land.geometries) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  for (const polygon of polygons) if (geoArea({ type: 'Polygon', coordinates: polygon }) > 2 * Math.PI) {
    for (const ring of polygon) ring.reverse();
  }
}
const svgNS = 'http://www.w3.org/2000/svg';
const css = `.place-index{padding:16px clamp(14px,3%,36px);background:var(--cp-bg)}.place-index h3{margin:0 0 12px;color:var(--cp-fg);font:650 18px system-ui}.place-index .keys{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:0 18px}.place-index .keys button{display:flex;flex-direction:column;text-align:left;border:0;border-top:1px solid var(--cp-line);padding:8px 0;color:var(--cp-fg);font-weight:600}.place-index .keys small{font:10px monospace;color:var(--cp-muted)}.place-index .keys button[aria-pressed=true]{color:var(--cp-accent-ink)}:host{display:block;min-width:0;font:12px/1.5 system-ui,-apple-system,"Microsoft YaHei",sans-serif;color:var(--cp-fg)}*{box-sizing:border-box}figure{margin:0}svg{display:block;width:100%;height:auto;background:var(--cp-panel);border-radius:6px;overflow:hidden}.land{fill:var(--cp-surface);stroke:var(--cp-line-strong);stroke-width:.7}.river{fill:none;stroke:var(--cp-series-1);stroke-width:1.2}.grid{fill:none;stroke:var(--cp-muted);stroke-width:.5;opacity:.18}.pin{fill:var(--cp-accent);stroke:var(--cp-surface);stroke-width:2}.active .pin{fill:var(--cp-series-4)}.halo{fill:var(--cp-accent-soft);stroke:var(--cp-accent)}g[role=button]{cursor:pointer;outline:none}g[role=button]:focus-visible .pin{stroke:var(--cp-muted);stroke-width:4}.label{font-size:12px;fill:var(--cp-fg);paint-order:stroke;stroke:var(--cp-surface);stroke-width:4;stroke-linejoin:round}.active .label{fill:var(--cp-accent-ink);font-weight:650}.scale{fill:var(--cp-muted);font-size:10px}.scale-line{stroke:var(--cp-muted);fill:none}.north{fill:var(--cp-muted);font-size:10px}figcaption{display:flex;flex-wrap:wrap;gap:2px 12px;padding:5px 0 0;font-size:10px;color:var(--cp-muted)}a{color:inherit;text-decoration:none}a:hover{text-decoration:underline}.note{margin:5px 0;font-size:11px;color:var(--cp-muted);overflow-wrap:anywhere}.empty{margin:8px 0;color:var(--cp-muted);font-size:11px}.caption{margin:6px 0;font-size:11px}.keys{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}.keys button{font:inherit;border:0;border-bottom:1px dotted var(--cp-line-strong);color:var(--cp-muted);background:none;padding:0;cursor:pointer}.keys button[aria-pressed=true]{color:var(--cp-accent-ink)}.keys button:focus-visible,a:focus-visible{outline:2px solid var(--cp-accent);outline-offset:2px}`;
function node(name, attributes = {}, text) {
  const element = document.createElementNS(svgNS, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (text != null) element.textContent = text;
  return element;
}

export function mount(element, initial, hooks = {}) {
  let props = initial, disposed = false, frame, lastWidth = 0;
  const root = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
  const style = document.createElement('style'); style.textContent = css;
  const container = document.createElement('div'); root.replaceChildren(style, container);
  const zh = () => String(props.options.locale ?? 'en').startsWith('zh');
  function render() {
    if (disposed) return;
    hooks.beforeRender?.();
    const options = props.options, model = mapData(props.data, options);
    const focusId = options.focusId ?? (options.info ? props.scene?.info?.id : props.context.selection?.id);
    const focus = model.items.find((item) => item.id === focusId);
    container.replaceChildren();
    if (options.info && !focus || !model.items.length) {
      const text = document.createElement('p'); text.className = 'empty'; text.dataset.mapEmpty = '';
      const status = options.locationStatus;
      text.textContent = (status === 'pending' ? (zh() ? '正在按地名查找位置…' : 'Looking up the place name…') :
        status === 'ambiguous' ? (zh() ? '有多个或近似匹配，请补充所在地区。' : 'Ambiguous matches; add a region to narrow the name.') :
        status === 'unavailable' ? (zh() ? '位置查询暂不可用。' : 'Place lookup is unavailable.') :
        status === 'not_found' ? (zh() ? '未找到匹配地点。' : 'No matching place was found.') :
        (zh() ? '暂无位置。' : 'No location available.')) +
        (model.partial ? (zh() ? '当前是部分查询结果。' : ' Partial query results.') : '');
      container.append(text); hooks.afterRender?.(); return;
    }
    const width = Math.max(180, element.clientWidth || 316), height = options.info ? 180 : Math.max(220, Math.min(480, width * .58));
    lastWidth = element.clientWidth;
    const center = focus ?? model.items[0];
    const projection = geoMercator().rotate([-center.longitude, 0]).center([0, center.latitude]);
    let visible = model.items;
    if (options.info) {
      // Nearby peer records supply geographic context without another browser query.
      visible = model.items.filter((item) => geoDistance([center.longitude, center.latitude], [item.longitude, item.latitude]) * 6371 <= 900)
        .sort((a, b) => geoDistance([center.longitude, center.latitude], [a.longitude, a.latitude]) - geoDistance([center.longitude, center.latitude], [b.longitude, b.latitude])).slice(0, 5);
    }
    const points = { type: 'MultiPoint', coordinates: visible.map((item) => [item.longitude, item.latitude]) };
    projection.fitExtent([[36, 28], [width - 42, height - 48]], points);
    // Cap close views: this schematic physical basemap is not a street map.
    const maximumScale = width / (6 * Math.PI / 180);
    if (!Number.isFinite(projection.scale()) || projection.scale() > maximumScale) {
      projection.scale(maximumScale).translate([width / 2, height / 2]);
    }
    projection.clipExtent([[0, 0], [width, height]]);
    const path = geoPath(projection), figure = document.createElement('figure');
    const svg = node('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': zh() ? '地点位置示意图' : 'Place location map', 'data-cepheus-map': '' });
    svg.append(node('path', { class: 'land', d: path(basemap.land) ?? '' }), node('path', { class: 'grid', d: path(geoGraticule10()) ?? '' }), node('path', { class: 'river', d: path(basemap.rivers) ?? '' }));
    const occupied = [];
    // Selected labels get first choice; omit overlapping secondary labels.
    const ordered = [...visible].sort((a, b) => Number(b.id === focusId) - Number(a.id === focusId));
    for (const item of ordered) {
      const [x, y] = projection([item.longitude, item.latitude]);
      if (x < 8 || x > width - 8 || y < 8 || y > height - 8) continue;
      const selected = item.id === focusId;
      const group = node('g', { transform: `translate(${x},${y})`, class: selected ? 'active' : '', role: 'button', tabindex: 0,
        'data-latitude':item.latitude, 'data-longitude':item.longitude,
        'aria-label': item.label, 'aria-pressed': String(selected), 'data-cepheus-ref': item.id });
      group.append(node('title', {}, item.label));
      if (selected) group.append(node('circle', { class: 'halo', r: 13 }));
      group.append(node('circle', { class: 'pin', r: selected ? 5 : 4 }));
      const labelWidth = item.label.length * 12;
      const candidates = [{ dx: 9, dy: 4, anchor: 'start' }, { dx: -9, dy: 4, anchor: 'end' },
        { dx: 0, dy: -11, anchor: 'middle' }, { dx: 0, dy: 21, anchor: 'middle' }];
      for (const candidate of candidates) {
        const { dx, dy, anchor } = candidate;
        const box = { x: x + dx - (anchor === 'end' ? labelWidth : anchor === 'middle' ? labelWidth / 2 : 0), y: y + dy - 13, w: labelWidth, h: 17 };
        if (box.x < 3 || box.x + box.w > width - 3 || box.y < 3 || box.y + box.h > height - 28 ||
            occupied.some((b) => box.x < b.x + b.w && box.x + box.w > b.x && box.y < b.y + b.h && box.y + box.h > b.y) ||
            visible.some((other) => { if (other.id === item.id) return false; const [px, py] = projection([other.longitude,other.latitude]); return px > box.x - 5 && px < box.x + box.w + 5 && py > box.y - 5 && py < box.y + box.h + 5; })) continue;
        group.append(node('text', { class: 'label', x: dx, y: dy, 'text-anchor': anchor }, item.label)); occupied.push(box); break;
      }
      const select = () => { if (!options.info) queueMicrotask(() => { if (!disposed) props.context.select({ id: item.id }); }); };
      group.addEventListener('click', select);
      group.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); group.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true })); } });
      svg.append(group);
    }
    const scaleY = height - 16, start = projection.invert([15, scaleY]), end = projection.invert([95, scaleY]);
    const distance = geoDistance(start, end) * 6371;
    const km = 10 ** Math.floor(Math.log10(distance));
    const nice = [1, 2, 5, 10].map((n) => n * km).filter((n) => n <= distance).at(-1) ?? 1;
    const length = 80 * nice / distance;
    svg.append(node('path', { class: 'scale-line', d: `M15,${scaleY - 4}v4h${length}v-4` }), node('text', { class: 'scale', x: 15, y: scaleY - 7 }, `≈ ${nice} km`), node('text', { class: 'north', x: width - 18, y: 18 }, 'N ↑'));
    const attribution = document.createElement('figcaption');
    const credit = document.createElement('a'); credit.href = 'https://www.naturalearthdata.com/'; credit.target = '_blank'; credit.rel = 'noopener noreferrer'; credit.textContent = 'Natural Earth';
    attribution.append(credit); figure.append(svg, attribution); container.append(figure);
    if (!options.info) {
      const keys = document.createElement('div'); keys.className = 'keys';
      const index = document.createElement('section'); index.className = 'place-index';
      const heading = document.createElement('h3');
      heading.textContent = (zh() ? '地点索引' : 'Place index') + ' · ' + visible.length;
      index.append(heading);
      for (const item of visible) {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = item.label;
        const coordinates = document.createElement('small');
        coordinates.textContent = `${item.latitude.toFixed(2)}°, ${item.longitude.toFixed(2)}°`; button.append(coordinates);
        button.dataset.cepheusRef = item.id; button.setAttribute('aria-pressed', String(item.id === focusId));
        button.addEventListener('click', () => queueMicrotask(() => { if (!disposed) props.context.select({ id: item.id }); })); keys.append(button);
      }
      index.append(keys); container.append(index);
    }
    if (focus) {
      const note = document.createElement('p'); note.className = 'note';
      note.textContent = `${focus.latitude.toFixed(2)}°, ${focus.longitude.toFixed(2)}°${focus.note ? ' · ' + focus.note : ''}`;
      for (const url of focus.sources) {
        const link = document.createElement('a'); link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer';
        link.textContent = zh() ? ' 定位来源 ↗' : ' Location source ↗'; note.append(link);
      }
      container.append(note);
    }
    if (model.partial || !options.info && model.unlocated) {
      const message = document.createElement('p'); message.className = 'note'; message.dataset.mapCoverage = '';
      message.textContent = (model.unlocated ? (zh() ? `${model.unlocated} 个地点尚未定位。` : `${model.unlocated} places are not located. `) : '') +
        (model.partial ? (zh() ? '当前是部分查询结果。' : 'Partial query results.') : ''); container.append(message);
    }
    if (!options.info && options.caption) { const caption = document.createElement('p'); caption.className = 'caption'; caption.textContent = options.caption; container.append(caption); }
    hooks.afterRender?.({ projection, width, height, center });
  }
  let unsubscribe = props.context.subscribe(() => render());
  const observer = new ResizeObserver(() => {
    if (element.clientWidth === lastWidth) return;
    cancelAnimationFrame(frame); frame = requestAnimationFrame(render);
  });
  observer.observe(element); render();
  return { update(next) {
    if (disposed) return;
    if (props.context !== next.context) { unsubscribe(); unsubscribe = next.context.subscribe(() => render()); }
    props = next; render();
  }, dispose() { if (disposed) return; disposed = true; unsubscribe(); observer.disconnect(); cancelAnimationFrame(frame); root.replaceChildren(); } };
}
