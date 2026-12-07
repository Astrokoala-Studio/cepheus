import { connect, viewModelUrl } from '/cepheus/client.js';

import { setupThemePicker } from './theme.js';
import { presets } from './view-catalog.js';

const header = document.querySelector('header');
const catalog = document.querySelector('[data-catalog]');
const parameters = new URLSearchParams(location.search);
const project = parameters.get('project') ?? '.';
const currentView = parameters.get('viewmodel') ?? '';
catalog.href = '/browser.html?' + new URLSearchParams({project,view:'presentations'});
const heading = document.querySelector('h1');
const main = document.getElementById('cepheus-view');
const status = document.querySelector('[data-cepheus-status]');
const picker = document.querySelector('[data-theme-picker]');
const switcher = document.querySelector('[data-cepv-switcher]');
const standalone = window.self === window.top;
const currentChoice = new Option(currentView.split('/').at(-1) || 'CEPV', currentView, true, true);
let pickerLocale, unbindPicker;

function setHeaderLocale(locale) {
  document.documentElement.lang = locale;
  const zh = locale.startsWith('zh');
  catalog.textContent = zh ? '视图库' : 'View library';
  switcher.setAttribute('aria-label', zh ? '切换 CEPV 视图' : 'Switch CEPV view');
  if (standalone && locale !== pickerLocale) {
    unbindPicker?.();
    unbindPicker = setupThemePicker(picker, locale);
    pickerLocale = locale;
  }
}

async function loadViewChoices() {
  try {
    const response = await fetch(`/api/presentations?${new URLSearchParams({project})}`, {cache:'no-store'});
    const body = await response.json();
    if (!response.ok || !body.ok) return;
    const entries = body.presentations.filter(item => item.valid && item.path !== currentView && !item.path.endsWith('.html'));
    const currentEntry = body.presentations.find(item => item.path === currentView);
    const titles = new Map([[currentEntry?.title ?? currentChoice.text, 1]]);
    for (const {title} of entries) titles.set(title, (titles.get(title) ?? 0) + 1);
    for (const {title, path} of entries) {
      switcher.add(new Option(titles.get(title) > 1 ? `${title} · ${path}` : title, path));
    }
    switcher.disabled = entries.length === 0;
  } catch {
    // The library link remains available if the catalog cannot be read.
  }
}

if (standalone) {
  setHeaderLocale(navigator.language);
  header.hidden = false;
  picker.hidden = false;
  switcher.parentElement.hidden = false;
  switcher.add(currentChoice);
  switcher.addEventListener('change', () => {
    const nextView = switcher.value;
    switcher.value = currentView;
    if (nextView && nextView !== currentView) location.assign(viewModelUrl(nextView, {project}));
  });
  void loadViewChoices();
}

await connect({
  onScene(scene) {
    const view = scene.views[0];
    document.title = scene.presentation.title;
    heading.textContent = scene.presentation.title;
    const locale = view?.options?.locale ?? navigator.language;
    setHeaderLocale(locale);
    const zh = locale.startsWith('zh');
    const showTitle = standalone ? view?.options?.showTitle !== false : view?.options?.showTitle === true;
    header.hidden = !standalone && !showTitle;
    header.classList.toggle('picker-only', !showTitle);
    currentChoice.text = scene.presentation.title;
    const preset = presets[view?.module?.slice(8)];
    header.querySelector('small').textContent = preset?.[zh ? 'zh' : 'en'] ?? '';
    const mode = view?.module?.replace('builtin:', '');
    const options = view?.options ?? {};
    const hasHeading = ['gantt','infographic','graph','star-map','table'].includes(mode)
      || (mode === 'flow' && options.flowMode === 'swimlanes')
      || (mode === 'card' && (!options.compact || (scene.datasets[view.data.records]?.rows?.length ?? 0) > 1))
      || (mode === 'kanban' && options.showHeader !== false)
      || (mode === 'timeline' && options.timelineMode === 'agenda' && options.orientation !== 'horizontal');
    header.classList.toggle('has-view-heading', hasHeading);
    main.setAttribute('aria-label', scene.presentation.title);
    main.dataset.mode = mode ?? '';
    status.hidden = !scene.model.stale && !Object.values(scene.datasets).some((dataset) => dataset.truncated);
  },
  onError() { status.hidden = false; },
});
