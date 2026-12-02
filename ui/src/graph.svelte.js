import { mountView } from './host.svelte.js';
import { flowData } from './data.js';
import Relations from './Relations.svelte';
import baseCss from './base.css';
import sheetCss from './sheet.css';

export function mount(element, initial) {
  return mountView(element, initial, Relations, flowData, baseCss + sheetCss);
}
