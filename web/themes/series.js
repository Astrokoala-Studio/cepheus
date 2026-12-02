// Each palette supplies eight categorical colors in the same order.
export function seriesRole(index) {
  return 'series-' + (index % 8 + 1);
}

export function seriesScale(labels) {
  const domain = [...new Set(labels)].sort();
  return new Map(domain.map((label, index) => [label, seriesRole(index)]));
}

export function seriesPaint(role) {
  return 'var(--cp-' + role + ')';
}

// Older boards may supply a status color in their catalog. Preserve its hue
// family while letting the reader's palette determine the actual paint.
export function statusColorRole(hex, fallback) {
  if (!/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex ?? '')) return fallback;
  const digits = hex.length <= 5 ? [...hex.slice(1, 4)].map(c => c + c).join('') : hex.slice(1, 7);
  const [r, g, b] = [0, 2, 4].map(i => parseInt(digits.slice(i, i + 2), 16));
  const max = Math.max(r, g, b), span = max - Math.min(r, g, b);
  if (span < 24) return 'muted';
  const sector = max === r ? (g - b) / span : max === g ? 2 + (b - r) / span : 4 + (r - g) / span;
  const hue = (sector * 60 + 360) % 360;
  if (hue < 18 || hue >= 340) return 'danger';
  if (hue < 70) return 'warning';
  if (hue < 158) return 'success';
  if (hue < 195) return 'series-3';
  if (hue < 260) return 'series-1';
  return hue < 308 ? 'series-2' : 'series-5';
}
