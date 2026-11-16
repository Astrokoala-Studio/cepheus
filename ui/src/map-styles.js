export const mapStyles = [
  { id: 'liberty', en: 'Standard', zh: '标准' },
  { id: 'positron', en: 'Light', zh: '浅色' },
  { id: 'bright', en: 'Color', zh: '彩色' },
  { id: 'dark', en: 'Dark', zh: '深色' },
  { id: '3d', en: '3D', zh: '3D' },
  { id: 'offline', en: 'Diagram', zh: '简图' },
];
export const mapStyle = (value) => mapStyles.some((style) => style.id === value) ? value : 'liberty';
export const mapStyleUrl = (value) => value === 'offline' ? null : `https://tiles.openfreemap.org/styles/${value === '3d' ? 'liberty' : mapStyle(value)}`;
// D3's Mercator scale is pixels/radian; MapLibre's zoom-0 world is 512px.
export function mapCamera(projection, width, height) {
  return { center: projection.invert([width / 2, height / 2]),
    zoom: Math.log2(2 * Math.PI * projection.scale() / 512), bearing: 0, pitch: 0 };
}
