import test from 'node:test';
import assert from 'node:assert/strict';
import { diagramData, reachable } from '../src/diagram-data.js';
import { layoutDiagram, diagramDimensions, sidePair, portSeats, routeCorners, pointAlong } from '../src/diagram-layout.js';
import { classifyBoundary, classifyKind, classifyVariant } from '../src/diagram-kinds.js';

const set = (keys, rows, truncated = false) => ({
  columns: keys.map((key) => (key.startsWith('$') ? { meta: key.slice(1) } : { property: [key] })),
  rows,
  truncated,
});

test('classifyKind reads English and Chinese taxonomy words without inventing a kind', () => {
  assert.equal(classifyKind('backend'), 'backend');
  assert.equal(classifyKind('PostgreSQL 主库'), 'database');
  assert.equal(classifyKind('消息总线'), 'messagebus');
  assert.equal(classifyKind('鉴权中心'), 'security');
  assert.equal(classifyKind('Admin Web'), 'frontend');
  assert.equal(classifyKind('第三方物流'), 'external');
  assert.equal(classifyKind('云主机'), 'cloud');
  assert.equal(classifyKind(''), 'other');
  assert.equal(classifyKind('神秘模块'), 'other');
  assert.equal(classifyBoundary('信任边界'), 'security');
  assert.equal(classifyBoundary('华东机房'), 'region');
});

test('classifyVariant separates emphasis, gate and async links', () => {
  assert.equal(classifyVariant('主链路'), 'emphasis');
  assert.equal(classifyVariant('鉴权'), 'security');
  assert.equal(classifyVariant('异步事件'), 'dashed');
  assert.equal(classifyVariant('普通依赖'), 'default');
  assert.equal(classifyVariant(''), 'default');
});

test('diagramData binds kinds, boundaries and edge variants from facts', () => {
  const model = diagramData({
    nodes: set(['$id', '$type', '名称', '职责', '标记', '类型', '所属'], [
      ['网关', '服务', '网关', '统一鉴权', 'v2', 'frontend', '接入层'],
      ['订单', '服务', '订单服务', '创建订单', null, 'backend', '交易域'],
      ['库存', '服务', '库存服务', '锁定库存', null, 'backend', '交易域'],
    ]),
    edges: set(['$source', '$target', 'label', 'variant'], [
      ['网关', '订单', '下单', '主链路'],
      ['订单', '库存', '锁定', '异步事件'],
    ]),
    groups: set(['$id', '$members', 'label', 'kind'], [
      ['交易域', ['订单', '库存'], '交易域', 'region'],
    ]),
  }, { labelField: '名称', sublabelField: '职责', tagField: '标记', kindField: '类型', groupField: '所属' });

  assert.equal(model.items.length, 3);
  assert.deepEqual(model.items.map((item) => item.kind), ['frontend', 'backend', 'backend']);
  assert.equal(model.items[0].sublabel, '统一鉴权');
  assert.equal(model.items[0].tag, 'v2');
  assert.equal(model.edges.length, 2);
  assert.deepEqual(model.edges.map((edge) => edge.variant), ['emphasis', 'dashed']);
  assert.equal(model.groups.length, 2);
  const trade = model.groups.find((group) => group.id === '交易域');
  assert.deepEqual(trade.members, ['库存', '订单']);
  const access = model.groups.find((group) => group.label === '接入层');
  assert.equal(access.synthetic, true);
  assert.equal(model.items[0].groupId, access.id);
});

test('diagramData keeps unbound edges out and counts them', () => {
  const model = diagramData({
    nodes: set(['$id'], [['a'], ['b']]),
    edges: set(['$source', '$target', 'label'], [['a', 'b', '调用'], ['a', 'ghost', '丢失']]),
  }, {});
  assert.equal(model.edges.length, 1);
  assert.equal(model.omitted, 1);
});

test('diagramData keeps parallel connections between one pair apart', () => {
  const model = diagramData({
    nodes: set(['$id'], [['api'], ['store'], ['client']]),
    edges: set(['$source', '$target', 'label', 'variant'], [
      ['api', 'store', '读取'],
      ['api', 'store', '写入', '异步'],
      ['store', 'api', '回执'],
      ['client', 'api', '调用'],
    ]),
  }, {});
  assert.equal(model.edges.length, 4);
  const pair = model.edges.filter((edge) => [edge.source, edge.target].sort().join('|') === 'api|store');
  assert.equal(pair.length, 3);
  const offsets = pair.map((edge) => edge.parallel.offset * (edge.source < edge.target ? 1 : -1));
  assert.equal(new Set(offsets).size, 3, 'each connection keeps its own lane');
  for (const edge of pair) assert.equal(edge.parallel.count, 3);
  const single = model.edges.find((edge) => edge.source === 'client');
  assert.equal(single.parallel.count, 1);
  assert.equal(single.parallel.offset, 0);
});

