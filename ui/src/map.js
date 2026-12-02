import { mount as mountDiagram } from './map-offline.js';
import { mapStyles, mapStyle, mapStyleUrl, mapCamera } from './map-styles.js';

// Preferences belong to this presentation context, shared by its location cards.
// No global setting or model mutation is needed to try another visual style.
const preferences = new WeakMap();
const visibleSignature = (props) => JSON.stringify([props.options,props.scene?.info?.id,
  Object.fromEntries(Object.entries(props.data).map(([key,set])=>[key,set ? [set.columns,set.rows,set.truncated] : null]))]);
const layoutCss = `.map-viewport>.map-base{position:absolute;inset:0}.map-viewport.three-d .scale,.map-viewport.three-d .scale-line{display:none}`;
const css = `.map-viewport{position:relative;width:100%;overflow:hidden;border-radius:6px}.map-base{position:absolute;inset:0}.map-viewport>svg{position:absolute;inset:0;z-index:1;width:100%;height:100%;pointer-events:none}.map-viewport g[role=button]{pointer-events:auto}.map-viewport.online>svg{background:transparent}.online .land,.online .river,.online .grid{display:none}.online .label{stroke:var(--cp-surface);stroke-width:4}.online .scale{paint-order:stroke;stroke:var(--cp-surface);stroke-width:3}.online.dark .label{fill:var(--cp-fg);stroke:var(--cp-surface)}.online.dark .active .label{fill:var(--cp-accent-ink)}.online.dark .scale{fill:var(--cp-fg);stroke:var(--cp-surface)}.online.dark .scale-line{stroke:var(--cp-fg)}.map-style{position:absolute;z-index:3;right:5px;top:5px;border:1px solid var(--cp-line);border-radius:4px;background:color-mix(in srgb,var(--cp-surface) 95%,transparent);color:var(--cp-fg);font:11px system-ui;max-width:85px;height:23px;padding:0 2px;cursor:pointer}.map-style:focus-visible{outline:2px solid var(--cp-accent);outline-offset:1px}.map-state{color:var(--cp-warning-ink)}.map-base canvas{outline:none}.map-viewport .north{display:none}`;

