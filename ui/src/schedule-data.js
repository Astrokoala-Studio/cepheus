import { timelineData, flowData } from './data.js';

export const day = 86400000;
export function calendarDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const stamp = Date.parse(text+'T00:00:00Z');
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === text ? stamp : null;
}
export const isoDay = stamp => new Date(stamp).toISOString().slice(0,10);
export function scheduleData(data, options = {}) {
  const model = timelineData(data, options);
  const {edges, omitted} = flowData(data, {...options, nodeAliases:options.itemAliases ?? ['items']});
  const tasks = model.items.map(item => {
    const start = calendarDate(item.date), end = item.end ? calendarDate(item.end) : start;
    const scheduled = start !== null && end !== null && end >= start;
    return {item,start,end,scheduled};
  });
  const dated = tasks.filter(task => task.scheduled);
  return {...model,tasks,edges,omitted,first:dated.length ? Math.min(...dated.map(t=>t.start)) : null,
    last:dated.length ? Math.max(...dated.map(t=>t.end)) : null, scheduled:dated.length};
}

export function calendarWindow(first,last,scale,page) {
  if (first === null) return {from:0, until:day, ticks:[], bands:[], pages:1, page:0};
  const span = Math.round((last-first)/day)+1;
  const width = scale === 'day' ? 14 : scale === 'week' ? 84 : span;
  const pages = Math.ceil(span/width);
  const current = Math.min(Math.max(page,0),pages-1);
  const from = first + current*width*day;
  const until = Math.min(last+day,from+width*day);
  const days = Math.round((until-from)/day);
  const unit = scale === 'week' ? 'week' : days <= 18 ? 'day'
    : days <= 105 ? 'week' : days <= 548 ? 'month' : 'year';
  const yearStep = Math.max(1,Math.ceil(days/(365.25*12)));
  const percent = stamp => (stamp-from)/(until-from)*100;
  function next(stamp, period) {
    const d = new Date(stamp);
    if (period === 'day') return stamp+day;
    if (period === 'week') return stamp+(7-(d.getUTCDay()+6)%7)*day;
    if (period === 'month') { d.setUTCMonth(d.getUTCMonth()+1,1); }
    else { d.setUTCFullYear(d.getUTCFullYear()+(period === 'year' ? yearStep : 1),0,1); }
    return d.getTime();
  }
  const ticks = [];
  for (let stamp=from;stamp<until;) {
    const end = Math.min(until,next(stamp,unit));
    const date = isoDay(stamp), weekday = new Date(stamp).getUTCDay();
    const label = unit === 'year' ? date.slice(0,4) : unit === 'month' ? date.slice(5,7) : date.slice(8);
    ticks.push({stamp,label,weekend:unit==='day' && (weekday===0 || weekday===6),
      left:percent(stamp),width:percent(end)-percent(stamp)});
    stamp=end;
  }
  const bands = [];
  if (unit !== 'year') {
    const monthly = unit !== 'month';
    for (let stamp=from;stamp<until;) {
      const end=Math.min(until,next(stamp,monthly ? 'month' : 'singleYear'));
      bands.push({label:isoDay(stamp).slice(0,monthly ? 7 : 4),left:percent(stamp),width:percent(end)-percent(stamp)});
      stamp=end;
    }
  }
  return {from,until,ticks,bands,pages,page:current};
}
