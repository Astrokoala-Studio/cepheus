import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutFlow, flowEdgePath } from '../src/flow-layout.js';

const items = ['cep', 'ignore', 'model', 'cepv', 'query', 'scene', 'sdk', 'view'].map(id => ({id}));
const edges = [['cep','model'], ['ignore','model'], ['model','query'], ['cepv','query'],
  ['cepv','scene'], ['query','scene'], ['scene','sdk'], ['sdk','view']]
  .map(([source,target])=>({id:`${source}-${target}`,source,target,label:'流向'}));

test('auto layout chooses readable graph bounds for wide, tall and narrow embeds',()=>{
  const wide=layoutFlow(items,edges,{compact:true,direction:'auto',width:1600,height:350});
  const tall=layoutFlow(items,edges,{compact:true,direction:'auto',width:900,height:900});
  const narrow=layoutFlow(items,edges,{compact:true,direction:'auto',width:390,height:650});
  assert.equal(wide.direction,'LR'); assert.equal(tall.direction,'TB'); assert.equal(narrow.direction,'TB');
  for(const layout of [wide,tall,narrow]){
    const rectangles=[...layout.positions.values()].map(p=>({...p,...layout.dimensions}));
    for(let i=0;i<rectangles.length;i++)for(let j=i+1;j<rectangles.length;j++){
      const a=rectangles[i],b=rectangles[j];
      assert.ok(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y,'Cards must not overlap');
    }
    for(const route of layout.routes.values())for(const box of rectangles){
      assert.ok(route.x+route.width/2<=box.x||route.x-route.width/2>=box.x+box.width||
        route.y+route.height/2<=box.y||route.y-route.height/2>=box.y+box.height,'Edge labels must have their own room');
    }
  }
});

test('skip-stage connectors follow their reserved route around intermediate cards',()=>{
  const layout=layoutFlow(items,edges,{compact:true,direction:'TB'}), route=layout.routes.get('cepv-scene');
  const node=layout.positions.get('query'),{width,height}=layout.dimensions;
  for(let i=1;i<route.points.length;i++){
    const a=route.points[i-1],b=route.points[i];
    for(let step=1;step<20;step++){
      const x=a.x+(b.x-a.x)*step/20,y=a.y+(b.y-a.y)*step/20;
      assert.ok(x<=node.x||x>=node.x+width||y<=node.y||y>=node.y+height,'Route must avoid the skipped card');
    }
  }
  const source=layout.positions.get('cepv'),target=layout.positions.get('scene');
  const path=flowEdgePath({x:source.x+width/2,y:source.y+height},{x:target.x+width/2,y:target.y},route.points);
  assert.ok(path.includes('Q')); assert.ok(!path.includes('NaN'));
});

test('layout keeps explicit orientation and handles empty, cyclic and prototype-named graphs',()=>{
  assert.equal(layoutFlow(items,edges,{direction:'LR',width:100,height:900}).direction,'LR');
  assert.equal(layoutFlow([],[],{direction:'auto'}).positions.size,0);
  const ids=['constructor','__proto__','end'].map(id=>({id}));
  const links=[['constructor','__proto__'],['__proto__','end'],['end','constructor']]
    .map(([source,target])=>({id:source,source,target,label:'continue'}));
  const graph=layoutFlow(ids,links,{direction:'auto',compact:true});
  assert.equal(graph.positions.size,3); assert.equal(graph.routes.size,3);
  assert.ok([...graph.positions.values()].every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)));
});
