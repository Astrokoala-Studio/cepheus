import { rows } from '../../web/client.js';
import { mergedRecords, valueText, identity } from './data.js';
import { classifyBoundary, classifyKind, classifyVariant } from './diagram-kinds.js';

const detailFields = (options, record, key) => (options[key] ?? []).map((field) => ({
  label: typeof field === 'string' ? field : field.label ?? field.field,
  raw: record[typeof field === 'string' ? field : field.field],
  value: valueText(record[typeof field === 'string' ? field : field.field]),
})).filter((entry) => entry.value);

const linkValues = (record, field) => (Array.isArray(record[field]) ? record[field] : [record[field]])
  .filter((url) => typeof url === 'string' && /^https?:\/\//i.test(url));

// Group membership arrives either as typed `$ref` values or as plain IDs.
const memberValues = (value) => (Array.isArray(value) ? value : [value]).map(identity).filter(Boolean);

function boundaryRows(data, options) {
  const aliases = options.groupAliases ?? ['groups'];
  const label = options.groupLabelField ?? 'label';
  const summary = options.groupSummaryField ?? 'summary';
  const kind = options.groupKindField ?? 'kind';
  const groups = new Map();
  for (const alias of aliases) for (const record of rows(data[alias])) {
    const id = identity(record[options.idField ?? '$id']);
    if (!id || groups.has(id)) continue;
    const members = memberValues(record.$members ?? record.成员);
    groups.set(id, {
      id,
      record,
      label: valueText(record[label], id),
      summary: valueText(record[summary]),
      kind: classifyBoundary(valueText(record[kind])),
      members,
    });
  }
  return groups;
}

export function diagramData(data, options = {}) {
  const merged = mergedRecords(data, options.nodeAliases ?? ['nodes'], options.idField);
  const groups = boundaryRows(data, options);
  const byLabel = new Map([...groups.values()].map((group) => [group.label, group]));
  const groupField = options.groupField;
  const owners = new Map();
  for (const group of groups.values()) for (const member of group.members) {
    if (!owners.has(member)) owners.set(member, group.id);
  }

  const items = merged.records.map(({ id, record }) => {
    const declared = valueText(record[groupField]);
    const declaredId = identity(record[groupField]);
    const owned = owners.get(id);
    const boundary = groups.get(owned) ?? groups.get(declaredId) ?? byLabel.get(declared) ?? null;
    const kindRaw = valueText(record[options.kindField ?? 'kind']) || valueText(record.$type);
    return {
      id, record,
      label: valueText(record[options.labelField ?? 'label'], id),
      summary: valueText(record[options.summaryField ?? 'summary']),
      type: valueText(record.$type),
      kind: classifyKind(kindRaw),
      kindLabel: kindRaw,
      sublabel: valueText(record[options.sublabelField ?? 'sublabel']),
      tag: valueText(record[options.tagField ?? 'tag']),
      group: boundary?.label ?? declared,
      groupId: boundary?.id ?? (declared ? `value:${declared}` : ''),
      details: detailFields(options, record, 'detailFields'),
      links: linkValues(record, options.linkField),
    };
  });

  const visible = new Set(items.map((item) => item.id));
  const declaredGroups = new Map();
  for (const group of groups.values()) {
    const members = group.members.filter((member) => visible.has(member));
    if (!members.length) continue;
    declaredGroups.set(group.id, { ...group, members, synthetic: false });
  }
  for (const item of items) {
    if (!item.group || declaredGroups.has(item.groupId)) continue;
    const id = item.groupId || `value:${item.group}`;
    const group = declaredGroups.get(id) ?? { id, label: item.group, summary: '', kind: 'region', members: [], synthetic: true };
    group.members = [...group.members, item.id];
    declaredGroups.set(id, group);
  }
  for (const group of declaredGroups.values()) group.members.sort();

  const edges = new Map();
  const add = (source, target, label, record, bindings) => {
    if (!source || !target || source === target) return;
    // One line per declared meaning: the same pair may carry several
    // connections (read + write, request + feedback), so the label is part of
    // the identity instead of collapsing everything onto one arrow.
    const tag = label || (record ? identity(record[options.idField ?? '$id']) : '');
    const key = JSON.stringify([source, target, tag]);
    const edge = edges.get(key) ?? { id: key, source, target, labels: [], summaries: [], details: [], links: [], variant: '', record: undefined };
    if (record && !edge.record) edge.record = record;
    if (label && !edge.labels.includes(label)) edge.labels.push(label);
    const declared = record ? valueText(record[options.variantField ?? 'variant']) : '';
    if (!edge.variant && declared) edge.variant = classifyVariant(declared);
    if (record) {
      const summary = valueText(record[bindings?.summary ?? options.edgeSummaryField ?? 'summary']);
      if (summary && !edge.summaries.includes(summary)) edge.summaries.push(summary);
      const fields = bindings?.details
        ? Object.entries(bindings.details).map(([field, label]) => ({ field, label }))
        : bindings?.details ?? options.edgeDetailFields;
      for (const detail of detailFields({ edgeDetailFields: fields }, record, 'edgeDetailFields')) {
        if (!edge.details.some((other) => other.label === detail.label && JSON.stringify(other.raw) === JSON.stringify(detail.raw))) edge.details.push(detail);
      }
      for (const url of linkValues(record, bindings?.links ?? options.edgeLinkField)) {
        if (!edge.links.includes(url)) edge.links.push(url);
      }
    }
    edges.set(key, edge);
  };

  const sourceField = options.sourceField ?? '$source';
  const targetField = options.targetField ?? '$target';
  const edgeLabelField = options.edgeLabelField ?? 'label';
  for (const alias of options.edgeAliases ?? ['edges']) for (const record of rows(data[alias])) {
    add(identity(record[sourceField]), identity(record[targetField]), valueText(record[edgeLabelField]), record);
  }
  for (const item of items) for (const field of Array.isArray(options.relations) ? options.relations : []) {
    const override = options.relationOverrides?.[field] ?? {};
    const spec = typeof override === 'string' ? { label: override } : override;
    const label = typeof spec.label === 'string' ? spec.label : field;
    const bound = spec.summary || spec.links || spec.details?.length ? spec : null;
    for (const target of refs(item.record[field])) add(item.id, target, label, bound ? item.record : undefined, bound);
  }
  for (const item of items) for (const field of options.referenceFields ?? []) {
    for (const target of refs(item.record[field])) add(item.id, target, valueText(options.referenceLabels?.[field]));
  }

  const visibleEdges = [...edges.values()].filter((edge) => visible.has(edge.source) && visible.has(edge.target));
  // Parallel connections share a pair, so they are fanned out on either side of
  // the straight route. The reverse direction flips its offset, otherwise both
  // arrows would bow to the same side and read as one line.
  const pairs = new Map();
  for (const edge of visibleEdges) {
    const pair = [edge.source, edge.target].sort().join('\u0000');
    if (!pairs.has(pair)) pairs.set(pair, []);
    pairs.get(pair).push(edge);
  }
  const gap = 34;
  for (const group of pairs.values()) {
    group.sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target) || a.id.localeCompare(b.id));
    // Both directions of one pair already separate along the line, so they share
    // a label position near the first node; same-direction siblings stagger.
    const mirrored = new Set(group.map((edge) => `${edge.source}\u0000${edge.target}`)).size > 1;
    group.forEach((edge, index) => {
      const base = (index - (group.length - 1) / 2) * gap;
      const at = group.length === 1 ? .5 : mirrored ? .28 : .2 + (index * .6) / (group.length - 1);
      edge.parallel = { index, count: group.length, offset: (base * (edge.source <= edge.target ? 1 : -1)) || 0, label: at };
    });
  }
  return {
    items,
    groups: [...declaredGroups.values()].sort((a, b) => a.label.localeCompare(b.label)),
    edges: visibleEdges.map((edge) => ({
      ...edge,
      label: edge.labels.join(' / '),
      summary: edge.summaries.join('\n\n'),
      variant: edge.variant || classifyVariant(edge.labels.join(' ')),
    })),
    omitted: edges.size - visibleEdges.length,
    invalid: merged.invalid,
    partial: Object.values(data).some((set) => set?.truncated),
  };
}

