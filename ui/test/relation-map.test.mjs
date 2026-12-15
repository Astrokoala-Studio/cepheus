import test from 'node:test';
import assert from 'node:assert/strict';
import {
  relationMapData,
  classifyRelation,
  initialsFor,
  formatCastList,
} from '../src/relation-map-data.js';
import {
  computeRelationLayout,
  computeGroupHulls,
  computeEdgeGeometry,
} from '../src/relation-map-layout.js';

const set = (keys, rows, truncated = false) => ({
  columns: keys.map((key) => (key.startsWith('$') ? { meta: key.slice(1) } : { property: [key] })),
  rows,
  truncated,
});

test('classifyRelation maps English & Chinese keywords and prioritizes custom overrides', () => {
  assert.equal(classifyRelation('结拜兄弟').category, 'family');
  assert.equal(classifyRelation('Sworn Enemy').category, 'hostility');
  assert.equal(classifyRelation('Mentor').category, 'hierarchy');
  assert.equal(classifyRelation('Love interest').category, 'romance');
  assert.equal(classifyRelation('Unclassified link').category, 'neutral');

  const custom = classifyRelation('结拜兄弟', { '结拜兄弟': '#123456' });
  assert.equal(custom.category, 'custom');
  assert.equal(custom.color, '#123456');
});

test('initialsFor handles Latin and CJK names cleanly', () => {
  assert.equal(initialsFor('Liu Bei'), 'LB');
  assert.equal(initialsFor('曹操'), '曹操');
  assert.equal(initialsFor('诸葛亮'), '诸葛');
});

test('relationMapData merges reciprocal edges into mutual links and indexes multi-edges', () => {
  const data = {
    nodes: set(['$id', '$type', '字', '阵营', '标签'], [
      ['刘备', '人物', '玄德', '蜀汉', ['主公', '核心']],
      ['关羽', '人物', '云长', '蜀汉', '五虎上将'],
      ['曹操', '人物', '孟德', '曹魏', null],
    ]),
    edges: set(['$source', '$target', '身份'], [
      ['刘备', '关羽', '结拜兄弟'],
      ['关羽', '刘备', '结拜兄弟'],
      ['刘备', '关羽', '君臣'],
      ['刘备', '曹操', '宿敌'],
    ]),
    groups: set(['$id', '$members', '简介'], [
      ['结拜兄弟', ['刘备', '关羽'], '桃园结义'],
    ]),
  };

  const model = relationMapData(data, {});
  assert.equal(model.items.length, 3);
  assert.equal(model.edges.length, 3);

  const mutualEdge = model.edges.find((e) => e.label === '结拜兄弟');
  assert.equal(mutualEdge.mutual, true);
  assert.equal(mutualEdge.category, 'family');
  assert.equal(mutualEdge.pairCount, 2);

  const rivalry = model.edges.find((e) => e.label === '宿敌');
  assert.equal(rivalry.mutual, false);
  assert.equal(rivalry.category, 'hostility');

  const dsl = formatCastList(model, '三国');
  assert.match(dsl, /# 三国/);
  assert.match(dsl, /## 蜀汉/);
  assert.match(dsl, /刘备 <-> 关羽 : 结拜兄弟/);
  assert.match(dsl, /刘备 -> 曹操 : 宿敌/);
});

test('computeRelationLayout is deterministic, respects saved positions, and generates hulls & curved edges', () => {
  const model = relationMapData({
    nodes: set(['$id', 'label', 'group'], [
      ['a', 'Alice', 'Team A'],
      ['b', 'Bob', 'Team A'],
      ['c', 'Cara', 'Team A'],
      ['d', 'Dan', 'Team B'],
    ]),
    edges: set(['$source', '$target', 'label'], [
      ['a', 'b', 'friend'],
      ['a', 'b', 'ally'],
      ['b', 'c', 'mentor'],
      ['c', 'd', 'rival'],
    ]),
  }, {});

  const pos1 = computeRelationLayout(model.items, model.edges, model.groups, { a: { x: 10, y: 20 } });
  const pos2 = computeRelationLayout(model.items, model.edges, model.groups, { a: { x: 10, y: 20 } });
  assert.deepEqual([...pos1.entries()], [...pos2.entries()]);
  assert.deepEqual(pos1.get('a'), { x: 10, y: 20 });

  const hulls = computeGroupHulls(model.groups, pos1, 28, 'avatar');
  assert.equal(hulls.length, 1);
  assert.ok(hulls[0].path.startsWith('M ') && hulls[0].path.includes(' Q '));

  const minHulls = computeGroupHulls(model.groups, pos1, 10, 'minimal');
  assert.equal(minHulls.length, 1);
  assert.ok(minHulls[0].path.startsWith('M ') && minHulls[0].path.includes(' L '));

  const multiEdges = model.edges.filter((e) => e.pairCount === 2);
  assert.equal(multiEdges.length, 2);
  const g0 = computeEdgeGeometry(multiEdges[0], pos1.get('a'), pos1.get('b'), 28);
  const g1 = computeEdgeGeometry(multiEdges[1], pos1.get('a'), pos1.get('b'), 28);
  assert.ok(g0.path.includes(' Q '));
  assert.notEqual(g0.labelY, g1.labelY);
});
