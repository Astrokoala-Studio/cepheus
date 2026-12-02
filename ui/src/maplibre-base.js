import { Map, setWorkerUrl, setWorkerCount } from 'maplibre-gl';
import { themeChange } from '../../web/theme.js';
import css from 'maplibre-gl/dist/maplibre-gl.css';

setWorkerUrl(new URL('./map-worker.js', import.meta.url).href);
setWorkerCount(1);
export { css };
export function createBasemap(container, style, camera, ready, failed, { threeD = false, onMove } = {}) {
  let disposed = false;
  const map = new Map({ container, style, ...camera, interactive: threeD,
    attributionControl: false, renderWorldCopies: true, fadeDuration: 0,
    refreshExpiredTiles: false, canvasContextAttributes: { antialias: false },
  });
  map.getCanvas().tabIndex = threeD ? 0 : -1;
  if (!threeD) map.getCanvas().setAttribute('aria-hidden', 'true');
  const buildingId = 'cepheus-building-3d';
  const buildingColor = () => getComputedStyle(container).getPropertyValue('--cp-line-strong').trim();
  const themeChanged = () => {
    if (map.getLayer(buildingId)) map.setPaintProperty(buildingId, 'fill-extrusion-color', buildingColor());
  };
  if (threeD) window.addEventListener(themeChange, themeChanged);
  map.on('load', () => {
    if (disposed) return;
    if (threeD && !map.getStyle().layers.some((layer)=>layer.type==='fill-extrusion') && map.getSource('openmaptiles')) {
      map.addLayer({id:buildingId,type:'fill-extrusion',source:'openmaptiles','source-layer':'building',minzoom:14,
        paint:{'fill-extrusion-base':['get','render_min_height'],'fill-extrusion-height':['get','render_height'],
          'fill-extrusion-color':buildingColor(),'fill-extrusion-opacity':.85}});
    }
    ready(); onMove?.(map);
  });
  if (onMove) map.on('move',()=>{if(!disposed)onMove(map)});
  map.on('error', (event) => { if (!disposed) failed(event.error); });
  return { dispose() { if (disposed) return; disposed = true; window.removeEventListener(themeChange, themeChanged); map.remove(); } };
}
