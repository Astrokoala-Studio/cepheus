// The home shell indexes the project's ViewModels and keeps the star map as
// the model overview. It links to /present.html but never evaluates a ViewModel
// itself, so a broken presentation cannot block the home page.
import { mount } from '/cepheus/views/star-map.js';
import { createViewContext } from '/cepheus/client.js';

const PRESETS = {
  flow: {label: '流程', color: '#e8c886'},
  timeline: {label: '时间线', color: '#8fc7ff'},
  table: {label: '表格', color: '#8ee5c2'},
  graph: {label: '关系图', color: '#d39bff'},
  'star-map': {label: '星图', color: '#9fd6ff'},
  map: {label: '地图', color: '#ff9f9f'},
  card: {label: '卡片', color: '#f3d37a'},
};
const ORDER = Object.keys(PRESETS);
const UNKNOWN = {label: '未识别', color: '#7c869b'};

const rail = document.getElementById('presentations');
const scene = document.getElementById('scene');
const listElement = rail.querySelector('[data-list]');
const countElement = rail.querySelector('[data-count]');
const projectElement = rail.querySelector('[data-project]');
const searchWrap = rail.querySelector('.rail-search');
const searchField = rail.querySelector('[data-search]');
const toggle = document.querySelector('[data-rail-toggle]');
const scrim = document.querySelector('[data-rail-scrim]');
const browserLink = document.querySelector('[data-browser]');
const status = document.querySelector('[data-cepheus-status]');
const media = matchMedia('(max-width: 860px)');

const requestedProject = new URLSearchParams(location.search).get('project');
const state = {
  projectPath: requestedProject,
  presentations: [],
  truncated: false,
  query: '',
  error: '',
  loading: true,
  signature: '',
};
let inFlight = null;

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => (
  {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]
));
const presetOf = (item) => PRESETS[item.presentation] ?? UNKNOWN;
const hrefOf = (item) => `/present.html?${new URLSearchParams({
  project: state.projectPath ?? '.',
  viewmodel: item.path,
})}`;
const editable = (target) => target instanceof Element && (
  target.matches('input, textarea, select') || target.isContentEditable
);

function presentationLink(item) {
  const preset = presetOf(item);
  const purpose = item.purpose || item.audience || '';
  const detail = item.error?.message ?? '';
  const tooltip = [item.path, purpose, detail].filter(Boolean).join(' · ');
  return `<a class="presentation${item.valid === false ? ' invalid' : ''}"
    href="${escapeHtml(hrefOf(item))}"
    title="${escapeHtml(tooltip)}">
    <i class="rail-dot" style="--accent:${preset.color}" aria-hidden="true"></i>
    <span class="presentation-text">
      <span class="presentation-title"><span>${escapeHtml(item.title)}</span>${
        item.valid === false ? '<span class="presentation-flag">无效</span>' : ''
      }</span>
      ${purpose ? `<span class="presentation-purpose">${escapeHtml(purpose)}</span>` : ''}
      ${detail ? `<span class="presentation-error">${escapeHtml(detail)}</span>` : ''}
      <span class="presentation-path">${escapeHtml(item.path)}</span>
    </span>
  </a>`;
}

function matches(item, needle) {
  if (!needle) return true;
  const preset = presetOf(item);
  return [item.title, item.path, item.purpose, item.audience, item.presentation, preset.label]
    .some((value) => String(value ?? '').toLowerCase().includes(needle));
}

