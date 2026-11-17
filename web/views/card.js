import { rows, isMissing, renderValue } from '/cepheus/client.js';

export async function mount(element, initial) {
  let props = initial;
  let map = null, disposed = false;
  let mapModule = initial.options.map ? await import('./map.js') : null;
  function render() {
    const records = rows(props.data.records);
    const selected = props.options.info ? props.scene.info.id : props.context.selection?.id ?? props.options.id ?? records[0]?.$id;
    const record = records.find((row) => row.$id === selected);
    map?.dispose(); map = null; element.replaceChildren();
    if (!record) {
      const text = document.createElement('p'); text.textContent = 'No detail in this scene for the selected object.';
      element.append(text); return;
    }
    if (props.options.info) {
      const options = props.options;
      if (options.summaryField && !isMissing(record[options.summaryField]) && record[options.summaryField] != null) {
        const summary = document.createElement('p'); renderValue(summary,record[options.summaryField]); element.append(summary);
      }
      if (options.map) {
        const slot = document.createElement('div'); slot.dataset.infoMap = ''; element.append(slot);
        // Ensure the requested point is present even when the bounded peer query
        // is truncated. Its identity must never depend on presentation selection.
        map = mapModule.mount(slot, { ...props, data: { places: props.data.places, current: props.data.records, location:props.data.location },
          options: { ...options.map, labelField: options.labelField, locale: options.locale,
            info: true, focusId: props.scene.info.id, locationStatus:props.scene.info.location?.status,
            placeAliases: ['places', 'current', 'location'] } });
        const location = props.scene.info.location;
        if (location?.status === 'ambiguous') {
          const candidates = document.createElement('p');
          candidates.textContent = (String(options.locale ?? 'en').startsWith('zh') ? '同名或近似地点：' : 'Possible places: ') +
            (location.candidates ?? []).map(candidate=>candidate.description).join('；'); element.append(candidates);
        }
      }
      const list = document.createElement('dl');
      if (record.$type !== undefined && !isMissing(record.$type) && record.$type != null) {
        const term = document.createElement('dt'), description = document.createElement('dd');
        term.textContent = String(options.locale ?? 'en').startsWith('zh') ? '类型' : 'Category';
        renderValue(description, record.$type); list.append(term, description);
      }
      for (const entry of options.detailFields ?? []) {
        const field = typeof entry === 'string' ? entry : entry.field, value = record[field];
        if (value === undefined || isMissing(value)) continue;
        const term = document.createElement('dt'), description = document.createElement('dd');
        term.textContent = typeof entry === 'string' ? field : entry.label ?? field; renderValue(description,value); list.append(term,description);
      }
      element.append(list);
      const links = record[options.linkField];
      for (const url of Array.isArray(links) ? links : [links]) {
        if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) continue;
        const link = document.createElement('a'); link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer';
        link.textContent = String(options.locale ?? 'en').startsWith('zh') ? '原文依据 ↗' : 'Source ↗'; element.append(link);
      }
      return;
    }
    const heading = document.createElement('h3'); heading.textContent = record.$id;
    const list = document.createElement('dl');
    for (const [field, value] of Object.entries(record)) {
      if (field === '$id' || (props.options.hideMissing && isMissing(value))) continue;
      const term = document.createElement('dt'), description = document.createElement('dd');
      term.textContent = field === '$type' ? (String(props.options.locale ?? 'en').startsWith('zh') ? '类型' : 'Category') : field;
      renderValue(description,value);
      list.append(term, description);
    }
    element.append(heading, list);
  }
  const unsubscribe = props.context.subscribe(render);
  render();
  return { async update(next) {
    if (next.options.map && !mapModule) mapModule = await import('./map.js');
    if (disposed) return; props = next; render();
  }, dispose() { disposed = true; unsubscribe(); map?.dispose(); map = null; element.replaceChildren(); } };
}
