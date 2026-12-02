import { mount as mountDossier } from './compiled/dossier.js';
import { rows, isMissing, renderValue } from '/cepheus/client.js';

export async function mount(element, initial) {
  if (!initial.options.info) return mountDossier(element, initial);
  let props = initial;
  let map = null, disposed = false;
  let mapModule = initial.options.map ? await import('./map.js') : null;
  function render() {
    const records = rows(props.data.records);
    const selected = props.scene.info.id;
    const record = records.find((row) => row.$id === selected);
    map?.dispose(); map = null; element.replaceChildren();
    if (!record) {
      const text = document.createElement('p'); text.textContent = 'No detail in this scene for the selected object.';
      element.append(text); return;
    }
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
    function addField(label, value) {
      const row = document.createElement('div');
      const term = document.createElement('dt'), description = document.createElement('dd');
      term.textContent = label;
      if (typeof value === 'number' || typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value)) description.className = 'fixed';
      renderValue(description, value);
      row.append(term, description); list.append(row);
    }
    if (record.$type != null && !isMissing(record.$type) && record.$type !== props.scene.info.type) {
      addField(String(options.locale ?? 'en').startsWith('zh') ? '类型' : 'Category', record.$type);
    }
    for (const entry of options.detailFields ?? []) {
      const field = typeof entry === 'string' ? entry : entry.field, value = record[field];
      if (value === undefined || isMissing(value)) continue;
      addField(typeof entry === 'string' ? field : entry.label ?? field, value);
    }
    if (list.childElementCount) element.append(list);
    const sources = document.createElement('div'); sources.className = 'sources';
    const links = record[options.linkField];
    for (const url of Array.isArray(links) ? links : [links]) {
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) continue;
      const link = document.createElement('a'); link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer';
      link.textContent = String(options.locale ?? 'en').startsWith('zh') ? '原文依据 ↗' : 'Source ↗'; sources.append(link);
    }
    if (sources.childElementCount) element.append(sources);
  }
  const unsubscribe = props.context.subscribe(render);
  render();
  return { async update(next) {
    if (next.options.map && !mapModule) mapModule = await import('./map.js');
    if (disposed) return; props = next; render();
  }, dispose() { disposed = true; unsubscribe(); map?.dispose(); map = null; element.replaceChildren(); } };
}
