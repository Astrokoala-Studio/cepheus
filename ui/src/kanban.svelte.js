import { mountView } from './host.svelte.js';
import { kanbanData } from './kanban-data.js';
import Kanban from './Kanban.svelte';
import baseCss from './base.css';

export function mount(element, initial) {
  return mountView(element, initial, Kanban, kanbanData, baseCss);
}