function render() {
  const needle = state.query.trim().toLowerCase();
  const visible = state.presentations.filter((item) => matches(item, needle));
  countElement.textContent = state.loading
    ? '读取…'
    : state.truncated ? `${state.presentations.length}+` : String(state.presentations.length);
  countElement.title = state.truncated ? '已显示前 500 个呈现' : '';
  searchWrap.hidden = !(state.presentations.length > 6 || state.query);
  const scroll = listElement.scrollTop;

  if (state.error) {
    listElement.innerHTML = `<div class="rail-empty error">
      <strong>呈现目录读取失败</strong>
      <p>${escapeHtml(state.error)}</p>
      <button type="button" data-retry>重试</button>
    </div>`;
  } else if (state.loading && !state.presentations.length) {
    listElement.innerHTML = '<div class="rail-empty">正在读取呈现…</div>';
  } else if (!state.presentations.length) {
    listElement.innerHTML = `<div class="rail-empty">
      <strong>还没有 .cepv 呈现</strong>
      <p>在项目里写一个 ViewModel，保存后会自动出现在这里。</p>
    </div>`;
  } else if (!visible.length) {
    listElement.innerHTML = `<div class="rail-empty">
      <strong>没有匹配的呈现</strong>
      <p>试试其他标题、用途或路径。</p>
      <button type="button" data-clear>清除筛选</button>
    </div>`;
  } else {
    const groups = new Map();
    for (const item of visible) {
      const key = PRESETS[item.presentation] ? item.presentation : 'unknown';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    for (const items of groups.values()) {
      items.sort((left, right) => String(left.title)
        .localeCompare(String(right.title), 'zh-Hans-CN'));
    }
    listElement.innerHTML = [...ORDER, 'unknown']
      .filter((key) => groups.get(key)?.length)
      .map((key) => {
        const preset = key === 'unknown' ? UNKNOWN : PRESETS[key];
        const items = groups.get(key);
        return `<section class="rail-group" aria-label="${preset.label}">
          <h2 class="rail-group-title"><i style="--accent:${preset.color}" aria-hidden="true"></i>${preset.label}<span>${items.length}</span></h2>
          ${items.map(presentationLink).join('')}
        </section>`;
      }).join('');
  }
  listElement.scrollTop = scroll;
}

async function loadPresentations() {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const parameters = new URLSearchParams();
      if (state.projectPath) parameters.set('project', state.projectPath);
      const response = await fetch(`/api/presentations?${parameters}`, {cache: 'no-store'});
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.ok !== true) {
        throw new Error(body.error?.message ?? '无法读取呈现目录');
      }
      state.projectPath = body.projectPath ?? state.projectPath ?? '.';
      state.presentations = Array.isArray(body.presentations) ? body.presentations : [];
      state.truncated = body.truncated === true;
      state.loading = false;
      state.error = '';
      if (body.project) {
        projectElement.textContent = body.project;
        projectElement.title = `当前项目：${body.project}`;
        document.title = `${body.project} · Cepheus`;
      }
      browserLink.href = `/browser.html?${new URLSearchParams({project: state.projectPath})}`;
    } catch (error) {
      state.loading = false;
      state.error = error.message;
    }
    const signature = JSON.stringify([
      state.projectPath, state.truncated, state.error, state.presentations,
    ]);
    if (signature !== state.signature) {
      state.signature = signature;
      render();
    } else {
      countElement.textContent = state.truncated
        ? `${state.presentations.length}+` : String(state.presentations.length);
    }
  })().finally(() => { inFlight = null; });
  return inFlight;
}

async function loadGraph() {
  const parameters = new URLSearchParams();
  if (requestedProject) parameters.set('project', requestedProject);
  try {
    const response = await fetch(`/api/graph?${parameters}`, {cache: 'no-store'});
    const graph = await response.json();
    if (!response.ok || !graph.ok) throw new Error(graph.error?.message ?? '无法读取模型');
    const context = createViewContext({
      project: graph.projectPath ?? state.projectPath ?? requestedProject ?? '.',
      root: scene,
    });
    context.refreshReferences({
      model: {revision: graph.revision, stale: graph.stale},
      views: [{options: {locale: 'zh'}}],
    });
    const lifecycle = mount(scene, {
      scene: {
        model: {revision: graph.revision, stale: graph.stale},
        presentation: {title: graph.project},
      },
      data: {
        nodes: {
          columns: [{meta: 'id'}, {meta: 'type'}],
          rows: graph.nodes.map((node) => [node.id, node.type]),
          truncated: graph.truncated,
        },
        edges: {
          columns: [{meta: 'source'}, {meta: 'target'}],
          rows: graph.edges.map((edge) => [edge.source, edge.target]),
          truncated: graph.truncated,
        },
        groups: {
          columns: [{meta: 'id'}, {meta: 'members'}],
          rows: (graph.groups ?? []).map((group) => [group.id, group.members]),
        },
      },
      options: {title: `${graph.project} · 关系星图`, includeEndpoints: true},
      context,
    });
    status.textContent = `${graph.stale ? '源文件有错误 · 显示 ' : ''}revision ${graph.revision ?? '—'}`;
    status.dataset.error = String(Boolean(graph.stale));
    window.addEventListener('pagehide', () => {
      lifecycle.dispose();
      context.dispose();
    }, {once: true});
  } catch (error) {
    scene.textContent = error.message;
    status.textContent = '无法读取模型';
    status.dataset.error = 'true';
  }
}

function setOpen(open) {
  rail.dataset.open = String(open);
  scrim.dataset.open = String(open);
  toggle.setAttribute('aria-expanded', String(open));
}
function syncLayout() { setOpen(!media.matches); }

toggle.addEventListener('click', () => setOpen(rail.dataset.open !== 'true'));
scrim.addEventListener('click', () => setOpen(false));
media.addEventListener('change', syncLayout);
syncLayout();

searchField.addEventListener('input', () => {
  state.query = searchField.value;
  render();
});

listElement.addEventListener('click', (event) => {
  if (event.target.closest('[data-retry]')) loadPresentations();
  const clear = event.target.closest('[data-clear]');
  if (clear) {
    state.query = '';
    searchField.value = '';
    render();
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (state.query) {
      state.query = '';
      searchField.value = '';
      render();
    } else if (media.matches) {
      setOpen(false);
    }
    return;
  }
  if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || editable(event.target)) return;
  if (media.matches) setOpen(true);
  if (!searchWrap.hidden) {
    event.preventDefault();
    searchField.focus();
  }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) loadPresentations();
});
setInterval(() => {
  if (!document.hidden) loadPresentations();
}, 3000);

render();
await loadPresentations();
await loadGraph();
