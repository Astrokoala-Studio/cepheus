import { mountView } from './host.svelte.js';
import { diagramData } from './diagram-data.js';
import DiagramRoot from './DiagramRoot.svelte';
import flowCss from '@xyflow/svelte/dist/style.css';
import sheetCss from './sheet.css';
import baseCss from './base.css';

export function mount(element, initial) {
  return mountView(element, initial, DiagramRoot, diagramData, `${baseCss}\n${sheetCss}\n${flowCss}`);
}