import { mountView } from './host.svelte.js';
import { timelineData } from './data.js';
import Infographic from './Infographic.svelte';
import baseCss from './base.css';
import sheetCss from './sheet.css';

export function mount(element, initial) {
  return mountView(element, initial, Infographic, timelineData, baseCss + sheetCss);
}
