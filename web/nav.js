import { userTheme, themeOptions, selectTheme, themeChange, readPreferences, preferenceKey } from './theme.js';
import { presets } from './view-catalog.js';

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
  if (path === '/graph' || path === '/graph.html' || path === '/cepheus/graph.html') {
    return {
      project,
      pageType: 'graph',
      currentView: '',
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
    return localStorage.getItem(collapseKey) === '1';
  } catch {
    return false;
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
  return (document.documentElement.lang || navigator.language || 'en').toLowerCase().startsWith('zh') ? 'zh' : 'en';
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

function graphUrl(project) {
  return `/graph${projectSuffix(project)}`;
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
        padding-left: var(--cp-nav-left, 216px);
        padding-bottom: 0;
      }
      html[data-cepheus-nav-mounted][data-cepheus-nav-collapsed="true"] {
        padding-left: 48px;
      }
    }
    @media (orientation: portrait), (max-width: 768px) {
      html[data-cepheus-nav-mounted] {
        padding-left: 0;
        padding-bottom: calc(52px + env(safe-area-inset-bottom, 0px));
      }
    }
    html:fullscreen[data-cepheus-nav-mounted] {
      padding-left: 0 !important;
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
    font: 12.5px/1.45 Inter, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif;
    color: var(--cp-fg);
    --rail-w: 216px;
    --rail-collapsed: 48px;
  }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  a { color: inherit; text-decoration: none; }
  button, input, select { font: inherit; color: inherit; }
  button { cursor: pointer; border: 0; background: none; padding: 0; }
  :focus-visible { outline: 2px solid var(--cp-accent-ink); outline-offset: 2px; }

  /* ---------- Landscape: Left Sidebar ---------- */
  .rail {
    position: fixed;
    inset: 0 auto 0 0;
    width: var(--rail-w);
    display: flex;
    flex-direction: column;
    background: var(--cp-surface);
    border-right: 1px solid var(--cp-line);
    color: var(--cp-fg);
    transition: width 140ms ease;
    user-select: none;
  }
  :host([data-collapsed="true"]) .rail {
    width: var(--rail-collapsed);
  }
  .rail-head {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 10px 8px 10px 10px;
    border-bottom: 1px solid var(--cp-line);
    min-height: 46px;
  }
  :host([data-collapsed="true"]) .rail-head {
    flex-direction: column;
    padding: 8px 6px;
    gap: 6px;
  }
  .home-link {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 7px;
    border-radius: 6px;
    font-weight: 600;
    font-size: 13px;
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
    width: 28px;
    height: 28px;
    border-radius: 6px;
    color: var(--cp-muted);
  }
  .icon-btn:hover { background: var(--cp-hover); color: var(--cp-fg); }
  svg.ico {
    width: 16px;
    height: 16px;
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
    padding: 8px 8px 6px;
    border-bottom: 1px solid var(--cp-line-soft);
  }
  :host([data-collapsed="true"]) .rail-shortcuts {
    padding: 8px 6px;
    align-items: center;
  }
  .nav-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 6px;
    color: var(--cp-muted);
    font-size: 12px;
    min-width: 0;
  }
  .nav-item:hover { background: var(--cp-hover); color: var(--cp-fg); }
  .nav-item[aria-current="page"] {
    background: var(--cp-selected);
    color: var(--cp-accent-ink);
    font-weight: 500;
  }
  :host([data-collapsed="true"]) .nav-item {
    width: 34px;
    height: 32px;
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
    padding: 8px 8px 6px;
  }
  :host([data-collapsed="true"]) .rail-views {
    align-items: center;
    padding: 8px 6px;
  }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 2px 8px 6px;
    font-size: 10.5px;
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
    gap: 7px;
    padding: 6px 8px;
    border-radius: 6px;
    color: var(--cp-fg);
    font-size: 12px;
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
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: var(--cp-bg);
  }
  :host([data-collapsed="true"]) .rail-foot {
    align-items: center;
    padding: 8px 6px;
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
  .theme-select {
    width: 100%;
    padding: 5px 6px;
    border: 1px solid var(--cp-line);
    border-radius: 5px;
    background: var(--cp-surface);
    color: var(--cp-fg);
    font-size: 11.5px;
    cursor: pointer;
  }

  /* ---------- Portrait: Bottom Bar + Slide-up Sheet ---------- */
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
  .bottom-home {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 6px 9px;
    border-radius: 7px;
    font-weight: 600;
    font-size: 12px;
    background: var(--cp-bg);
    border: 1px solid var(--cp-line);
  }
  .bottom-home[aria-current="page"] {
    background: var(--cp-selected);
    border-color: var(--cp-accent);
    color: var(--cp-accent-ink);
  }
  .bottom-pills {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 5px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .bottom-pills::-webkit-scrollbar { display: none; }
  .pill {
    flex: 0 1 auto;
    max-width: 130px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 6px 9px;
    border-radius: 7px;
    font-size: 12px;
    color: var(--cp-muted);
    background: var(--cp-bg);
    border: 1px solid var(--cp-line-soft);
  }
  .pill[aria-current="page"] {
    background: var(--cp-selected);
    border-color: var(--cp-accent);
    color: var(--cp-accent-ink);
    font-weight: 550;
  }
  .bottom-menu-btn {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 6px 9px;
    border-radius: 7px;
    border: 1px solid var(--cp-line);
    background: var(--cp-bg);
    color: var(--cp-fg);
    font-size: 12px;
  }
  .sheet-backdrop {
    display: none;
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.35);
    z-index: 1;
  }
  .sheet-backdrop[data-open="true"] { display: block; }
  .sheet {
    display: none;
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 2;
    max-height: 75vh;
    background: var(--cp-surface);
    border-top: 1px solid var(--cp-line-strong);
    border-radius: 14px 14px 0 0;
    box-shadow: 0 -8px 32px var(--cp-shadow);
    flex-direction: column;
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }
  .sheet[data-open="true"] { display: flex; }
  .sheet-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 14px;
    border-bottom: 1px solid var(--cp-line);
    font-weight: 600;
    font-size: 13px;
  }
  .sheet-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .sheet-foot {
    border-top: 1px solid var(--cp-line);
    padding: 10px 12px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: var(--cp-bg);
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
  collapse: '<svg class="ico" viewBox="0 0 20 20"><path d="M12.5 5.5 8 10l4.5 4.5M5 4v12"/></svg>',
  expand: '<svg class="ico" viewBox="0 0 20 20"><path d="M7.5 5.5 12 10l-4.5 4.5M15 4v12"/></svg>',
  library: '<svg class="ico" viewBox="0 0 20 20"><rect x="3" y="4" width="6" height="5" rx="1"/><rect x="11" y="4" width="6" height="5" rx="1"/><rect x="3" y="11" width="6" height="5" rx="1"/><rect x="11" y="11" width="6" height="5" rx="1"/></svg>',
  graph: '<svg class="ico" viewBox="0 0 20 20"><circle cx="5" cy="5.5" r="2"/><circle cx="15" cy="6" r="2"/><circle cx="10" cy="14.5" r="2"/><path d="M6.8 6.4 13.1 6M6.1 7.2l2.9 5.5M13.9 7.7l-2.9 5"/></svg>',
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
    collapsed: readCollapsed(),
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

  function syncCollapsedAttrs() {
    host.dataset.collapsed = String(state.collapsed);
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
    const filterFocused = activeEl?.matches('.filter-input');
    const filterSel = filterFocused ? [activeEl.selectionStart, activeEl.selectionEnd] : null;

    const views = filteredViews();
    const topPills = state.views.slice(0, 3);
    const homeHref = homeUrl(state.project);
    const libHref = libraryUrl(state.project);
    const mapHref = graphUrl(state.project);
    const themeHtml = `<select class="theme-select" data-action="theme" aria-label="${t('Appearance', '外观')}">${themeOptions(state.locale)}</select>`;

    root.innerHTML = `
      <aside class="rail" aria-label="${t('Cepheus navigation', 'Cepheus 导航')}">
        <div class="rail-head">
          <a class="home-link" href="${esc(homeHref)}" ${state.pageType === 'home' ? 'aria-current="page"' : ''} title="${esc(state.projectName)} · ${t('Project home', '项目首页')}">
            ${ICONS.home}
            <span class="home-label">${esc(state.projectName)}</span>
          </a>
          <button type="button" class="icon-btn" data-action="collapse" aria-label="${state.collapsed ? t('Expand sidebar', '展开侧边栏') : t('Collapse sidebar', '收起侧边栏')}" title="${state.collapsed ? t('Expand sidebar', '展开侧边栏') : t('Collapse sidebar', '收起侧边栏')}">
            ${state.collapsed ? ICONS.expand : ICONS.collapse}
          </button>
        </div>
        <div class="rail-shortcuts">
          <a class="nav-item" href="${esc(libHref)}" ${state.pageType === 'presentations' ? 'aria-current="page"' : ''} title="${t('View library', '视图库')}">
            ${ICONS.library}
            <span class="nav-item-text hide-collapsed">${t('View library', '视图库')}</span>
          </a>
          <a class="nav-item" href="${esc(mapHref)}" ${state.pageType === 'graph' ? 'aria-current="page"' : ''} title="${t('Relationship map', '关系星图')}">
            ${ICONS.graph}
            <span class="nav-item-text hide-collapsed">${t('Relationship map', '关系星图')}</span>
          </a>
        </div>
        <div class="rail-views">
          ${state.collapsed
            ? `<button type="button" class="icon-btn" data-action="collapse" title="${t('Show views', '展开视图列表')}" aria-label="${t('Show views', '展开视图列表')}">${ICONS.views}</button>`
            : `<div class="section-head"><span>${t('Views', '视图')}</span><span class="badge">${state.views.length}</span></div>
               ${state.views.length > 8 ? `<input type="search" class="filter-input" data-action="filter" value="${esc(state.filter)}" placeholder="${t('Filter views…', '筛选视图…')}" aria-label="${t('Filter views', '筛选视图')}">` : ''}
               <div class="view-list">${renderViewItems(views)}</div>`
          }
        </div>
        <div class="rail-foot">
          ${state.collapsed
            ? `<button type="button" class="icon-btn" data-action="toggle-lan" title="${t('LAN sharing', '局域网访问')}: ${state.lan.enabled ? t('On', '已开启') : t('Off', '已关闭')}" aria-label="${t('Toggle LAN sharing', '切换局域网访问')}" ${state.lan.busy ? 'disabled' : ''}><span class="lan-dot" data-on="${state.lan.enabled}"></span></button>`
            : `${renderLanBlock()}${themeHtml}`
          }
        </div>
      </aside>

      <nav class="bottom-bar" aria-label="${t('Cepheus navigation', 'Cepheus 导航')}">
        <a class="bottom-home" href="${esc(homeHref)}" ${state.pageType === 'home' ? 'aria-current="page"' : ''} title="${t('Project home', '项目首页')}">
          ${ICONS.home}
          <span>${t('Home', '首页')}</span>
        </a>
        <div class="bottom-pills">
          ${topPills.map(item => {
            const active = state.pageType === 'present' && item.path === state.currentView;
            return `<a class="pill" href="${esc(viewUrl(state.project, item))}" ${active ? 'aria-current="page"' : ''} title="${esc(item.title)}">${esc(item.title)}</a>`;
          }).join('')}
        </div>
        <button type="button" class="bottom-menu-btn" data-action="open-sheet" aria-expanded="${state.sheetOpen}" aria-label="${t('All views & settings', '全部视图与设置')}">
          ${ICONS.views}
          <span>${t('Views', '视图')}</span>
        </button>
      </nav>

      <div class="sheet-backdrop" data-open="${state.sheetOpen}" data-action="close-sheet"></div>
      <section class="sheet" data-open="${state.sheetOpen}" role="dialog" aria-label="${t('Views & settings', '视图与设置')}">
        <div class="sheet-head">
          <span>${esc(state.projectName)}</span>
          <button type="button" class="icon-btn" data-action="close-sheet" aria-label="${t('Close', '关闭')}">${ICONS.close}</button>
        </div>
        <div class="sheet-body">
          <a class="nav-item" href="${esc(homeHref)}" ${state.pageType === 'home' ? 'aria-current="page"' : ''}>${ICONS.home}<span class="nav-item-text">${t('Project home', '项目首页')}</span></a>
          <a class="nav-item" href="${esc(libHref)}" ${state.pageType === 'presentations' ? 'aria-current="page"' : ''}>${ICONS.library}<span class="nav-item-text">${t('View library', '视图库')}</span></a>
          <a class="nav-item" href="${esc(mapHref)}" ${state.pageType === 'graph' ? 'aria-current="page"' : ''}>${ICONS.graph}<span class="nav-item-text">${t('Relationship map', '关系星图')}</span></a>
          <div class="section-head" style="margin-top:6px"><span>${t('Views (by frequency)', '视图（按访问频率）')}</span><span class="badge">${state.views.length}</span></div>
          ${renderViewItems(state.views)}
        </div>
        <div class="sheet-foot">
          ${renderLanBlock()}
          ${themeHtml}
        </div>
      </section>
    `;

    if (filterFocused) {
      const input = root.querySelector('.filter-input');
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
    if (action === 'collapse') {
      state.collapsed = !state.collapsed;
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
    } else if (action === 'copy-lan') {
      void copyLanUrl();
    }
  });

  root.addEventListener('input', event => {
    const target = event.target;
    if (target.dataset?.action === 'filter') {
      state.filter = target.value;
      render();
    }
  });

  root.addEventListener('change', event => {
    const target = event.target;
    if (target.dataset?.action === 'theme') {
      selectTheme(target.value);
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
