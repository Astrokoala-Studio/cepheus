import { connect } from '/cepheus/client.js';

import { mountNav } from './nav.js';
import { presets } from './view-catalog.js';

const nav = mountNav();
const header = document.querySelector('header');
const heading = document.querySelector('h1');
const main = document.getElementById('cepheus-view');
const status = document.querySelector('[data-cepheus-status]');
const standalone = window.self === window.top;

await connect({
  onScene(scene) {
    const view = scene.views[0];
    document.title = scene.presentation.title;
    heading.textContent = scene.presentation.title;
    const locale = view?.options?.locale ?? navigator.language;
    document.documentElement.lang = locale;
    nav?.setLocale(locale);
    const zh = locale.startsWith('zh');
    const showTitle = standalone ? view?.options?.showTitle !== false : view?.options?.showTitle === true;
    const preset = presets[view?.module?.slice(8)];
    header.querySelector('small').textContent = preset?.[zh ? 'zh' : 'en'] ?? '';
    const mode = view?.module?.replace('builtin:', '');
    const options = view?.options ?? {};
    const hasHeading = ['diagram','gantt','infographic','graph','relation-map','star-map','table'].includes(mode)
      || (mode === 'flow' && options.flowMode === 'swimlanes')
      || (mode === 'card' && (!options.compact || (scene.datasets[view.data.records]?.rows?.length ?? 0) > 1))
      || (mode === 'kanban' && options.showHeader !== false)
      || (mode === 'timeline' && options.timelineMode === 'agenda' && options.orientation !== 'horizontal');
    header.hidden = !showTitle || hasHeading;
    main.setAttribute('aria-label', scene.presentation.title);
    main.dataset.mode = mode ?? '';
    status.hidden = !scene.model.stale && !Object.values(scene.datasets).some((dataset) => dataset.truncated);
  },
  onError() { status.hidden = false; },
});
