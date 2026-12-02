import { mountView } from './host.svelte.js';
import { flowData } from './data.js';
import FlowRoot from './FlowRoot.svelte';
import flowCss from '@xyflow/svelte/dist/style.css';
import sheetCss from './sheet.css';
import baseCss from './base.css';

export function mount(element, initial) { return mountView(element, initial, FlowRoot, flowData, `${baseCss}\n${sheetCss}\n${flowCss}`); }
