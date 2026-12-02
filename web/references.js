// One document-level inspector serves every registered runtime surface.
import { themeChange } from './theme.js';

const hubKey = Symbol.for('cepheus.reference-hub');
export function registerReferenceSurface({root = document, project = '.', context}) {
  let hub = globalThis[hubKey];
  if (!hub) {
    const surfaces = new Set(); let current = null;
    function surfaceFor(event) {
      const path = event.composedPath();
      if (path.some(node => node?.dataset?.cepheusInfo !== undefined)) return current;
      let best = null, distance = Infinity;
      for (const surface of surfaces) {
        const at = path.indexOf(surface.root);
        if (at >= 0 && at <= distance) {best = surface;distance = at;}
      }
      return best;
    }
    function use(surface, force = false) {
      if (!surface || current === surface) return;
      if (inspector.pinned && !force) return;
      current = surface; inspector.setSurface(surface);
      if (surface.scene) inspector.refresh(surface.scene);
    }
    const choose = event => use(surfaceFor(event));
    const events = ['pointermove','mousemove','focusin','click'];
    for (const type of events) document.addEventListener(type,choose,true);
    const inspector = createReferenceInspector({project:null,context:null,accept:event => !!current && surfaceFor(event) === current});
    const themeChanged = () => { if (current) inspector.setAppearance(current.root); };
    window.addEventListener(themeChange, themeChanged);
    globalThis[hubKey] = hub = {
      add(surface) {surfaces.add(surface);},
      inspect(surface, identity, anchor) {use(surface,true);return inspector.inspect(identity,anchor);},
      refresh(surface,scene) {surface.scene = scene;if (current === surface) {inspector.setAppearance(surface.root);inspector.refresh(scene);}},
      remove(surface) {
        surfaces.delete(surface);
        if (current === surface) {current = null;inspector.setSurface({project:null,context:null,root:document});}
        if (surfaces.size) return;
        window.removeEventListener(themeChange, themeChanged); inspector.dispose(); for (const type of events) document.removeEventListener(type,choose,true);
        delete globalThis[hubKey];
      },
    };
  }
  const surface = {root,project,context,scene:null}; let disposed = false;
  hub.add(surface);
  return {
    inspect(identity,anchor) {if (!disposed) return hub.inspect(surface,identity,anchor);},
    refresh(scene) {if (!disposed) hub.refresh(surface,scene);},
    dispose() {if (!disposed) {disposed = true;hub.remove(surface);}},
  };
}

