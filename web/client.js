// Presentations compose models, an inline view model and views. The runtime
// evaluates the spec's data section; this SDK pulls its scene and binds views.
import { userTheme } from './theme.js';
import { registerReferenceSurface } from './references.js';
export const isMissing = (value) => value !== null && typeof value === 'object' && value.$missing === true;
export function display(value) {
  if (isMissing(value)) return 'Unknown';
  if (value === null) return 'Not set';
  if (typeof value === 'object') return value.$ref ? `@${value.$ref}` : JSON.stringify(value.$map ?? value);
  return String(value);
}
export function valueParts(value) {
  if (value && typeof value === 'object' && typeof value.$ref === 'string') return [{id:value.$ref}];
  if (Array.isArray(value)) return value.flatMap((item,index) => [...(index ? [{text:' · '}] : []),...valueParts(item)]);
  if (value?.$map && typeof value.$map === 'object') return [{text:'{'},...Object.entries(value.$map).flatMap(([key,item],index) => [...(index ? [{text:', '}] : []),{text:key+': '},...valueParts(item)]),{text:'}'}];
  return [{text:display(value)}];
}
export function renderValue(element, value) {
  element.replaceChildren();
  for (const part of valueParts(value)) {
    if (part.id != null) {
      const button = document.createElement('button'); button.type = 'button';
      button.className = 'cepheus-reference'; button.dataset.cepheusRef = part.id; button.textContent = part.id;
      button.style.cssText = 'font:inherit;color:var(--cepheus-reference-color,inherit);border:0;padding:0;background:none;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:3px;cursor:pointer';
      element.append(button);
    } else element.append(document.createTextNode(part.text));
  }
}
export function rows(dataset) {
  if (!Array.isArray(dataset?.rows)) return [];
  const keys = dataset.columns.map((field) => field.meta ? `$${field.meta}` : field.property.join('.'));
  return dataset.rows.map((row) => Object.fromEntries(keys.map((key, index) => [key, row[index]])));
}

function locationContext() {
  const parameters = new URLSearchParams(location.search);
  const queryProject = parameters.get('p') ?? parameters.get('project') ?? '.';
  if (location.pathname === '/present.html' || location.pathname === '/cepheus/present.html') {
    return { presentation: parameters.get('viewmodel'), project: queryProject };
  }
  if (location.pathname.length > 5 && location.pathname.endsWith('/cepv')) {
    const raw = location.pathname.slice(1, -5);
    const presentation = raw.split('/').map(decodeURIComponent).join('/');
    return { presentation, project: queryProject };
  }
  const match = location.pathname.match(/^\/p\/([^/]+)\/(.+)$/);
  if (!match) return {};
  const token = match[1].replaceAll('-', '+').replaceAll('_', '/');
  const project = new TextDecoder().decode(Uint8Array.from(atob(token.padEnd(Math.ceil(token.length / 4) * 4, '=')), (c) => c.charCodeAt(0)));
  return { project, presentation: decodeURIComponent(match[2]) };
}

export function viewModelUrl(path, options = {}) {
  const project = options.project ?? locationContext().project ?? '.';
  if (/\.cepv$/i.test(path)) {
    const stem = path.replace(/\.cepv$/i, '').replace(/^\/+/, '');
    const suffix = project && project !== '.' ? `?${new URLSearchParams({ p: project })}` : '';
    return `/${stem}/cepv${suffix}`;
  }
  return `/present.html?${new URLSearchParams({ viewmodel: path, project })}`;
}

// Hosts create a context once; every view inherits the platform's reference UI.
export function createViewContext({project = '.', root = document} = {}) {
  userTheme();
  const listeners = new Set(); let disposed = false;
  const context = {
    selection:null,
    select(identity) {if (!disposed) {this.selection = identity;for (const listener of listeners) listener(identity);}},
    subscribe(listener) {if (!disposed) listeners.add(listener);return () => listeners.delete(listener);},
    inspect(identity,anchor) {return inspector.inspect(identity,anchor);},
    refreshReferences(scene) {inspector.refresh(scene);},
    dispose() {if (disposed) return;disposed = true;inspector.dispose();listeners.clear();window.removeEventListener('pagehide',context.dispose);},
  };
  const inspector = registerReferenceSurface({project,root,context});
  window.addEventListener('pagehide',context.dispose);
  return context;
}