test('reachable follows the requested direction and never invents links', () => {
  const edges = [
    { id: 'e1', source: 'a', target: 'b' },
    { id: 'e2', source: 'b', target: 'c' },
    { id: 'e3', source: 'x', target: 'y' },
  ];
  const down = reachable(edges, 'a', 'down');
  assert.deepEqual([...down.nodes].sort(), ['a', 'b', 'c']);
  assert.deepEqual([...down.links].sort(), ['e1', 'e2']);
  const up = reachable(edges, 'c', 'up');
  assert.deepEqual([...up.nodes].sort(), ['a', 'b', 'c']);
  assert.equal(reachable(edges, 'a', 'off').nodes.size, 1);
});

test('layoutDiagram frames members and leaves outsiders outside the boundary', () => {
  const { width, height } = diagramDimensions(true);
  const items = [
    { id: 'a', groupId: 'zone' },
    { id: 'b', groupId: 'zone' },
    { id: 'c', groupId: '' },
  ];
  const edges = [
    { id: 'e1', source: 'a', target: 'b', label: '' },
    { id: 'e2', source: 'b', target: 'c', label: '调用' },
  ];
  const groups = [{ id: 'zone', label: '交易域', kind: 'region', members: ['a', 'b'] }];
  const layout = layoutDiagram(items, edges, groups, { compact: true, direction: 'LR', width: 900, height: 520 });
  assert.equal(layout.positions.size, 3);
  const frame = layout.frames.get('zone');
  assert.ok(frame);
  for (const member of ['a', 'b']) {
    const point = layout.positions.get(member);
    assert.ok(point.x >= frame.x && point.x + width <= frame.x + frame.width, `${member} sits inside its frame`);
    assert.ok(point.y >= frame.y && point.y + height <= frame.y + frame.height);
  }
  const outside = layout.positions.get('c');
  const inside = outside.x >= frame.x && outside.x + width <= frame.x + frame.width
    && outside.y >= frame.y && outside.y + height <= frame.y + frame.height;
  assert.equal(inside, false);
  assert.ok(layout.routes.get('e2'));
});

test('portSeats keeps parallel connections on separate attachment points', () => {
  const dimensions = diagramDimensions(false);
  const positions = new Map([['a', { x: 0, y: 0 }], ['b', { x: 0, y: 220 }]]);
  const edges = [
    { id: 'go', source: 'a', target: 'b' },
    { id: 'back', source: 'b', target: 'a' },
  ];
  const seats = portSeats(edges, positions, dimensions);
  const down = seats.get('go'), up = seats.get('back');
  assert.deepEqual([down.fromSide, down.toSide], ['b', 't']);
  assert.deepEqual([up.fromSide, up.toSide], ['t', 'b']);
  // Four lines touch the top border of `b`: two leave it, two arrive on it.
  const portsOnB = [down.to, up.from].map((point) => point.y);
  assert.ok(portsOnB.every((y) => Math.abs(y - positions.get('b').y) < .01), 'ports sit on the border');
  assert.notEqual(down.to.x, up.from.x, 'arrivals do not share a point');
  assert.notEqual(down.from.x, up.to.x, 'departures do not share a point');
  assert.deepEqual(sidePair({ x: 0, y: 0 }, { x: 260, y: 20 }, dimensions), ['r', 'l']);
  assert.deepEqual(sidePair({ x: 0, y: 0 }, { x: 20, y: 260 }, dimensions), ['b', 't']);
});


test('connections leaving one side take separate corridors and label slots', () => {
  const dimensions = diagramDimensions(true);
  const positions = new Map([['a', { x: 0, y: 0 }], ['b', { x: 320, y: -120 }], ['c', { x: 320, y: 220 }]]);
  const seats = portSeats([{ id: 'up', source: 'a', target: 'b' }, { id: 'down', source: 'a', target: 'c' }], positions, dimensions);
  const up = seats.get('up'), down = seats.get('down');
  assert.equal(up.fromSide, 'r');
  assert.notEqual(up.from.y, down.from.y, 'departures do not share a point');
  assert.notEqual(up.lane, down.lane, 'departures take different corridors');
  assert.notEqual(up.labelAt, down.labelAt, 'labels do not stack on one slot');
  const corners = routeCorners(up.from, up.to, up.fromSide, up.lane);
  assert.equal(corners.length, 4);
  const middle = pointAlong(corners, .5);
  assert.ok(middle.x > up.from.x && middle.x < up.to.x + 1);
});

