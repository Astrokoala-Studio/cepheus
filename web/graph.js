// The relationship map is a secondary whole-model view. The project home is
// the model browser, which lists every ViewModel and links here.
import { mount } from '/cepheus/views/star-map.js';
import { createViewContext } from '/cepheus/client.js';

import { setupThemePicker } from './theme.js';

setupThemePicker(document.querySelector('[data-theme-picker]'), 'zh');
const scene = document.getElementById('scene');
const status = document.querySelector('[data-cepheus-status]');
const homeLink = document.querySelector('[data-home]');
const requestedProject = new URLSearchParams(location.search).get('project');
if (requestedProject) {
  homeLink.href = `/browser.html?${new URLSearchParams({project: requestedProject})}`;
}

async function loadGraph() {
  const parameters = new URLSearchParams();
  if (requestedProject) parameters.set('project', requestedProject);
  try {
    const response = await fetch(`/api/graph?${parameters}`, {cache: 'no-store'});
    const graph = await response.json();
    if (!response.ok || !graph.ok) throw new Error(graph.error?.message ?? '无法读取模型');
    const context = createViewContext({
      project: graph.projectPath ?? requestedProject ?? '.',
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

loadGraph();
