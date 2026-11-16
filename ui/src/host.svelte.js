import { mount, unmount, flushSync } from 'svelte';

// Framework details stay behind the existing browser-native view contract.
export function mountView(element, initial, Component, prepare, css) {
  const root = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
  root.replaceChildren();
  const style = document.createElement('style'); style.textContent = css;
  const container = document.createElement('div'); container.className = 'cepheus-component';
  root.append(style, container);
  let context = initial.context, disposed = false;
  const state = $state({ props: initial, model: prepare(initial.data, initial.options), selection: context.selection,
    setSelection(selection) {
      // Call with the original receiver, not the deeply reactive props proxy.
      if (!disposed) context.select(selection);
    },
    select(id) {
      const same = id == null ? context.selection == null : context.selection?.id === id;
      if (!disposed && !same) context.select(id == null ? null : { id });
    },
  });
  const subscribe = () => context.subscribe((selection) => { if (!disposed) state.selection = selection; });
  let unsubscribe = subscribe();
  let component;
  try { flushSync(() => { component = mount(Component, { target: container, props: { state } }); }); }
  catch (error) { unsubscribe(); root.replaceChildren(); throw error; }
  return {
    update(next) {
      if (disposed) return;
      const previous = state.model.items;
      if (next.context !== context) { unsubscribe(); context = next.context; unsubscribe = subscribe(); }
      const model = prepare(next.data, next.options);
      const selected = context.selection?.id;
      if (selected && previous.some((item) => item.id === selected) && !model.items.some((item) => item.id === selected)) context.select(null);
      flushSync(() => { state.props = next; state.model = model; state.selection = context.selection; });
    },
    dispose() {
      if (disposed) return;
      disposed = true; unsubscribe();
      flushSync(() => unmount(component)); root.replaceChildren();
    },
  };
}