export function reachable(edges, start, direction = 'down') {
  const nodes = new Set([start]);
  const links = new Set();
  if (!start || direction === 'off') return { nodes, links };
  const step = (edge, from, to) => {
    if (!nodes.has(from)) return false;
    links.add(edge.id);
    if (!nodes.has(to)) { nodes.add(to); return true; }
    return false;
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of edges) {
      const forward = direction !== 'up' && step(edge, edge.source, edge.target);
      const backward = direction !== 'down' && step(edge, edge.target, edge.source);
      changed = changed || forward || backward;
    }
  }
  return { nodes, links };
}

export function diagramMessages(options = {}) {
  const zh = String(options.locale ?? 'en').startsWith('zh');
  return zh ? {
    diagram: '架构图', legend: '图例', unrelated: '未在所选路径上',
    trace: '路径追踪', traceOff: '关闭', traceDown: '下游', traceUp: '上游',
    traceHint: '选中一个组件后高亮它的路径', reach: '个组件在同一条路径上',
    boundary: '边界', nodes: '个组件', links: '条连接', notInBoundary: '无边界',
  } : {
    diagram: 'Diagram', legend: 'Legend', unrelated: 'Outside the selected path',
    trace: 'Trace', traceOff: 'Off', traceDown: 'Downstream', traceUp: 'Upstream',
    traceHint: 'Select a component to light up its path', reach: 'components share the path',
    boundary: 'Boundary', nodes: 'components', links: 'connections', notInBoundary: 'No boundary',
  };
}
