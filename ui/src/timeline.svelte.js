import { mountView } from './host.svelte.js';
import { timelineData } from './data.js';
import Timeline from './TimelineRoot.svelte';
import sheetCss from './sheet.css';
import baseCss from './base.css';
import timelineCss from '../.generated/timeline.css';

export function mount(element, initial) { return mountView(element, initial, Timeline, timelineData, `${timelineCss}\n${baseCss}\n${sheetCss}`); }
