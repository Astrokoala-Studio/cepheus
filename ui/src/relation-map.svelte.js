import { mountView } from './host.svelte.js';
import { relationMapData } from './relation-map-data.js';
import RelationMap from './RelationMap.svelte';
import baseCss from './base.css';
import sheetCss from './sheet.css';

export function mount(element, initial) {
  return mountView(element, initial, RelationMap, relationMapData, baseCss + sheetCss);
}