export async function connect(options = {}) {
  const settings = { pollInterval: 2500, ...locationContext(), ...options };
  if (!settings.presentation) throw new Error('Serve this document through Cepheus, or pass presentation and project to connect().');
  let disposed = false, timer = null, current = null, inFlight = null;
  let mounts = [], signature = '', writing = false, layoutQueue = Promise.resolve();
  const context = createViewContext({project:settings.project,root:settings.root ?? document});
  if (settings.presentation.endsWith('.cepv') || location.pathname.endsWith('/cepv')) context.updateLayout = (change) => {
    const operation = layoutQueue.then(async () => {
      if (disposed) throw new Error('Presentation is closed.');
      await inFlight;
      if (!current) throw new Error('Presentation is not ready.');
      writing = true;
      try {
        const parameters = new URLSearchParams();
        if (settings.project != null) parameters.set('project', settings.project);
        const response = await fetch(`/api/layout?${parameters}`, {
          method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({...change, presentation:current.presentation.path ?? settings.presentation, expectedRevision:current.presentation.revision}),
        });
        const body = await response.json();
        if (!response.ok || !body.ok) throw new Error(body.error?.message ?? 'Cannot save layout.');
        return body.result;
      } finally {
        writing = false;
        await refresh();
      }
    });
    layoutQueue = operation.catch(() => {});
    return operation;
  };
  const state = document.querySelector('[data-cepheus-status]');
  function report(message, error = false) {
    if (state) { state.textContent = message; state.dataset.error = String(error); }
  }
  function disposeMounts() {
    for (const mount of mounts) mount.lifecycle?.dispose?.();
    mounts = [];
  }
  function payload(view, scene) {
    return { scene, options: view.options ?? {}, context, project: settings.project,
      data: Object.fromEntries(Object.entries(view.data).map(([alias, dataset]) => [alias, scene.datasets[dataset]])) };
  }
  async function refresh() {
    if (disposed) return;
    if (inFlight) return inFlight;
    if (writing) return;
    inFlight = (async () => {
      try {
        const parameters = new URLSearchParams({ presentation: settings.presentation });
        if (settings.project != null) parameters.set('project', settings.project);
        const response = await fetch(`/api/scene?${parameters}`, { cache: 'no-store' });
        const body = await response.json();
        if (!response.ok || !body.ok) throw new Error(body.error?.message ?? 'Cannot evaluate presentation.');
        const scene = body.scene;
        if (disposed) return;
        const nextSignature = JSON.stringify([scene.model, scene.presentation.revision]);
        report(`${scene.model.stale ? 'Source errors · showing ' : ''}revision ${scene.model.revision ?? 'unavailable'}${Object.values(scene.datasets).some((d) => d.truncated && !d.nextCursor) ? ' · partial data' : ''}`, scene.model.stale);
        if (nextSignature === signature) { context.refreshReferences(scene); return; }
        if (!current || (current.presentation.definitionRevision ?? current.presentation.revision)
            !== (scene.presentation.definitionRevision ?? scene.presentation.revision)) {
          disposeMounts();
          for (const view of scene.views) {
            const element = document.getElementById(view.element);
            if (!element) throw new Error(`Missing view mount #${view.element}. Reload after changing the HTML layout.`);
            const url = new URL(view.moduleUrl, location.origin);
            url.searchParams.set('v', scene.presentation.revision);
            const module = await import(url.href);
            if (disposed) return;
            if (typeof module.mount !== 'function') throw new Error(`View ${view.id} must export mount().`);
            const lifecycle = await module.mount(element, payload(view, scene));
            if (disposed) { lifecycle?.dispose?.(); return; }
            mounts.push({ view, lifecycle });
          }
        } else {
          for (const mount of mounts) await mount.lifecycle?.update?.(payload(mount.view, scene));
        }
        current = scene;
        signature = nextSignature;
        context.refreshReferences(scene);
        await settings.onScene?.(scene, context);
        document.dispatchEvent(new CustomEvent('cepheus:scene', { detail: scene }));
      } catch (error) {
        // Preserve the last rendered scene when sources or transport fail.
        report(error.message, true);
        if (settings.onError) settings.onError(error); else console.error(error);
      } finally { inFlight = null; }
    })();
    return inFlight;
  }
  function dispose() {
    disposed = true;
    clearInterval(timer);
    disposeMounts();
    context.dispose();
    window.removeEventListener('pagehide', dispose);
  }
  window.addEventListener('pagehide', dispose);
  await refresh();
  if (!disposed && settings.pollInterval > 0) timer = setInterval(refresh, Math.max(500, settings.pollInterval));
  return { refresh, dispose, context, get scene() { return current; } };
}
