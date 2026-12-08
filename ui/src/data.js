import { rows, display, isMissing } from '../../web/client.js';

export const valueText = (value, fallback = '') => value == null || isMissing(value) ? fallback
  : Array.isArray(value) ? value.map((entry) => valueText(entry)).filter(Boolean).join(' · ') : display(value);
export const refs = (value) => Array.isArray(value) ? value.flatMap(refs)
  : value && typeof value === 'object' && typeof value.$ref === 'string' ? [value.$ref] : [];
export const identity = (value) => typeof value === 'string' ? value : refs(value)[0] ?? null;
export function mergedRecords(data, aliases, idField = '$id') {
  const records = new Map();
  let invalid = 0;
  for (const alias of aliases) for (const row of rows(data[alias])) {
    const id = identity(row[idField]);
    if (!id) { invalid++; continue; }
    const record = { ...records.get(id)?.record };
    for (const [key, value] of Object.entries(row)) if (!isMissing(value) || !(key in record)) record[key] = value;
    records.set(id, { id, record });
  }
  return { records: [...records.values()], invalid };
}
function base(data, options, aliases) {
  const result = mergedRecords(data, aliases, options.idField);
  return { invalid: result.invalid, partial: Object.values(data).some((set) => set?.truncated),
    items: result.records.map(({ id, record }) => ({ id, record,
      label: valueText(record[options.labelField ?? 'label'], id),
      summary: valueText(record[options.summaryField ?? 'summary']),
      type: valueText(record.$type),
      group: valueText(record[options.groupField]), groupId: identity(record[options.groupField]),
      members: refs(record[options.selectionMembersField]),
    })) };
}
function recordDetails(record, options) {
  return (options.detailFields ?? []).map((field) => ({
    label: typeof field === 'string' ? field : field.label ?? field.field,
    raw: record[typeof field === 'string' ? field : field.field],
    value: valueText(record[typeof field === 'string' ? field : field.field]),
  })).filter((entry) => entry.value);
}
function recordLinks(record, options) {
  return (Array.isArray(record[options.linkField]) ? record[options.linkField] : [record[options.linkField]])
    .filter((url) => typeof url === 'string' && /^https?:\/\//i.test(url));
}
export function flowData(data, options = {}) {
  const model = base(data, options, options.nodeAliases ?? ['nodes']);
  model.items = model.items.map((item) => ({...item, details:recordDetails(item.record, options), links:recordLinks(item.record, options)}));
  const edges = new Map(), ids = new Set(model.items.map((item) => item.id));
  function add(source, target, label, record, bindings) {
    if (!source || !target) return;
    const key = JSON.stringify([source, target]);
    const edge = edges.get(key) ?? { id: key, source, target, labels: [], summaries: [], details: [], links: [], record: undefined };
    if (record && !edge.record) edge.record = record;
    if (label && !edge.labels.includes(label)) edge.labels.push(label);
    if (record) {
      const summary = valueText(record[bindings?.summary ?? options.edgeSummaryField ?? 'summary']);
      if (summary && !edge.summaries.includes(summary)) edge.summaries.push(summary);
      const fields = bindings?.details;
      const details = fields && !Array.isArray(fields)
        ? Object.entries(fields).map(([field, label]) => ({ field, label })) : fields;
      for (const detail of recordDetails(record,{detailFields:details ?? options.edgeDetailFields})) {
        if (!edge.details.some(other=>other.label===detail.label&&JSON.stringify(other.raw)===JSON.stringify(detail.raw))) edge.details.push(detail);
      }
      for (const url of recordLinks(record,{linkField:bindings?.links ?? options.edgeLinkField})) if (!edge.links.includes(url)) edge.links.push(url);
    }
    edges.set(key, edge);
  }
  for (const alias of options.edgeAliases ?? ['edges']) for (const record of rows(data[alias])) {
    add(identity(record[options.sourceField ?? '$source']), identity(record[options.targetField ?? '$target']),
      valueText(record[options.edgeLabelField ?? 'label']), record);
  }
  for (const item of model.items) for (const field of Array.isArray(options.relations) ? options.relations : []) {
    const override = options.relationOverrides?.[field] ?? {};
    const spec = typeof override === 'string' ? { label: override } : override;
    const label = typeof spec.label === 'string' ? spec.label : field;
    const bound = spec.summary || spec.links || spec.details?.length ? spec : null;
    for (const target of refs(item.record[field])) add(item.id, target, label, bound ? item.record : undefined, bound);
  }
  for (const item of model.items) for (const field of options.referenceFields ?? []) {
    for (const target of refs(item.record[field])) add(item.id, target, valueText(options.referenceLabels?.[field]));
  }
  const visible = [...edges.values()].filter((edge) => ids.has(edge.source) && ids.has(edge.target));
  return { ...model, edges: visible.map((edge) => ({ ...edge, label: edge.labels.join(' / '), summary: edge.summaries.join('\n\n') })), omitted: edges.size - visible.length };
}
export function timelineData(data, options = {}) {
  const model = base(data, options, options.itemAliases ?? ['items']);
  const compare = (a, b) => {
    const av = a.record[options.orderField], bv = b.record[options.orderField];
    const absent = (v) => v == null || isMissing(v);
    if (absent(av) || absent(bv)) return Number(absent(av)) - Number(absent(bv));
    return typeof av === 'number' && typeof bv === 'number' ? av - bv
      : valueText(av).localeCompare(valueText(bv), undefined, { numeric: true });
  };
  if (options.orderField) model.items.sort(compare);
  if (options.reverse) model.items.reverse();
  model.items = model.items.map((item) => ({ ...item,
    date: valueText(item.record[options.dateField ?? 'start']),
    end: valueText(item.record[options.endField ?? 'end']),
    links: (Array.isArray(item.record[options.linkField]) ? item.record[options.linkField] : [item.record[options.linkField]])
      .filter((url) => typeof url === 'string' && /^https?:\/\//i.test(url)),
    details: (options.detailFields ?? []).map((field) => ({
      label: typeof field === 'string' ? field : field.label ?? field.field,
      raw: item.record[typeof field === 'string' ? field : field.field],
      value: valueText(item.record[typeof field === 'string' ? field : field.field]),
    })).filter((entry) => entry.value),
  }));
  return model;
}
export const isSelected = (item, selection) => Boolean(selection?.id)
  && (item.id === selection.id || item.members.includes(selection.id) || item.groupId === selection.id);
export function messages(options = {}) {
  return String(options.locale ?? 'en').startsWith('zh') ? {
    search: '搜索当前视图', all: '全部分组', empty: '当前范围内没有匹配内容', clear: '清除选择',
    partial: '部分查询结果有截断', invalid: '条记录缺少身份，未展示', omitted: '条连线的端点未载入',
    count: '项', source: '查看原文依据', choose: '选择一个节点', flow: '流程', timeline: '时间线',
    connection: '连接', from: '起点', to: '终点', inspectConnection: '点击查看连接',
    reset: '重新布局', horizontal: '横向布局', vertical: '纵向布局', fit: '适应视图',
    arrange: '自动排列', resetPosition: '重置位置', clearCustomPosition: '清除自定义位置', customPosition: '自定义位置', automaticPosition: '自动位置', saving: '保存中…', unsaved: '位置未保存', retry: '重试',
    zoomIn: '放大', zoomOut: '缩小', minimap: '流程缩略图', details: '详情', close: '关闭详情', type: '类型',
    board: '看板', cards: '张卡片', noCards: '暂无卡片', noMatch: '当前范围没有匹配卡片',
    omittedCards: '张卡片未归类，未显示', status: '状态', progress: '进度', due: '截止',
    wipLimit: 'WIP 上限', overLimit: '超限', unmapped: '未归类', ruleInvalid: '状态规则无效',
    column: '列', rules: '规则', items: '项', lanes: '列', assignee: '负责人', priority: '优先级', tags: '标签',
    sort: '排序', sortOrder: '默认顺序', sortDue: '截止日期', sortProgress: '进度', sortLabel: '标题',
    allAssignees: '全部负责人', clearFilters: '清除筛选', clearSearch: '清除搜索',
    collapse: '折叠', expand: '展开',
    columnsMode: '状态列', swimlanesMode: '泳道', swimlanes: '泳道',
    ungrouped: '未分组', unassigned: '未指派',
    cardStack: '单列', cardGrid: '多列', cardLayout: '卡片排版',
  } : {
    search: 'Search this view', all: 'All groups', empty: 'No matching items in this scene', clear: 'Clear selection',
    partial: 'Some query results are truncated', invalid: 'records without identity omitted', omitted: 'links have unloaded endpoints',
    count: 'items', source: 'Read source', choose: 'Select a node', flow: 'Flow', timeline: 'Timeline',
    connection: 'Connection', from: 'From', to: 'To', inspectConnection: 'Click to inspect connection',
    reset: 'Reset layout', horizontal: 'Horizontal layout', vertical: 'Vertical layout', fit: 'Fit view',
    arrange: 'Auto-arrange', resetPosition: 'Reset position', clearCustomPosition: 'Clear custom position', customPosition: 'Custom position', automaticPosition: 'Automatic position', saving: 'Saving…', unsaved: 'Position not saved', retry: 'Retry',
    zoomIn: 'Zoom in', zoomOut: 'Zoom out', minimap: 'Flow minimap', details: 'Details', close: 'Close details', type: 'Type',
    board: 'Board', cards: 'cards', noCards: 'No cards', noMatch: 'No matching cards in this scene',
    omittedCards: 'cards without a column omitted', status: 'Status', progress: 'Progress', due: 'Due',
    wipLimit: 'WIP limit', overLimit: 'over limit', unmapped: 'Unmapped', ruleInvalid: 'Invalid status rule',
    column: 'Column', rules: 'Rules', items: 'items', lanes: 'columns', assignee: 'Owner', priority: 'Priority', tags: 'Tags',
    sort: 'Sort', sortOrder: 'Query order', sortDue: 'Due date', sortProgress: 'Progress', sortLabel: 'Title',
    allAssignees: 'All owners', clearFilters: 'Clear filters', clearSearch: 'Clear search',
    collapse: 'Collapse', expand: 'Expand',
    columnsMode: 'Columns', swimlanesMode: 'Swimlanes', swimlanes: 'swimlanes',
    ungrouped: 'Ungrouped', unassigned: 'Unassigned',
    cardStack: 'List', cardGrid: 'Grid', cardLayout: 'Card layout',
  };
}

export function recordData(data, options) {
  return base(data, options, ['records']);
}
