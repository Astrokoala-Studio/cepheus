import { palettes } from './themes/palettes.js';

export const preferenceKey = 'cepheus.preferences';
export const themeChange = 'cepheus-theme-change';

// The light and dark keys also restore preferences saved by older versions.
const themes = {
  light: { id: 'catppuccin-latte', label: 'Catppuccin Latte' },
  dark: { id: 'catppuccin-mocha', label: 'Catppuccin Mocha' },
  'tokyo-night': { id: 'tokyo-night', label: 'Tokyo Night' },
  'synthwave-84': { id: 'synthwave-84', label: 'SynthWave ’84' },
};
let media, current;

export function readPreferences() {
  try {
    const prefs = JSON.parse(localStorage.getItem(preferenceKey));
    if (prefs && typeof prefs === 'object' && !Array.isArray(prefs)) return prefs;
  } catch { /* Storage can be unavailable in private or embedded contexts. */ }
  return {};
}

export function savePreference(key, value) {
  try {
    const prefs = { ...readPreferences(), [key]: value };
    localStorage.setItem(preferenceKey, JSON.stringify(prefs));
  } catch { /* This document can still use its in-memory choice. */ }
}

function channels(hex) {
  return [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));
}

function mix(a, b, amount) {
  const end = channels(b);
  const result = channels(a).map((n, i) => Math.round(n + (end[i] - n) * amount));
  return '#' + result.map(n => n.toString(16).padStart(2, '0')).join('');
}

function luminance(hex) {
  const [r, g, b] = channels(hex).map(n => n / 255)
    .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  return r * .2126 + g * .7152 + b * .0722;
}

function contrast(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}

function readable(ink, surfaces, target) {
  for (let step = 0; step < 10; step++) {
    const color = mix(ink, target, step / 10);
    if (surfaces.every(bg => contrast(color, bg) >= 4.5)) return color;
  }
  return target;
}

// Resolve sRGB values once so SVG, CSS and Canvas use identical paint.
function resolveColors(palette, scheme) {
  const { bg, surface, panel, fg, muted, line, accent } = palette;
  const colors = {
    bg, surface, panel, fg, muted, line, accent,
    'line-strong': mix(line, muted, .55),
    'line-soft': mix(surface, line, .55),
    'on-accent': readable(palette.onAccent, [accent], scheme === 'light' ? '#ffffff' : '#000000'),
    hover: mix(surface, accent, .08),
    selected: mix(surface, accent, .18),
    emphasis: mix(panel, accent, .11),
    shadow: scheme === 'light' ? fg + '26' : '#00000050',
  };
  for (const role of ['accent', 'success', 'warning', 'danger']) {
    const ink = palette[role], soft = mix(surface, ink, .16);
    colors[role] = ink;
    colors[role + '-soft'] = soft;
    colors[role + '-ink'] = readable(ink, [bg, panel, surface, colors.selected, soft], fg);
  }
  palette.series.forEach((value, i) => {
    const role = 'series-' + (i + 1);
    colors[role] = value;
    colors[role + '-ink'] = readable(value, [bg, surface], fg);
  });
  return colors;
}

function apply(value) {
  const choice = typeof value === 'string' && Object.hasOwn(themes, value) ? value : 'system';
  const effective = choice === 'system' ? (media.matches ? 'dark' : 'light') : choice;
  const id = themes[effective].id;
  if (current?.choice === choice && current.id === id) return current;

  const root = document.documentElement;
  const scheme = effective === 'light' ? 'light' : 'dark';
  const colors = resolveColors(palettes[id], scheme);
  for (const [role, color] of Object.entries(colors)) root.style.setProperty('--cp-' + role, color);
  root.style.colorScheme = scheme;
  root.style.accentColor = colors.accent;
  root.dataset.cepheusPalette = id;
  current = { choice, id, scheme, colors };
  window.dispatchEvent(new CustomEvent(themeChange, { detail: current }));
  return current;
}

export function userTheme() {
  if (current) return current;
  media = matchMedia('(prefers-color-scheme: dark)');
  media.addEventListener('change', () => { if (current.choice === 'system') apply('system'); });
  window.addEventListener('storage', event => {
    if (event.key === preferenceKey || event.key === null) apply(readPreferences().theme);
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) apply(readPreferences().theme);
  });
  return apply(readPreferences().theme);
}

export function selectTheme(value) {
  userTheme();
  if (value !== 'system' && !Object.hasOwn(themes, value)) return;
  savePreference('theme', value);
  apply(value);
}

export function themeOptions(locale) {
  const { choice } = userTheme();
  const items = [['system', locale?.startsWith('zh') ? '跟随系统' : 'System']];
  for (const [key, theme] of Object.entries(themes)) items.push([key, theme.label]);
  return items.map(([key, label]) =>
    '<option value="' + key + '"' + (key === choice ? ' selected' : '') + '>' + label + '</option>'
  ).join('');
}

export function setupThemePicker(select, locale) {
  select.innerHTML = themeOptions(locale);
  select.setAttribute('aria-label', locale?.startsWith('zh') ? '外观' : 'Appearance');
  const change = () => selectTheme(select.value);
  const sync = ({ detail }) => { select.value = detail.choice; };
  select.addEventListener('change', change);
  window.addEventListener(themeChange, sync);
  return () => {
    select.removeEventListener('change', change);
    window.removeEventListener(themeChange, sync);
  };
}
