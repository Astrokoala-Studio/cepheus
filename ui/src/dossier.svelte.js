import { mountView } from './host.svelte.js';
import { recordData } from './data.js';
import Dossier from './Dossier.svelte';
import baseCss from './base.css';
import sheetCss from './sheet.css';

export function mount(element, initial) {
  return mountView(element, initial, Dossier, recordData, baseCss + sheetCss);
}