export function mount(element, initial) {
  let props = initial, disposed = false, generation = 0, online = null, timer;
  let signature = visibleSignature(initial);
  let configured = mapStyle(initial.options.mapStyle);
  let selected = preferences.get(props.context) ?? configured;
  function clear() { generation++; clearTimeout(timer); online?.dispose(); online = null; }
  function decorate(frame) {
    if (!frame || disposed) return;
    const root = element.shadowRoot;
    if (!root.querySelector('[data-map-style-css]')) {
      const style = document.createElement('style'); style.dataset.mapStyleCss = ''; style.textContent = css + layoutCss; root.append(style);
    }
    const svg = root.querySelector('svg[data-cepheus-map]'), figure = svg?.closest('figure');
    if (!figure) return;
    const zh = String(props.options.locale ?? 'en').startsWith('zh');
    const viewport = document.createElement('div'); viewport.className = 'map-viewport';
    viewport.style.height = `${frame.height}px`; viewport.dataset.mapStyle = selected;
    const base = document.createElement('div'); base.className = 'map-base'; base.setAttribute('aria-hidden','true');
    svg.before(viewport); viewport.append(base, svg);
    const select = document.createElement('select'); select.className = 'map-style';
    select.setAttribute('aria-label', zh ? '地图样式' : 'Map style');
    for (const style of mapStyles) { const option = document.createElement('option'); option.value = style.id; option.textContent = style[zh ? 'zh' : 'en']; select.append(option); }
    select.value = selected; viewport.append(select);
    const markers = [...svg.querySelectorAll('g[data-cepheus-ref]')].map((node)=>({node,original:node.getAttribute('transform'),latitude:Number(node.dataset.latitude),longitude:Number(node.dataset.longitude)}));
    const caption = figure.querySelector('figcaption'), state = document.createElement('span'); state.className = 'map-state'; state.setAttribute('role','status');
    caption.append(state);
    function credits(connected) {
      caption.querySelectorAll('a').forEach((link) => link.remove());
      const sources = connected ? [['OpenFreeMap','https://openfreemap.org/'],['© OpenMapTiles','https://openmaptiles.org/'],['© OpenStreetMap','https://www.openstreetmap.org/copyright']]
        : [['Natural Earth','https://www.naturalearthdata.com/']];
      if (!connected && props.scene?.info?.location?.attribution) sources.push(['© OpenStreetMap','https://www.openstreetmap.org/copyright']);
      const links = sources.map(([label,url]) => { const link = document.createElement('a'); link.textContent = label; link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'; return link; });
      caption.prepend(...links);
    }
    async function change() {
      clear(); const own = generation;
      viewport.classList.remove('online','dark','three-d'); viewport.dataset.mapStyle = selected;
      for(const marker of markers) { marker.node.setAttribute('transform',marker.original); marker.node.style.display=''; }
      viewport.dataset.mapStatus = selected === 'offline' ? 'offline' : 'loading';
      base.replaceChildren(); credits(false);
      state.textContent = selected === 'offline' ? '' : zh ? '加载在线底图…' : 'Loading basemap…';
      if (selected === 'offline') return;
      let loaded = false;
      const fail = () => {
        if (disposed || own !== generation || loaded) return;
        clear(); viewport.classList.remove('online','dark','three-d'); viewport.dataset.mapStatus = 'fallback';
        base.replaceChildren(); credits(false); state.textContent = zh ? '在线底图不可用 · 显示简图' : 'Basemap unavailable · showing diagram';
      };
      timer = setTimeout(fail,15000);
      try {
        const module = await import('./maplibre-base.js');
        if (disposed || own !== generation) return;
        if (!root.querySelector('[data-maplibre-css]')) { const style = document.createElement('style'); style.dataset.maplibreCss = ''; style.textContent = module.css; root.append(style); }
        const threeD = selected === '3d';
        base.setAttribute('aria-hidden',String(!threeD));
        const camera = threeD ? {center:[frame.center.longitude,frame.center.latitude],zoom:15.3,pitch:55,bearing:-20}
          : mapCamera(frame.projection,frame.width,frame.height);
        const mounted = module.createBasemap(base,mapStyleUrl(selected),camera,() => {
          if (disposed || own !== generation) return;
          loaded = true; clearTimeout(timer); viewport.classList.add('online'); viewport.classList.toggle('dark',selected === 'dark');
          viewport.classList.toggle('three-d',threeD);
          viewport.dataset.mapStatus = 'ready'; credits(true); state.textContent = '';
        },fail,{threeD,onMove:threeD ? (map)=>{
          if(disposed || own !== generation)return;
          for(const marker of markers) {const point=map.project([marker.longitude,marker.latitude]);
            marker.node.setAttribute('transform',`translate(${point.x},${point.y})`);
            marker.node.style.display=point.x<0||point.y<0||point.x>frame.width||point.y>frame.height?'none':'';
          }
        }:undefined});
        if (disposed || own !== generation) mounted.dispose(); else online = mounted;
      } catch { fail(); }
    }
    select.addEventListener('change',() => { selected = select.value; preferences.set(props.context,selected); void change(); });
    void change();
  }
  const diagram = mountDiagram(element, initial, { beforeRender:clear, afterRender:decorate });
  return { update(next) {
    if (disposed) return;
    const nextSignature = visibleSignature(next);
    if (next.context === props.context && nextSignature === signature) { props = next; return; }
    const nextDefault = mapStyle(next.options.mapStyle);
    if (nextDefault !== configured) { selected = nextDefault; configured = nextDefault; preferences.set(next.context,selected); }
    else if (next.context !== props.context) selected = preferences.get(next.context) ?? configured;
    props = next; signature = nextSignature; diagram.update(next);
  }, dispose() { if (disposed) return; disposed = true; clear(); diagram.dispose(); } };
}
