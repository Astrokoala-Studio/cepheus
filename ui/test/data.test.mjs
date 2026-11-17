import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowData, timelineData, isSelected } from '../src/data.js';
import { valueParts } from '../../web/client.js';
import { mapData } from '../src/map-data.js';
import { mapCamera, mapStyleUrl } from '../src/map-styles.js';
import { geoMercator } from 'd3-geo';
const set = (keys, rows, truncated = false) => ({ columns: keys.map((key) => key.startsWith('$') ? { meta: key.slice(1) } : { property: [key] }), rows, truncated });
test('online camera aligns geographic markers with the diagram Mercator projection',()=>{
  const projection=geoMercator().rotate([-107,0]).center([0,33]).scale(2000).translate([180,90]);
  const camera=mapCamera(projection,360,180),world=512*2**camera.zoom;
  const y=lat=>(1-Math.log(Math.tan(Math.PI/4+lat*Math.PI/360))/Math.PI)/2;
  for(const point of [[107,33],[109,34],[104,30]]){
    const pixel=[180+(point[0]-camera.center[0])/360*world,90+(y(point[1])-y(camera.center[1]))*world];
    const expected=projection(point);
    assert.ok(Math.abs(pixel[0]-expected[0])<1e-6&&Math.abs(pixel[1]-expected[1])<1e-6);
  }
  assert.equal(mapStyleUrl('3d'),mapStyleUrl('liberty'));
});
test('map requires numeric WGS84 coordinates, preserves zero, and reports omitted locations', () => {
  const model = mapData({places:set(['$id','latitude','longitude'],[
    ['origin',0,0], ['missing',null,null], ['text','33',107], ['infinite',Infinity,10],
    ['latitude',91,0], ['longitude',30,181], ['polar',90,0], ['date-line',30,-180],
  ], true)});
  assert.deepEqual(model.items.map((item)=>item.id),['origin','date-line']);
  assert.equal(model.unlocated,6); assert.equal(model.partial,true);
});
test('map merges current point into bounded peers and retains evidence using arbitrary field mappings', () => {
  const model=mapData({peers:set(['$id','name','lat','lon'],[['point','A',33,107]]),
    current:set(['$id','name','lat','lon','note','urls'],[['point','<unsafe>',33,107,'Approximate',['https://example.org','javascript:alert(1)']]])},
    {placeAliases:['peers','current'],labelField:'name',latitudeField:'lat',longitudeField:'lon',noteField:'note',sourceField:'urls'});
  assert.equal(model.items.length,1); assert.equal(model.items[0].label,'<unsafe>');
  assert.equal(model.items[0].note,'Approximate'); assert.deepEqual(model.items[0].sources,['https://example.org']);
});
test('reference values retain identity while plain @text remains ordinary text', () => {
  assert.deepEqual(valueParts([{$ref:'Ada'},{$ref:'Grace'}]),[{id:'Ada'},{text:' · '},{id:'Grace'}]);
  assert.deepEqual(valueParts('@Ada'),[{text:'@Ada'}]);
  const model=timelineData({items:set(['$id','actors'],[['event',[{$ref:'Ada'}]]])},{detailFields:['actors']});
  assert.deepEqual(model.items[0].details[0].raw,[{$ref:'Ada'}]);
});
test('flow popup details preserve references, custom labels and safe source URLs',()=>{
  const model=flowData({nodes:set(['$id','label','actors','urls'],[['step','Step',[{$ref:'Ada'}],['https://example.org','javascript:alert(1)']]])},
    {detailFields:[{field:'actors',label:'People'},'missing'],linkField:'urls'});
  assert.deepEqual(model.items[0].details,[{label:'People',raw:[{$ref:'Ada'}],value:'@Ada'}]);
  assert.deepEqual(model.items[0].links,['https://example.org']);
});
test('items expose the object category so cards can state their type',()=>{
  const model=flowData({nodes:set(['$id','$type','label'],[['aux','辅助','辅助']])});
  assert.equal(model.items[0].type,'辅助');
  assert.equal(timelineData({items:set(['$id','$type'],[['event','事件']])}).items[0].type,'事件');
});
test('flow merges overlapping projections, preserves known values and reports unloaded endpoints', () => {
  const graph = flowData({
    first: set(['$id', 'label'], [['a', 'Alpha'], ['b', 'Beta']]),
    second: set(['$id', 'label', 'next'], [['b', { $missing: true }, { $ref: 'a' }]]),
    edges: set(['$source', '$target', 'label'], [['a', 'b', 'first'], ['a', 'b', 'second'], ['a', 'absent', 'outside']]),
  }, { nodeAliases: ['first', 'second'], referenceFields: ['next'] });
  assert.equal(graph.items.length, 2); assert.equal(graph.items[1].label, 'Beta');
  assert.equal(graph.edges.length, 2); assert.equal(graph.omitted, 1);
  assert.equal(graph.edges[0].label, 'first / second');
});
test('flow uses explicit references and arbitrary field mappings; text and memberships do not invent links', () => {
  const graph = flowData({ nodes: set(['$id', '名称', '次项', '成员'], [['甲', '标题', '乙', [{ $ref: '乙' }]], ['乙', '另一项', { $ref: '甲' }, []]]) },
    { labelField: '名称', referenceFields: ['次项'], selectionMembersField: '成员' });
  assert.equal(graph.items[0].label, '标题'); assert.equal(graph.edges.length, 1);
  assert.equal(graph.edges[0].source, '乙'); assert.ok(isSelected(graph.items[0], { id: '乙' }));
});
test('flow reference links stay unlabelled unless a semantic label is supplied',()=>{
  const data={nodes:set(['$id','next'],[['a',{$ref:'b'}],['b',null]])};
  assert.equal(flowData(data,{referenceFields:['next']}).edges[0].label,'');
  assert.equal(flowData(data,{referenceFields:['next'],referenceLabels:{next:'Depends on'}}).edges[0].label,'Depends on');
});
test('flow relations label edges with the field name and only override exceptions',()=>{
  const data={nodes:set(['$id','派生自','使用'],[['a',{$ref:'b'},{$ref:'c'}],['b',null,null],['c',null,null]])};
  assert.equal(flowData(data,{relations:['派生自']}).edges[0].label,'派生自');
  const renamed=flowData(data,{relations:['派生自'],relationOverrides:{派生自:'引用'}});
  assert.equal(renamed.edges[0].label,'引用');
  const hidden=flowData(data,{relations:['派生自'],relationOverrides:{派生自:'',使用:''}});
  assert.ok(hidden.edges.every((edge)=>edge.label===''));
  const two=flowData(data,{relations:['派生自','使用']});
  assert.deepEqual(two.edges.map((edge)=>[edge.source,edge.target,edge.label]),
    [['a','b','派生自'],['a','c','使用']]);
});
test('flow relation overrides bind explanation, details and sources from the source record',()=>{
  const data={nodes:set(['$id','涉及','说明','依据','链接'],[
    ['a',{$ref:'b'},'判定依据','原文第三章',['https://example.org','javascript:bad']],
    ['b',null,null,null,null]])};
  const graph=flowData(data,{relations:['涉及'],relationOverrides:{涉及:{label:'引用',summary:'说明',details:{依据:'依据'},links:'链接'}}});
  assert.equal(graph.edges[0].label,'引用');
  assert.equal(graph.edges[0].summary,'判定依据');
  assert.equal(graph.edges[0].details[0].label,'依据');
  assert.equal(graph.edges[0].details[0].value,'原文第三章');
  assert.deepEqual(graph.edges[0].links,['https://example.org']);
});
test('flow edges retain independently mapped explanations, details and source links',()=>{
  const graph=flowData({nodes:set(['$id'],[['a'],['b']]),edges:set(['$source','$target','meaning','explanation','reviewer','urls'],
    [['a','b','Needs revision','Feedback returns to composition',{$ref:'Reader'},['https://example.org','javascript:bad']]])},
    {edgeLabelField:'meaning',edgeSummaryField:'explanation',edgeDetailFields:[{field:'reviewer',label:'Reviewer'}],edgeLinkField:'urls'});
  assert.equal(graph.edges[0].label,'Needs revision');assert.equal(graph.edges[0].summary,'Feedback returns to composition');
  assert.deepEqual(graph.edges[0].details,[{label:'Reviewer',raw:{$ref:'Reader'},value:'@Reader'}]);
  assert.deepEqual(graph.edges[0].links,['https://example.org']);
});
test('timeline preserves precision and raw labels, orders numbers, and keeps missing order stable at the end', () => {
  const model = timelineData({ items: set(['$id', 'label', 'order', 'start'], [['b', 'B', 10, '2026'], ['a', 'A', 2, 'Chapter 02'], ['c', 'C', { $missing: true }, null]]) }, { orderField: 'order' });
  assert.deepEqual(model.items.map((item) => item.id), ['a', 'b', 'c']);
  assert.equal(model.items[0].date, 'Chapter 02'); assert.equal(model.items[1].date, '2026'); assert.equal(model.items[2].date, '');
});
test('timeline handles partial data, unknown identity, group selection, and safe source links', () => {
  const model = timelineData({ items: set(['$id', 'group', 'sources'], [['a', { $ref: 'phase' }, ['https://example.org', 'javascript:alert(1)']], [null, null, []]], true) }, { groupField: 'group', linkField: 'sources' });
  assert.equal(model.invalid, 1); assert.equal(model.partial, true);
  assert.ok(isSelected(model.items[0], { id: 'phase' })); assert.ok(!isSelected(model.items[0], { id: 'absent' }));
  assert.deepEqual(model.items[0].links, ['https://example.org']);
});
