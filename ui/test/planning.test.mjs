import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendarDate, calendarWindow, day, isoDay, scheduleData } from '../src/schedule-data.js';
import { swimlanes } from '../src/swimlanes.js';

test('calendar periods break at UTC month boundaries and Mondays, including leap days', () => {
  const first=calendarDate('2028-02-27'), last=calendarDate('2028-03-05');
  const daily=calendarWindow(first,last,'day',0);
  assert.equal(daily.ticks.length,8);
  assert.equal(isoDay(daily.ticks[2].stamp),'2028-02-29');
  assert.equal(daily.ticks[0].weekend,true);
  assert.equal(daily.bands[1].left,3/8*100);
  const weekly=calendarWindow(first,last,'week',0);
  assert.deepEqual(weekly.ticks.map(tick=>isoDay(tick.stamp)),['2028-02-27','2028-02-28']);
  const page=calendarWindow(first,first+28*day,'day',10);
  assert.equal(page.page,2);
  assert.equal(page.ticks.length,1);
  assert.equal(calendarDate('2027-02-29'),null);
  assert.ok(calendarWindow(first,calendarDate('2099-11-30'),'fit',0).ticks.length<=14);
});

test('an invalid interval remains inspectable and does not displace valid tasks or reverse a link', () => {
  const data={items:{columns:[{meta:'id'},...['start','end','next'].map(name=>({property:[name]}))],
    rows:[['a','2028-02-29',null,{$ref:'b'}],['b','2028-03-08','2028-03-01',{$ref:'outside'}]]}};
  const model=scheduleData(data,{relations:['next']});
  assert.equal(model.scheduled,1);
  assert.equal(model.tasks.length,2);
  assert.equal(model.first,model.last);
  assert.deepEqual(model.edges.map(({source,target})=>[source,target]),[['a','b']]);
  assert.equal(model.omitted,1);
});

test('swimlanes retain cyclic links and separate same-rank nodes for the same owner', () => {
  const items=['a','b','c','d','isolated'].map(id=>({id,group:id==='c'?'QA':'Build'}));
  const edges=[['a','b'],['b','c'],['c','b'],['a','d']].map(([source,target])=>({id:JSON.stringify([source,target]),source,target}));
  const chart=swimlanes(items,edges,'Unassigned');
  assert.equal(chart.wires.length,edges.length);
  assert.equal(chart.nodes.length,items.length);
  assert.equal(chart.lanes.length,2);
  const cells=new Set(chart.nodes.map(node=>[node.x,node.y].join(',')));
  assert.equal(cells.size,items.length);
  assert.equal(chart.nodes.find(node=>node.item.id==='a').kind,'fork');
  assert.ok(chart.nodes.every(node=>node.y+chart.nodeHeight<=chart.height));
});