export function createReferenceInspector({ project, context, accept = () => true }) {
  let active = null, lifecycle = null, rendered = '', disposed = false, sequence = 0, pinned = false, keyboardNavigation = false, hoverAnchor = null;
  let openTimer, closeTimer, hideTimer, enterFrame, request, locale = 'en', modelKey = '', suppressFocus = false, lastLoad = 0;
  const enterDuration = 150, exitDuration = 110;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const cache = new Map(), host = document.createElement('div');
  host.dataset.cepheusInfo = '';
  host.dataset.phase = 'closed';
  host.style.cssText = 'position:fixed;z-index:2147483000;display:none';
  const shadow = host.attachShadow({mode:'open'}), style = document.createElement('style');
  style.textContent = `
    :host{font:13px/1.55 Inter,"Noto Sans CJK SC",system-ui,sans-serif;color:var(--cp-fg);--cepheus-reference-color:var(--cp-accent-ink)}
    *{box-sizing:border-box}[hidden]{display:none!important}
    .panel{display:flex;flex-direction:column;max-height:inherit;overflow:hidden;border:1px solid var(--cp-line-strong);border-radius:11px;background:var(--cp-surface);box-shadow:0 9px 30px var(--cp-shadow);opacity:0;transform:translateY(4px);transition:opacity ${enterDuration}ms ease,transform ${enterDuration}ms ease}
    :host([data-phase="open"]) .panel{opacity:1;transform:none}:host([data-phase="closing"]) .panel{transition-duration:${exitDuration}ms}
    header{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid var(--cp-line);background:var(--cp-surface)}
    .record-mark{display:grid;place-items:center;flex:none;width:31px;height:33px;color:var(--cp-accent-ink);background:var(--cp-hover);border:1px solid var(--cp-line);border-radius:6px}
    .record-mark svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linejoin:round;stroke-linecap:round}
    .identity{display:grid;flex:1;min-width:0;gap:1px}strong{overflow-wrap:anywhere;font-size:16px;font-weight:650;line-height:1.3;letter-spacing:-.025em}
    small,dt{color:var(--cp-muted)}.identity small,.pinned{font-size:10px;font-weight:550}.identity small:empty{display:none}
    header button{display:grid;place-items:center;flex:none;width:25px;height:25px;padding:0;border:0;border-radius:4px;background:none;color:var(--cp-muted);font:18px/1 system-ui;cursor:pointer}
    header button:hover{background:var(--cp-hover);color:var(--cp-accent-ink)}main{overflow:auto;min-height:0;padding:0 14px}
    main p{margin:0;padding:10px 0;color:var(--cp-fg);font-size:13px;line-height:1.65;overflow-wrap:anywhere}
    dl{margin:0;padding:2px 0 6px}dl>div{display:grid;grid-template-columns:minmax(58px,32%) minmax(0,1fr);gap:10px;align-items:baseline;padding:7px 0;border-bottom:1px solid var(--cp-line-soft)}dl>div:last-child{border-bottom:0}
    dt{font-size:11px}dd{margin:0;font-size:12.5px;white-space:pre-wrap}dd,dt{overflow-wrap:anywhere}.fixed{font:12px/1.6 "IBM Plex Mono",ui-monospace,monospace;font-variant-numeric:tabular-nums}
    a,.cepheus-reference{color:var(--cp-accent-ink)}.sources{display:flex;gap:10px;flex-wrap:wrap;padding:7px 0 11px;font-size:12px}
    .message{margin:0;padding:4px 14px;color:var(--cp-warning-ink);font-size:11px}.message:empty{display:none}
    button:focus-visible,a:focus-visible{outline:2px solid var(--cp-accent-ink);outline-offset:2px}
    @media(prefers-reduced-motion:reduce){.panel{transition:none;transform:none}}`;
  const panel = document.createElement('section'); panel.className = 'panel'; panel.setAttribute('role','tooltip');
  const header = document.createElement('header'), title = document.createElement('strong'), category = document.createElement('small');
  const pinState = document.createElement('small'); pinState.hidden = true;
  const dismiss = document.createElement('button'); dismiss.type = 'button'; dismiss.textContent = '×'; dismiss.hidden = true;
  const body = document.createElement('main'), message = document.createElement('p'); message.className = 'message'; message.setAttribute('role','status');
  const mark = document.createElement('span'); mark.className = 'record-mark'; mark.setAttribute('aria-hidden','true');
  mark.innerHTML = '<svg viewBox="0 0 20 20"><path d="M5 2.5h6.5l3.5 3.7v11.3H5zM11 3v4h4M8 11h4"/></svg>';
  const identity = document.createElement('div'); identity.className = 'identity';
  identity.append(category, title); pinState.className = 'pinned';
  header.append(mark, identity, pinState, dismiss); panel.append(header, body, message); shadow.append(style, panel);
  const zh = () => String(locale).startsWith('zh');
  const ref = (event) => accept(event) ? event.composedPath().find((node) => node?.dataset?.cepheusRef) : null;
  const inside = (node) => node && (node === host || host.contains(node) || shadow.contains(node) || node === active?.anchor || active?.anchor?.contains(node));
  function cancelClose() { clearTimeout(closeTimer); closeTimer = null; }
  function scheduleClose() {
    if (active && !closeTimer) closeTimer = setTimeout(() => { closeTimer = null; close(); },160);
  }
  function setPinned(value) {
    pinned = value; host.dataset.pinned = String(value);
    dismiss.hidden = !value;
    pinState.hidden = !value; pinState.textContent = zh() ? '已固定' : 'Pinned';
    panel.setAttribute('role',value ? 'dialog' : 'tooltip');
    if (value) { cancelClose(); clearTimeout(openTimer); }
  }
  function position() {
    if (!active) return;
    const width = Math.max(100, Math.min(368, innerWidth - 16));
    host.style.width = `${width}px`; host.style.maxHeight = `${Math.max(60, innerHeight - 16)}px`;
    const rect = !pinned && active.anchor?.isConnected ? active.anchor.getBoundingClientRect() : active.rect;
    const height = panel.offsetHeight;
    const left = Math.max(8, Math.min(rect.left, innerWidth - width - 8));
    const top = rect.bottom + height + 8 <= innerHeight ? rect.bottom + 6 : Math.max(8, rect.top - height - 6);
    host.style.left = `${left}px`; host.style.top = `${Math.min(top, Math.max(8, innerHeight - height - 8))}px`;
  }
  function close(restore = false, immediate = false) {
    keyboardNavigation = false;
    clearTimeout(openTimer); cancelClose(); request?.abort(); request = null; sequence++;
    const anchor = active?.anchor; active = null; setPinned(false);
    clearTimeout(hideTimer); cancelAnimationFrame(enterFrame); enterFrame = null;
    host.inert = true; host.setAttribute('aria-hidden','true'); host.style.pointerEvents = 'none';
    const closedAt = sequence;
    const finish = () => {
      hideTimer = null; if (active || closedAt !== sequence) return;
      rendered = ''; lifecycle?.dispose?.(); lifecycle = null; body.replaceChildren();
      host.style.display = 'none'; host.dataset.phase = 'closed';
    };
    if (immediate || host.style.display === 'none' || reducedMotion.matches) finish();
    else { host.dataset.phase = 'closing'; hideTimer = setTimeout(finish,exitDuration); }
    if (restore && anchor?.isConnected) { suppressFocus = true; anchor.focus(); suppressFocus = false; }
  }
  async function show(id, anchor, { force = false, quiet = false, pin } = {}) {
    if (disposed || !id || !anchor) return;
    cancelClose(); clearTimeout(openTimer);
    clearTimeout(hideTimer); hideTimer = null;
    const hidden = host.style.display === 'none', closing = host.dataset.phase === 'closing';
    const same = active?.id === id;
    // Nested references keep the original trigger, which survives card rendering.
    const origin = shadow.contains(anchor) && active ? active.anchor : anchor;
    const rect = same && pinned ? active.rect : origin.isConnected ? origin.getBoundingClientRect() : active?.rect ?? anchor.getBoundingClientRect();
    if (!same || pin != null) setPinned(pin === true);
    if (!same) {
      lifecycle?.dispose?.(); lifecycle = null; rendered = ''; body.replaceChildren(); title.textContent = id; category.textContent = '';
      message.textContent = zh() ? '正在读取…' : 'Loading…';
    }
    active = {id, anchor:origin, rect};
    dismiss.setAttribute('aria-label', zh() ? '关闭详情' : 'Close details');
    panel.setAttribute('aria-label', zh() ? `${id}详情` : `Details for ${id}`);
    if (!host.isConnected) document.body.append(host);
    host.inert = false; host.removeAttribute('aria-hidden'); host.style.pointerEvents = '';
    host.style.display = 'block';
    if (hidden) {
      host.dataset.phase = 'opening'; position();
      if (reducedMotion.matches) host.dataset.phase = 'open';
      else enterFrame = requestAnimationFrame(() => { enterFrame = null; if (!disposed && active) host.dataset.phase = 'open'; });
    } else { if (closing) host.dataset.phase = 'open'; position(); }
    request?.abort(); const controller = new AbortController(); request = controller;
    const own = ++sequence; lastLoad = Date.now();
    try {
      const saved = cache.get(id);
      let scene;
      if (!force && saved && Date.now() - saved.time < 5000) scene = saved.scene;
      else {
        const parameters = new URLSearchParams({id, locale}); if (project != null) parameters.set('project',project);
        const response = await fetch(`/api/info?${parameters}`, {cache:'no-store',signal:controller.signal});
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error(data.error?.message ?? 'Cannot load reference.');
        scene = data.scene;
        cache.delete(id); cache.set(id,{scene,time:Date.now()}); if (cache.size > 32) cache.delete(cache.keys().next().value);
      }
      if (disposed || own !== sequence) return;
      title.textContent = scene.presentation.title; category.textContent = scene.info.type;
      const partial = Object.values(scene.datasets).some((dataset) => dataset.truncated);
      message.textContent = scene.model.stale ? (zh() ? '源文件有错误，显示上次有效数据' : 'Source errors · showing last valid data')
        : partial ? (zh() ? '详情数据有截断' : 'Partial detail data') : '';
      async function renderScene(next) {
        title.textContent = next.presentation.title; category.textContent = next.info.type;
        message.textContent = next.model.stale ? (zh() ? '源文件有错误，显示上次有效数据' : 'Source errors · showing last valid data')
          : Object.values(next.datasets).some(dataset=>dataset.truncated) ? (zh() ? '详情数据有截断' : 'Partial detail data') : '';
        // checkedAt changes on every refresh. Compare visible data, not query
        // bookkeeping, so a live map keeps its renderer and selected style.
        const visibleData = Object.fromEntries(Object.entries(next.datasets).map(([key,set])=>[key,[set.columns,set.rows,set.truncated]]));
        const view = next.views[0], signature = `${next.presentation.revision}|${JSON.stringify([next.model, visibleData, next.info.location])}`;
        if (signature === rendered) return;
        scene = next;
        const props = {scene,context,options:view.options,data:Object.fromEntries(Object.entries(view.data).map(([alias,key]) => [alias,scene.datasets[key]]))};
        if (rendered.startsWith(`${scene.presentation.revision}|`) && lifecycle?.update) {
          await lifecycle.update(props); if (disposed || own !== sequence) return;
        }
        else {
          lifecycle?.dispose?.(); lifecycle = null; body.replaceChildren();
          const url = new URL(view.moduleUrl, location.origin); url.searchParams.set('v',scene.presentation.revision);
          const module = await import(url.href);
          if (disposed || own !== sequence) return;
          const slot = document.createElement('div'); body.append(slot);
          const mounted = await module.mount(slot,props);
          if (disposed || own !== sequence) { mounted?.dispose?.(); return; }
          lifecycle = mounted;
        }
        rendered = signature;
      }
      await renderScene(scene);
      if (disposed || own !== sequence) return;
      position();
      if (scene.info.location?.status === 'pending') {
        // Text appears immediately. Only this opened location is geocoded;
        // closing/switching cards aborts its browser request and ignores late data.
        const parameters = new URLSearchParams({id, locale}); if (project != null) parameters.set('project',project);
        try {
          const response = await fetch(`/api/location?${parameters}`,{cache:'no-store',signal:controller.signal});
          const data = await response.json();
          if (disposed || own !== sequence) return;
          if (response.ok && data.ok) {
            cache.set(id,{scene:data.scene,time:Date.now()});
            await renderScene(data.scene); if (disposed || own !== sequence) return; position();
          } else {
            await renderScene({...scene,info:{...scene.info,location:{...scene.info.location,status:'unavailable'}}}); position();
          }
        } catch(error) {
          if (error.name === 'AbortError' || disposed || own !== sequence) return;
          await renderScene({...scene,info:{...scene.info,location:{...scene.info.location,status:'unavailable'}}}); position();
        }
      }
    } catch (error) {
      if (disposed || own !== sequence || error.name === 'AbortError') return;
      if (!quiet || !lifecycle) body.replaceChildren();
      message.textContent = error.message;
      position();
    } finally { if (request === controller) request = null; }
  }
  function hover(event) {
    if (disposed || pinned || event.pointerType === 'touch') return;
    const inCard = event.composedPath().includes(host), anchor = ref(event);
    if (inCard) cancelClose();
    if (!anchor) {
      hoverAnchor = null; clearTimeout(openTimer);
      if (active && !inCard) scheduleClose();
      return;
    }
    cancelClose();
    // Boundary events can be trimmed within a Shadow DOM. Track composed moves
    // and schedule only on a new target, even when both mouse and pointer fire.
    if (hoverAnchor === anchor) return;
    hoverAnchor = anchor; clearTimeout(openTimer);
    if (active?.id === anchor.dataset.cepheusRef && active.anchor === anchor) return;
    openTimer = setTimeout(() => { void show(anchor.dataset.cepheusRef,anchor); },160);
  }
  function enter(event) {
    const deliberateFocus = keyboardNavigation;
    if (event.type === 'focusin') keyboardNavigation = false;
    if (event.type === 'focusin' && !deliberateFocus) return;
    if (disposed || suppressFocus) return;
    if (event.composedPath().includes(host)) cancelClose();
    if (pinned) return;
    const anchor = ref(event); if (!anchor) return;
    cancelClose(); clearTimeout(openTimer);
    if (active?.id === anchor.dataset.cepheusRef && active.anchor === anchor) return;
    if (event.type === 'focusin') void show(anchor.dataset.cepheusRef,anchor);
    else openTimer = setTimeout(() => { void show(anchor.dataset.cepheusRef,anchor); },160);
  }
  function leave(event) {
    if (pinned) return;
    const anchor = ref(event);
    if (!active && anchor) clearTimeout(openTimer);
    if (inside(event.relatedTarget)) return;
    hoverAnchor = null;
    if (anchor || event.composedPath().includes(host)) {
      clearTimeout(openTimer); scheduleClose();
    }
  }
  function click(event) {
    if (event.target.closest?.('[data-theme-picker]')) return;
    const anchor = ref(event), path = event.composedPath(), inCard = path.includes(host);
    if (active && !inCard && (pinned || !anchor || anchor.dataset.cepheusRef !== active.id)) {
      hoverAnchor = anchor ?? null; close(); return;
    }
    if (!anchor) {
      if (active && inCard && !path.includes(dismiss)) setPinned(true);
      return;
    }
    event.preventDefault(); event.stopPropagation(); void show(anchor.dataset.cepheusRef,anchor,{pin:true});
  }
  function keydown(event) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Tab') keyboardNavigation = true;
    if (event.key === 'Escape' && active) { event.stopPropagation(); close(true); }
  }
  function endKeyboardNavigation() { keyboardNavigation = false; }
  function setAppearance(root) {
    const element = root?.nodeType === 9 ? root.documentElement : root?.host ?? root;
    const scheme = element ? getComputedStyle(element).colorScheme : 'normal';
    host.style.colorScheme = scheme === 'normal' ? 'light dark' : scheme;
  }
  function blur() { keyboardNavigation = false; if (!pinned) close(); }
  dismiss.onclick = () => close(true);
  const events = [['pointermove',hover],['mousemove',hover],['pointerout',leave],['mouseout',leave],['focusin',enter],['focusout',leave],['click',click],['keydown',keydown],['keyup',endKeyboardNavigation],['pointerdown',endKeyboardNavigation]];
  for (const [type,handler] of events) document.addEventListener(type,handler,true);
  window.addEventListener('resize',position); window.addEventListener('scroll',position,true);
  window.addEventListener('blur',blur);
  return {
    get pinned() {return pinned;},
    setSurface(next) {
      const keyboardIntent = keyboardNavigation;
      close(false,true); hoverAnchor = null; keyboardNavigation = keyboardIntent;
      project = next.project; context = next.context; modelKey = ''; cache.clear();
      setAppearance(next.root);
    },
    setAppearance,
    inspect(identity,anchor) { return show(typeof identity === 'string' ? identity : identity?.id,anchor,{pin:true}); },
    refresh(scene) {
      locale = scene.views?.[0]?.options?.locale ?? document.documentElement.lang ?? 'en';
      const next = JSON.stringify(scene.model), changed = next !== modelKey;
      if (changed) { modelKey = next; cache.clear(); }
      if (active && !active.anchor.isConnected && !pinned) close();
      else if (active && !request && (changed || Date.now() - lastLoad > 1800)) void show(active.id,active.anchor,{force:true,quiet:true});
    },
    dispose() { disposed = true; close(false,true); cache.clear(); host.remove();
      for (const [type,handler] of events) document.removeEventListener(type,handler,true);
      window.removeEventListener('resize',position); window.removeEventListener('scroll',position,true);
      window.removeEventListener('blur',blur);
    },
  };
}
