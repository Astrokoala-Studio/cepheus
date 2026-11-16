import { connect } from '/cepheus/client.js';

const heading = document.querySelector('h1');
const main = document.getElementById('cepheus-view');
const status = document.querySelector('[data-cepheus-status]');
await connect({
  onScene(scene) {
    const view = scene.views[0];
    document.title = scene.presentation.title;
    heading.textContent = scene.presentation.title;
    heading.hidden = view?.options?.showTitle !== true;
    main.setAttribute('aria-label', scene.presentation.title);
    main.dataset.mode = view?.module?.replace('builtin:', '') ?? '';
    status.hidden = !scene.model.stale && !Object.values(scene.datasets).some((dataset) => dataset.truncated);
  },
  onError() { status.hidden = false; },
});
