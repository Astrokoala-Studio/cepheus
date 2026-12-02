import { mountView } from './host.svelte.js';
import { timelineData } from './data.js';
import Gantt from './Gantt.svelte';
import baseCss from './base.css';
import sheetCss from './sheet.css';

export function mount(element, initial) {
  return mountView(element, initial, Gantt, timelineData, baseCss + sheetCss);
}
