// Compatibility host for the built-in explorer. Rendering lives in the reusable
// star-map view; project HTML presentations use their runtime scene instead.
import { mount } from '/cepheus/views/star-map.js';
import { createViewContext } from '/cepheus/client.js';

const element = document.getElementById('scene');
try {
  const response = await fetch('/api/graph');
  const graph = await response.json();
  if (!response.ok || !graph.ok) throw new Error(graph.error?.message ?? '无法读取模型');
  const context = createViewContext({project:null,root:element});
  context.refreshReferences({model:{revision:graph.revision,stale:graph.stale},views:[{options:{locale:'zh'}}]});
  const lifecycle = mount(element, {
    scene: { model: { revision: graph.revision, stale: graph.stale }, presentation: { title: graph.project } },
    data: {
      nodes: { columns: [{ meta: 'id' }, { meta: 'type' }], rows: graph.nodes.map((node) => [node.id, node.type]), truncated: graph.truncated },
      edges: { columns: [{ meta: 'source' }, { meta: 'target' }], rows: graph.edges.map((edge) => [edge.source, edge.target]), truncated: graph.truncated },
      groups: { columns: [{ meta: 'id' }, { meta: 'members' }], rows: (graph.groups ?? []).map((group) => [group.id, group.members]) },
    },
    options: { title: `${graph.project} · 关系星图`, includeEndpoints: true },
    context,
  });
  document.querySelector('[data-cepheus-status]').textContent = `${graph.stale ? '源文件有错误 · 显示 ' : ''}revision ${graph.revision ?? '—'}`;
  window.addEventListener('pagehide', () => {lifecycle.dispose();context.dispose();}, { once: true });
} catch (error) {
  element.textContent = error.message;
  document.querySelector('[data-cepheus-status]').textContent = '无法读取模型';
}
