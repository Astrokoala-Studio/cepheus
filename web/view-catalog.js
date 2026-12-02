// Small diagram keys identify the structure of a view before opening it.
export const presets = {
  flow: {zh:'流程图',en:'Flow',color:'#ac4328',path:'M10 32h22m16 0h12V16h24M60 32v16h24 M5 24h17v16H5z M32 32l8-8 8 8-8 8z M84 10h16v12H84z M84 42h16v12H84z'},
  graph: {zh:'关系追踪',en:'Relations',color:'#3e6470',path:'M8 14h14v10H8z M8 41h14v10H8z M22 19l23 13-23 14 M45 24h18v16H45z M63 32l22-15m-22 15 22 14 M85 11h14v10H85z M85 41h14v10H85z'},
  'star-map': {zh:'星图',en:'Star map',color:'#34454a',path:'M12 43l20-24 22 16 28-22m-28 22 27 13m-49-29 50-6 M11 43h3m17-24h3m18 16h5m24-22h3m-3 35h3'},
  kanban: {zh:'看板',en:'Kanban',color:'#657856',path:'M8 12h26m8 0h26m8 0h24 M9 20h24v13H9z M9 39h24v13H9z M43 20h24v23H43z M77 20h22v14H77z'},
  gantt: {zh:'甘特图',en:'Gantt',color:'#486779',path:'M8 10v43h91 M13 18h35v6H13z M34 30h37v6H34z M61 42h32v6H61z'},
  timeline: {zh:'时间线',en:'Timeline',color:'#986046',path:'M10 32h87 M20 27v10m30-10v10m34-10v10 M20 24V13h16m14 26v12h17m17-27V13h13'},
  card: {zh:'对象档案',en:'Record files',color:'#53615e',path:'M18 17h65v39H18z M26 10h65v39 M25 27h19m-19 9h48m-48 9h33'},
  infographic: {zh:'分布信息图',en:'Distribution',color:'#b64e32',path:'M8 50h92 M13 48V23h15v25 M36 48V11h15v37 M59 48V30h15v18 M82 48V37h15v11'},
  table: {zh:'表格',en:'Table',color:'#4b665d',path:'M10 12h88v39H10z M10 25h88m-88 13h88 M39 12v39m28-39v39'},
  map: {zh:'地点地图',en:'Places',color:'#667440',path:'M10 19l28-8 31 10 29-8v37l-29 8-31-10-28 8z M38 11v37m31-27v37 M54 22a5 5 0 1 0 .1 0z'},
};
export function diagramKey(preset) {
  if (!preset.path) return '';
  return `<svg viewBox="0 0 110 65" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${preset.path}"/></svg>`;
}
