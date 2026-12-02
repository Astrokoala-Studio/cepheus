import { connect } from '/cepheus/client.js';

import { presets } from './view-catalog.js';

const header = document.querySelector('header');
const catalog = document.querySelector('[data-catalog]');
const project = new URLSearchParams(location.search).get('project') ?? '.';
catalog.href = '/browser.html?' + new URLSearchParams({project,view:'presentations'});
const heading = document.querySelector('h1');
const main = document.getElementById('cepheus-view');
const status = document.querySelector('[data-cepheus-status]');
await connect({
  onScene(scene) {
    const view = scene.views[0];
    document.title = scene.presentation.title;
    heading.textContent = scene.presentation.title;
    const locale = view?.options?.locale ?? navigator.language;
    document.documentElement.lang = locale;
    const zh = locale.startsWith('zh');
    header.hidden = window.top !== window.self ? view?.options?.showTitle !== true : view?.options?.showTitle === false;
    catalog.textContent = zh ? '视图库' : 'View library';
    const preset = presets[view?.module?.slice(8)];
    header.querySelector('small').textContent = preset?.[zh ? 'zh' : 'en'] ?? '';
    const mode = view?.module?.replace('builtin:', '');
    const options = view?.options ?? {};
    const hasHeading = ['gantt','infographic','graph','star-map'].includes(mode)
      || (mode === 'flow' && options.flowMode === 'swimlanes')
      || (mode === 'card' && !options.compact)
      || (mode === 'kanban' && options.showHeader !== false)
      || (mode === 'timeline' && options.timelineMode === 'agenda' && options.orientation !== 'horizontal');
    header.classList.toggle('has-view-heading', hasHeading);
    main.setAttribute('aria-label', scene.presentation.title);
    main.dataset.mode = mode ?? '';
    status.hidden = !scene.model.stale && !Object.values(scene.datasets).some((dataset) => dataset.truncated);
  },
  onError() { status.hidden = false; },
});
