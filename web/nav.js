import { userTheme, themeOptions, selectTheme, themeChange, readPreferences, savePreference, preferenceKey } from './theme.js';
import { presets } from './view-catalog.js';

export const localeChange = 'cepheus-locale-change';

const navSingleton = Symbol.for('cepheus.nav');
const collapseKey = 'cepheus.nav.collapsed';

function decodeProjectToken(token) {
  try {
    const normalized = token.replaceAll('-', '+').replaceAll('_', '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    return new TextDecoder().decode(Uint8Array.from(atob(padded), c => c.charCodeAt(0)));
  } catch {
    return '.';
  }
}

function detectContext() {
  const path = location.pathname;
  const params = new URLSearchParams(location.search);
  const project = params.get('p') ?? params.get('project') ?? '.';
  if (path === '/views') {
    return { project, pageType: 'presentations', currentView: '' };
  }
  if (path === '/' || path === '/browser.html' || path === '/cepheus/browser.html') {
    const pageType = params.get('view') === 'presentations' ? 'presentations' : 'home';
    return { project, pageType, currentView: '' };
  }
  if (path.length > 5 && path.endsWith('/cepv')) {
    const currentView = path.slice(1, -5).split('/').map(decodeURIComponent).join('/');
    return { project, pageType: 'present', currentView };
  }
  if (path === '/present.html' || path === '/cepheus/present.html') {
    return {
      project,
      pageType: 'present',
      currentView: params.get('viewmodel') ?? '',
    };
  }
  const custom = path.match(/^\/p\/([^/]+)\/(.+)$/);
  if (custom) {
    return {
      project: decodeProjectToken(custom[1]),
      pageType: 'custom',
      currentView: '',
    };
  }
  return { project, pageType: 'other', currentView: '' };
}

function readCollapsed() {
  try {
    return localStorage.getItem(collapseKey) !== '0';
  } catch {
    return true;
  }
}

function saveCollapsed(value) {
  try {
    localStorage.setItem(collapseKey, value ? '1' : '0');
  } catch {
    // Ignore storage errors in private contexts.
  }
}

function resolveLocale() {
  const pref = readPreferences().locale;
  if (pref === 'zh' || pref === 'en') return pref;
  return (navigator.language || document.documentElement.lang || 'en').toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function projectSuffix(project) {
  return project && project !== '.' ? `?${new URLSearchParams({ p: project })}` : '';
}

function homeUrl(project) {
  return `/${projectSuffix(project)}`;
}

function libraryUrl(project) {
  return `/views${projectSuffix(project)}`;
}

function viewUrl(project, item) {
  if (typeof item === 'object' && item?.url) return item.url;
  const viewPath = typeof item === 'string' ? item : item?.path ?? '';
  const stem = viewPath.replace(/\.cepv$/i, '').replace(/^\/+/, '');
  return `/${stem}/cepv${projectSuffix(project)}`;
}

function ensureLayoutStyle() {
  if (document.getElementById('cepheus-nav-layout')) return;
  const style = document.createElement('style');
  style.id = 'cepheus-nav-layout';
  style.textContent = `
    html[data-cepheus-nav-mounted] {
      box-sizing: border-box;
    }
    @media (orientation: landscape) and (min-width: 769px) {
      html[data-cepheus-nav-mounted] {
        padding-right: var(--cp-nav-right, 164px);
        padding-bottom: 0;
      }
      html[data-cepheus-nav-mounted][data-cepheus-nav-collapsed="true"] {
        padding-right: 42px;
      }
    }
    @media (orientation: portrait), (max-width: 768px) {
      html[data-cepheus-nav-mounted] {
        padding-left: 0;
        padding-right: 0;
        padding-bottom: calc(52px + env(safe-area-inset-bottom, 0px));
      }
    }
    html:fullscreen[data-cepheus-nav-mounted] {
      padding-right: 0 !important;
      padding-bottom: 0 !important;
    }
    html:fullscreen [data-cepheus-nav-host] {
      display: none !important;
    }
  `;
  (document.head || document.documentElement).append(style);
}

const SHADOW_CSS = `
  :host {
    position: fixed;
    z-index: 2147482000;
    font: 12px/1.4 Inter, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
    color: var(--cp-fg);
    --rail-w: 164px;
    --rail-collapsed: 42px;
  }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  a { color: inherit; text-decoration: none; }
  button, input, select { font: inherit; color: inherit; }
  button { cursor: pointer; border: 0; background: none; padding: 0; }
  :focus-visible { outline: 2px solid var(--cp-accent-ink); outline-offset: 2px; }

  /* ---------- Landscape: Right Sidebar ---------- */
  .rail {
    position: fixed;
    inset: 0 0 0 auto;
    width: var(--rail-w);
    display: flex;
    flex-direction: column;
    background: var(--cp-surface);
    border-left: 1px solid var(--cp-line);
    color: var(--cp-fg);
    transition: width 140ms ease, box-shadow 140ms ease;
    user-select: none;
  }
  :host([data-peeking="true"]) .rail {
    box-shadow: -6px 0 24px var(--cp-shadow);
  }
  :host([data-collapsed="true"]) .rail {
    width: var(--rail-collapsed);
  }
  .rail-head {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 7px 6px 7px 8px;
    border-bottom: 1px solid var(--cp-line);
    min-height: 40px;
  }
  :host([data-collapsed="true"]) .rail-head {
    flex-direction: column;
    padding: 6px 4px;
    gap: 4px;
  }
  .home-link {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 6px;
    border-radius: 6px;
    font-weight: 600;
    font-size: 12.5px;
    letter-spacing: -0.02em;
    color: var(--cp-fg);
  }
  .home-link:hover { background: var(--cp-hover); }
  .home-link[aria-current="page"] {
    background: var(--cp-selected);
    color: var(--cp-accent-ink);
  }
  .home-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  :host([data-collapsed="true"]) .home-label,
  :host([data-collapsed="true"]) .hide-collapsed {
    display: none;
  }
  .icon-btn {
    flex: none;
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: 5px;
    color: var(--cp-muted);
  }
  .icon-btn:hover { background: var(--cp-hover); color: var(--cp-fg); }
  svg.ico {
    width: 15px;
    height: 15px;
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.7;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .rail-shortcuts {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px 6px 5px;
    border-bottom: 1px solid var(--cp-line-soft);
  }
  :host([data-collapsed="true"]) .rail-shortcuts {
    padding: 6px 4px;
    align-items: center;
  }
  .nav-item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 6px;
    border-radius: 6px;
    color: var(--cp-muted);
    font-size: 11.5px;
    min-width: 0;
  }
  .nav-item:hover { background: var(--cp-hover); color: var(--cp-fg); }
  .nav-item[aria-current="page"] {
    background: var(--cp-selected);
    color: var(--cp-accent-ink);
    font-weight: 500;
  }
  :host([data-collapsed="true"]) .rail .nav-item {
    width: 30px;
    height: 30px;
    justify-content: center;
    padding: 0;
  }
  .nav-item-text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rail-views {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: 6px 6px 5px;
  }
  :host([data-collapsed="true"]) .rail-views {
    align-items: center;
    padding: 6px 4px;
  }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 2px 6px 5px;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--cp-muted);
  }
  .badge {
    font-size: 10px;
    font-weight: 500;
    padding: 1px 5px;
    border-radius: 999px;
    background: var(--cp-hover);
    color: var(--cp-muted);
    font-variant-numeric: tabular-nums;
  }
  .filter-input {
    width: 100%;
    margin: 0 0 6px;
    padding: 5px 8px;
    border: 1px solid var(--cp-line);
    border-radius: 5px;
    background: var(--cp-bg);
    color: var(--cp-fg);
    font-size: 11.5px;
  }
  .filter-input::placeholder { color: var(--cp-muted); }
  .view-list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 2px;
    scrollbar-width: thin;
  }
  .view-link {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 6px;
    border-radius: 5px;
    color: var(--cp-fg);
    font-size: 11.5px;
    min-width: 0;
  }
  .view-link:hover { background: var(--cp-hover); }
  .view-link[aria-current="page"] {
    background: var(--cp-selected);
    color: var(--cp-accent-ink);
    font-weight: 550;
  }
  .view-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    flex: none;
    background: var(--cp-line-strong);
  }
  .view-link[aria-current="page"] .view-dot {
    background: var(--cp-accent);
  }
  .view-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .view-count {
    flex: none;
    font-size: 10px;
    color: var(--cp-muted);
    font-variant-numeric: tabular-nums;
  }
  .empty-note {
    padding: 8px;
    font-size: 11.5px;
    color: var(--cp-muted);
  }

  .rail-foot {
    border-top: 1px solid var(--cp-line);
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    background: var(--cp-bg);
  }
  :host([data-collapsed="true"]) .rail-foot {
    align-items: center;
    padding: 6px 4px;
  }
  .lan-box {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .lan-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 2px 4px;
    font-size: 11.5px;
    color: var(--cp-fg);
  }
  .lan-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .lan-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--cp-line-strong);
    flex: none;
  }
  .lan-dot[data-on="true"] {
    background: var(--cp-success);
    box-shadow: 0 0 0 2px var(--cp-success-soft);
  }
  .switch {
    position: relative;
    width: 32px;
    height: 18px;
    border-radius: 999px;
    background: var(--cp-line-strong);
    transition: background 140ms ease;
    flex: none;
  }
  .switch[aria-checked="true"] {
    background: var(--cp-accent);
  }
  .switch:disabled { opacity: 0.5; cursor: wait; }
  .switch::after {
    content: "";
    position: absolute;
    top: 2px;
    left: 2px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--cp-surface);
    transition: transform 140ms ease;
  }
  .switch[aria-checked="true"]::after {
    transform: translateX(14px);
  }
  .lan-url-row {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px;
    border: 1px solid var(--cp-line);
    border-radius: 5px;
    background: var(--cp-surface);
    font-size: 10.5px;
  }
  .lan-url {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--cp-accent-ink);
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  }
  .copy-btn {
    flex: none;
    padding: 2px 5px;
    border-radius: 4px;
    font-size: 10px;
    color: var(--cp-muted);
    background: var(--cp-hover);
  }
  .copy-btn:hover { color: var(--cp-fg); }
  .lan-error {
    font-size: 10.5px;
    color: var(--cp-danger-ink);
    padding: 0 4px;
  }
  .prefs-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .theme-select {
    flex: 1;
    min-width: 0;
    padding: 5px 6px;
    border: 1px solid var(--cp-line);
    border-radius: 5px;
    background: var(--cp-surface);
    color: var(--cp-fg);
    font-size: 11.5px;
    cursor: pointer;
  }
  .locale-select {
    flex: none;
    padding: 5px 6px;
    border: 1px solid var(--cp-line);
    border-radius: 5px;
    background: var(--cp-surface);
    color: var(--cp-fg);
    font-size: 11.5px;
    cursor: pointer;
  }

  /* ---------- Portrait: Bottom Bar + Views Popup ---------- */
  .bottom-bar {
    display: none;
    position: fixed;
    inset: auto 0 0 0;
    min-height: 52px;
    padding: 6px 8px calc(6px + env(safe-area-inset-bottom, 0px));
    background: var(--cp-surface);
    border-top: 1px solid var(--cp-line);
    align-items: center;
    gap: 6px;
    box-shadow: 0 -4px 18px var(--cp-shadow);
  }
  .bottom-btn {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 34px;
    padding: 0 9px;
    border-radius: 7px;
    font-size: 12px;
    line-height: 1;
    color: var(--cp-fg);
    background: var(--cp-bg);
    border: 1px solid var(--cp-line);
    white-space: nowrap;
  }
  .bottom-btn[aria-current="page"],
  .bottom-btn[aria-expanded="true"],
  .bottom-btn[aria-checked="true"] {
    background: var(--cp-selected);
    border-color: var(--cp-accent);
    color: var(--cp-accent-ink);
    font-weight: 550;
  }
  .bottom-btn:disabled { opacity: 0.5; cursor: wait; }
  .bottom-search {
    flex: 1;
    min-width: 64px;
    height: 34px;
    padding: 0 9px;
    border-radius: 7px;
    border: 1px solid var(--cp-line);
    background: var(--cp-bg);
    color: var(--cp-fg);
    font-size: 12px;
  }
  .bottom-search::placeholder { color: var(--cp-muted); }
  .bottom-controls {
    display: flex;
    align-items: center;
    gap: 5px;
    flex: none;
  }
  .bottom-select {
    height: 34px;
    max-width: 96px;
    min-width: 0;
    padding: 6px 6px;
    border-radius: 7px;
    border: 1px solid var(--cp-line);
    background: var(--cp-bg);
    color: var(--cp-fg);
    font-size: 11.5px;
    line-height: 20px;
    vertical-align: middle;
    cursor: pointer;
  }
  @media (max-width: 440px) {
    .bottom-btn .btn-label { display: none; }
    .bottom-btn { padding: 0 8px; }
    .bottom-select { max-width: 78px; }
  }
  .sheet-backdrop {
    display: none;
    position: fixed;
    inset: 0 0 calc(52px + env(safe-area-inset-bottom, 0px)) 0;
    background: rgba(0, 0, 0, 0.28);
    z-index: 1;
  }
  .sheet-backdrop[data-open="true"] { display: block; }
  .sheet {
    display: none;
    position: fixed;
    left: 0;
    right: 0;
    bottom: calc(52px + env(safe-area-inset-bottom, 0px));
    z-index: 2;
    max-height: 60vh;
    background: var(--cp-surface);
    border-top: 1px solid var(--cp-line-strong);
    border-radius: 12px 12px 0 0;
    box-shadow: 0 -8px 28px var(--cp-shadow);
    flex-direction: column;
  }
  .sheet[data-open="true"] { display: flex; }
  .sheet-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 8px 10px 10px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  @media (orientation: portrait), (max-width: 768px) {
    .rail { display: none; }
    .bottom-bar { display: flex; }
  }
  @media (prefers-reduced-motion: reduce) {
    .rail, .switch, .switch::after { transition: none; }
  }
`;

const ICONS = {
  home: '<svg class="ico" viewBox="0 0 20 20"><path d="M3 9.5 10 3.5l7 6M5.5 8.5V16.5h9V8.5"/></svg>',
  collapse: '<svg class="ico" viewBox="0 0 20 20"><path d="M7.5 5.5 12 10l-4.5 4.5"/></svg>',
  expand: '<svg class="ico" viewBox="0 0 20 20"><path d="M12.5 5.5 8 10l4.5 4.5"/></svg>',
  library: '<svg class="ico" viewBox="0 0 20 20"><rect x="3" y="4" width="6" height="5" rx="1"/><rect x="11" y="4" width="6" height="5" rx="1"/><rect x="3" y="11" width="6" height="5" rx="1"/><rect x="11" y="11" width="6" height="5" rx="1"/></svg>',
  views: '<svg class="ico" viewBox="0 0 20 20"><path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h9"/></svg>',
  close: '<svg class="ico" viewBox="0 0 20 20"><path d="M5 5l10 10M15 5 5 15"/></svg>',
};

export function mountNav() {
  if (window.self !== window.top) return null;
  if (document.documentElement.dataset.cepheusNav === 'off') return null;
  if (globalThis[navSingleton]) return globalThis[navSingleton];

  userTheme();
  ensureLayoutStyle();

  const ctx = detectContext();
  const state = {
    project: ctx.project,
    projectName: ctx.project === '.' ? 'Cepheus' : ctx.project,
    pageType: ctx.pageType,
    currentView: ctx.currentView,
    locale: resolveLocale(),
    collapsed: readCollapsed(ctx.pageType),
    peeking: false,
    sheetOpen: false,
    filter: '',
    views: [],
    loading: true,
    lan: { enabled: false, lanUrl: null, localUrl: location.origin + '/', busy: false, error: '' },
    copied: false,
  };

  const t = (en, zh) => (state.locale === 'zh' ? zh : en);

  const host = document.createElement('div');
  host.dataset.cepheusNavHost = '';
  const shadow = host.attachShadow({ mode: 'open' });
  const styleEl = document.createElement('style');
  styleEl.textContent = SHADOW_CSS;
  const root = document.createElement('div');
  shadow.append(styleEl, root);

  let peekTimer = null;
  let peekSuppressed = false;
  const pointer = { x: 0, y: 0, active: false };

  function peekHeldByForm() {
    return Boolean(shadow.activeElement?.matches('select,input'));
  }

  function pointerInsideRail() {
    const rect = shadow.querySelector('.rail')?.getBoundingClientRect();
    return Boolean(rect) && pointer.x >= rect.left && pointer.x <= rect.right
      && pointer.y >= rect.top && pointer.y <= rect.bottom;
  }

  function closePeekSoon(delay = 160) {
    if (!state.peeking) return;
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => {
      if (!state.peeking || peekHeldByForm()) return;
      if (pointer.active && pointerInsideRail()) return;
      state.peeking = false;
      render();
    }, delay);
  }

  function visualCollapsed() {
    return state.collapsed && !state.peeking;
  }

  function syncCollapsedAttrs() {
    host.dataset.collapsed = String(visualCollapsed());
    host.dataset.peeking = String(state.collapsed && state.peeking);
    document.documentElement.dataset.cepheusNavCollapsed = String(state.collapsed);
  }

  function filteredViews() {
    const q = state.filter.trim().toLowerCase();
    if (!q) return state.views;
    return state.views.filter(item => {
      const preset = presets[item.presentation];
      return [item.title, item.path, item.presentation, preset?.en, preset?.zh]
        .some(val => String(val ?? '').toLowerCase().includes(q));
    });
  }

  function renderViewItems(items) {
    if (state.loading && !items.length) {
      return `<div class="empty-note">${t('Loading views…', '读取视图…')}</div>`;
    }
    if (!items.length) {
      return `<div class="empty-note">${state.filter ? t('No matching views', '没有匹配的视图') : t('No .cepv views yet', '暂无 .cepv 视图')}</div>`;
    }
    const counts = new Map();
    for (const item of items) counts.set(item.title, (counts.get(item.title) ?? 0) + 1);
    return items.map(item => {
      const active = state.pageType === 'present' && item.path === state.currentView;
      const preset = presets[item.presentation];
      const label = counts.get(item.title) > 1 ? `${item.title} · ${item.path}` : item.title;
      const tip = [item.title, preset?.[state.locale], item.path].filter(Boolean).join(' · ');
      const countBadge = item.visitCount > 0 ? `<span class="view-count" title="${t('Visits', '访问次数')}">${item.visitCount}</span>` : '';
      return `<a class="view-link" href="${esc(viewUrl(state.project, item))}" ${active ? 'aria-current="page"' : ''} title="${esc(tip)}"><span class="view-dot" aria-hidden="true"></span><span class="view-title">${esc(label)}</span>${countBadge}</a>`;
    }).join('');
  }

  function renderLanBlock() {
    const lan = state.lan;
    const lanLabel = t('LAN sharing', '局域网访问');
    const urlText = lan.lanUrl ? lan.lanUrl.replace(/^https?:\/\//, '').replace(/\/$/, '') : '';
    const urlRow = lan.enabled && lan.lanUrl
      ? `<div class="lan-url-row"><a class="lan-url" href="${esc(lan.lanUrl)}" target="_blank" rel="noopener" title="${esc(lan.lanUrl)}">${esc(urlText)}</a><button type="button" class="copy-btn" data-action="copy-lan">${state.copied ? t('Copied', '已复制') : t('Copy', '复制')}</button></div>`
      : '';
    const errRow = lan.error ? `<div class="lan-error" role="alert">${esc(lan.error)}</div>` : '';
    return `
      <div class="lan-box">
        <div class="lan-row">
          <span class="lan-label"><span class="lan-dot" data-on="${lan.enabled}" aria-hidden="true"></span><span>${lanLabel}</span></span>
          <button type="button" class="switch" role="switch" aria-checked="${lan.enabled}" aria-label="${lanLabel}" data-action="toggle-lan" ${lan.busy ? 'disabled' : ''}></button>
        </div>
        ${urlRow}
        ${errRow}
      </div>
    `;
  }

  function render() {
    syncCollapsedAttrs();
    const activeEl = shadow.activeElement;
    const filterFocused = activeEl?.matches('.filter-input, .bottom-search');
    const filterTarget = activeEl?.matches('.bottom-search') ? '.bottom-search' : '.rail .filter-input';
    const filterSel = filterFocused ? [activeEl.selectionStart, activeEl.selectionEnd] : null;

    const views = filteredViews();
    const homeHref = homeUrl(state.project);
    const libHref = libraryUrl(state.project);
    const prefsHtml = `<div class="prefs-row"><select class="theme-select" data-action="theme" aria-label="${t('Appearance', '外观')}">${themeOptions(state.locale)}</select><select class="locale-select" data-action="locale" aria-label="${t('Language', '语言')}"><option value="zh" ${state.locale === 'zh' ? 'selected' : ''}>中文</option><option value="en" ${state.locale === 'en' ? 'selected' : ''}>EN</option></select></div>`;

    const isCollapsed = visualCollapsed();
    root.innerHTML = `
      <aside class="rail" aria-label="${t('Cepheus navigation', 'Cepheus 导航')}">
        <div class="rail-head">
          <a class="home-link" href="${esc(homeHref)}" ${state.pageType === 'home' ? 'aria-current="page"' : ''} title="${esc(state.projectName)} · ${t('Project home', '项目首页')}">
            ${ICONS.home}
            <span class="home-label">${esc(state.projectName)}</span>
          </a>
          <button type="button" class="icon-btn" data-action="collapse" aria-label="${state.collapsed ? t('Pin sidebar open', '固定展开侧边栏') : t('Auto-hide sidebar', '自动收起侧边栏')}" title="${state.collapsed ? t('Pin sidebar open', '固定展开侧边栏') : t('Auto-hide sidebar', '自动收起侧边栏')}">
            ${state.collapsed ? ICONS.expand : ICONS.collapse}
          </button>
        </div>
        <div class="rail-shortcuts">
          <a class="nav-item" href="${esc(libHref)}" ${state.pageType === 'presentations' ? 'aria-current="page"' : ''} title="${t('View library', '视图库')}">
            ${ICONS.library}
            <span class="nav-item-text hide-collapsed">${t('View library', '视图库')}</span>
          </a>
        </div>
        <div class="rail-views">
          ${isCollapsed
            ? `<button type="button" class="icon-btn" data-action="expand-views" title="${t('Show views', '展开视图列表')}" aria-label="${t('Show views', '展开视图列表')}">${ICONS.views}</button>`
            : `<div class="section-head"><span>${t('Views', '视图')}</span><span class="badge">${state.views.length}</span></div>
               ${state.views.length > 8 ? `<input type="search" class="filter-input" data-action="filter" value="${esc(state.filter)}" placeholder="${t('Filter views…', '筛选视图…')}" aria-label="${t('Filter views', '筛选视图')}">` : ''}
               <div class="view-list">${renderViewItems(views)}</div>`
          }
        </div>
        <div class="rail-foot">
          ${isCollapsed
            ? `<button type="button" class="icon-btn" data-action="toggle-lan" title="${t('LAN sharing', '局域网访问')}: ${state.lan.enabled ? t('On', '已开启') : t('Off', '已关闭')}" aria-label="${t('Toggle LAN sharing', '切换局域网访问')}" ${state.lan.busy ? 'disabled' : ''}><span class="lan-dot" data-on="${state.lan.enabled}"></span></button>`
            : `${renderLanBlock()}${prefsHtml}`
          }
        </div>
      </aside>

      <div class="sheet-backdrop" data-open="${state.sheetOpen}" data-action="close-sheet"></div>
      <section class="sheet" data-open="${state.sheetOpen}" role="dialog" aria-label="${t('Views', '视图')}">
        <div class="sheet-body">
          ${renderViewItems(views)}
        </div>
      </section>

      <nav class="bottom-bar" aria-label="${t('Cepheus navigation', 'Cepheus 导航')}">
        <a class="bottom-btn" href="${esc(homeHref)}" ${state.pageType === 'home' ? 'aria-current="page"' : ''} title="${t('Project home', '项目首页')}" aria-label="${t('Project home', '项目首页')}">
          ${ICONS.home}
          <span class="btn-label">${t('Home', '首页')}</span>
        </a>
        <a class="bottom-btn" href="${esc(libHref)}" ${state.pageType === 'presentations' ? 'aria-current="page"' : ''} title="${t('View library', '视图库')}" aria-label="${t('View library', '视图库')}">
          ${ICONS.library}
          <span class="btn-label">${t('Views', '视图')}</span>
        </a>
        <input type="search" class="bottom-search" data-action="bottom-filter" value="${esc(state.filter)}" placeholder="${t('Search views…', '搜索视图…')}" aria-label="${t('Search views', '搜索视图')}">
        <div class="bottom-controls">
          <button type="button" class="bottom-btn" role="switch" aria-checked="${state.lan.enabled}" data-action="toggle-lan" title="${t('LAN sharing', '局域网访问')}" aria-label="${t('LAN sharing', '局域网访问')}" ${state.lan.busy ? 'disabled' : ''}>
            <span class="lan-dot" data-on="${state.lan.enabled}" aria-hidden="true"></span>
            <span>LAN</span>
          </button>
          <select class="bottom-select" data-action="theme" aria-label="${t('Appearance', '外观')}">${themeOptions(state.locale)}</select>
          <button type="button" class="bottom-btn" data-action="toggle-locale" title="${t('Switch language', '切换语言')}" aria-label="${t('Switch language', '切换语言')}">${state.locale === 'zh' ? '中文' : 'EN'}</button>
        </div>
      </nav>
    `;

    if (filterFocused) {
      const input = root.querySelector(filterTarget);
      if (input) {
        input.focus({ preventScroll: true });
        if (filterSel) input.setSelectionRange(filterSel[0], filterSel[1]);
      }
    }
  }

  async function toggleLan() {
    if (state.lan.busy) return;
    const next = !state.lan.enabled;
    state.lan.busy = true;
    state.lan.error = '';
    render();
    try {
      const res = await fetch('/api/lan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: next }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) {
        throw new Error(body.error?.message ?? body.error ?? 'Failed to switch LAN serving');
      }
      state.lan.enabled = Boolean(body.enabled);
      state.lan.lanUrl = body.lanUrl ?? null;
      state.lan.localUrl = body.localUrl ?? state.lan.localUrl;
    } catch (err) {
      state.lan.error = err.message || String(err);
    } finally {
      state.lan.busy = false;
      render();
    }
  }

  async function copyLanUrl() {
    if (!state.lan.lanUrl) return;
    try {
      await navigator.clipboard.writeText(state.lan.lanUrl);
      state.copied = true;
      render();
      setTimeout(() => {
        state.copied = false;
        render();
      }, 1600);
    } catch {
      // Clipboard API may be unavailable on plain HTTP LAN origins; select fallback not needed.
    }
  }

  root.addEventListener('click', event => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    if (action === 'collapse' || action === 'expand-views') {
      clearTimeout(peekTimer);
      state.peeking = false;
      state.collapsed = action === 'expand-views' ? false : !state.collapsed;
      peekSuppressed = action === 'collapse' && state.collapsed;
      saveCollapsed(state.collapsed);
      render();
    } else if (action === 'open-sheet') {
      state.sheetOpen = !state.sheetOpen;
      render();
    } else if (action === 'close-sheet') {
      state.sheetOpen = false;
      render();
    } else if (action === 'toggle-lan') {
      void toggleLan();
    } else if (action === 'toggle-locale') {
      const next = state.locale === 'zh' ? 'en' : 'zh';
      savePreference('locale', next);
      state.locale = next;
      render();
      window.dispatchEvent(new CustomEvent(localeChange, { detail: next }));
    } else if (action === 'copy-lan') {
      void copyLanUrl();
    }
  });

  host.addEventListener('pointerdown', () => {
    clearTimeout(peekTimer);
  });

  host.addEventListener('pointerenter', event => {
    if (event.pointerType === 'touch') return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.active = true;
    clearTimeout(peekTimer);
    if (peekSuppressed) return;
    if (state.collapsed && !state.peeking) {
      peekTimer = setTimeout(() => {
        if (state.collapsed && !state.peeking) {
          state.peeking = true;
          render();
        }
      }, 180);
    }
  });

  // Close by geometry instead of relying on mouseout: leaving the window can skip pointerleave.
  document.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch') return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.active = true;
    const inside = pointerInsideRail();
    if (!inside) peekSuppressed = false;
    if (state.peeking && !inside) closePeekSoon(120);
  }, true);

  document.addEventListener('pointerleave', event => {
    if (event.pointerType === 'touch') return;
    pointer.active = false;
    peekSuppressed = false;
    closePeekSoon(120);
  }, true);

  document.addEventListener('pointerdown', event => {
    if (!state.peeking) return;
    if (event.composedPath?.().includes(host)) return;
    clearTimeout(peekTimer);
    state.peeking = false;
    render();
  }, true);

  window.addEventListener('blur', () => {
    pointer.active = false;
    peekSuppressed = true;
    if (!state.peeking || peekHeldByForm()) return;
    clearTimeout(peekTimer);
    state.peeking = false;
    render();
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden || !state.peeking) return;
    peekSuppressed = true;
    clearTimeout(peekTimer);
    state.peeking = false;
    render();
  });

  document.addEventListener('mouseout', event => {
    if (event.relatedTarget) return;
    pointer.active = false;
    closePeekSoon(80);
  }, true);

  shadow.addEventListener('focusout', () => {
    if (!state.peeking) return;
    closePeekSoon();
  });

  root.addEventListener('focusin', event => {
    if (event.target.dataset?.action === 'bottom-filter' && !state.sheetOpen) {
      state.sheetOpen = true;
      render();
    }
  });

  root.addEventListener('input', event => {
    const target = event.target;
    if (target.dataset?.action === 'filter' || target.dataset?.action === 'bottom-filter') {
      state.filter = target.value;
      if (target.dataset?.action === 'bottom-filter') state.sheetOpen = true;
      render();
    }
  });

  root.addEventListener('change', event => {
    const target = event.target;
    if (target.dataset?.action === 'theme') {
      selectTheme(target.value);
    } else if (target.dataset?.action === 'locale') {
      const next = target.value === 'zh' ? 'zh' : 'en';
      savePreference('locale', next);
      if (next !== state.locale) {
        state.locale = next;
        render();
      }
      window.dispatchEvent(new CustomEvent(localeChange, { detail: next }));
    }
  });

  window.addEventListener(themeChange, () => {
    const { choice } = userTheme();
    root.querySelectorAll('select[data-action="theme"]').forEach(sel => { sel.value = choice; });
  });

  window.addEventListener('storage', event => {
    if (event.key === preferenceKey || event.key === null) {
      const nextLocale = resolveLocale();
      if (nextLocale !== state.locale) {
        state.locale = nextLocale;
        render();
      }
    }
    if (event.key === collapseKey) {
      const next = readCollapsed();
      if (next !== state.collapsed) {
        state.collapsed = next;
        render();
      }
    }
  });

  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && state.sheetOpen) {
      state.sheetOpen = false;
      render();
    }
  });

  async function refreshData() {
    try {
      // Record visit first on .cepv pages so the sorted list reflects this visit immediately.
      if (state.pageType === 'present' && state.currentView) {
        const visitRes = await fetch(`/api/visit?${new URLSearchParams({ project: state.project })}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ view: state.currentView }),
        }).catch(() => null);
        if (visitRes?.ok) {
          const visitBody = await visitRes.json().catch(() => null);
          if (visitBody?.ok && visitBody.view) state.currentView = visitBody.view;
        }
      }
      const [presRes, lanRes] = await Promise.all([
        fetch(`/api/presentations?${new URLSearchParams({ project: state.project })}`, { cache: 'no-store' }),
        fetch('/api/lan', { cache: 'no-store' }),
      ]);
      if (presRes.ok) {
        const presBody = await presRes.json();
        if (presBody.ok) {
          if (presBody.project) state.projectName = presBody.project;
          if (presBody.projectPath) state.project = presBody.projectPath;
          state.views = (presBody.presentations ?? []).filter(item => item.valid !== false && !item.path.endsWith('.html'));
        }
      }
      if (lanRes.ok) {
        const lanBody = await lanRes.json();
        if (lanBody.ok) {
          state.lan.enabled = Boolean(lanBody.enabled);
          state.lan.lanUrl = lanBody.lanUrl ?? null;
          state.lan.localUrl = lanBody.localUrl ?? state.lan.localUrl;
        }
      }
    } catch {
      // Keep navigation usable even if an API call fails.
    } finally {
      state.loading = false;
      render();
    }
  }

  function attach() {
    document.documentElement.dataset.cepheusNavMounted = 'true';
    document.body.prepend(host);
    render();
    void refreshData();
  }

  if (document.body) {
    attach();
  } else {
    document.addEventListener('DOMContentLoaded', attach, { once: true });
  }

  const api = {
    refresh: refreshData,
    setLocale(locale) {
      const next = String(locale || '').toLowerCase().startsWith('zh') ? 'zh' : 'en';
      if (next !== state.locale) {
        state.locale = next;
        render();
      }
    },
    setPageType(pageType) {
      if (pageType !== state.pageType) {
        state.pageType = pageType;
        render();
      }
    },
  };
  globalThis[navSingleton] = api;
  return api;
}

mountNav();
