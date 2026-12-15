import { rows, isMissing } from '../../web/client.js';
import { valueText, refs, identity, mergedRecords } from './data.js';

export const NODE_PALETTE = [
  '#345b65', '#c26d4a', '#b58428', '#4b7b63',
  '#526785', '#b5566c', '#7c5a8a', '#4a5fa8',
  '#9c6b3b', '#c45b4f', '#5c7c47', '#3b7ea1',
  '#8c5a44', '#8e5a7c', '#2e7d74', '#a84448',
];

export const SEMANTIC_CATEGORIES = [
  {
    id: 'romance',
    color: '#e14d86',
    en: 'Romance',
    zh: '情感',
    keywords: ['love', 'lover', 'romance', 'romantic', 'crush', 'spouse', 'married', 'wife', 'husband', 'partner', 'dating', 'fiance', 'fiancé', 'ex', '爱', '恋', '妻', '夫', '婚', '伴侣', '情'],
  },
  {
    id: 'hostility',
    color: '#dc3d3d',
    en: 'Hostility',
    zh: '敌对',
    keywords: ['enemy', 'hate', 'hostile', 'nemesis', 'kill', 'killer', 'betray', 'traitor', 'war', 'fight', 'murder', 'oppose', '敌', '仇', '恨', '杀', '背叛', '宿敌', '对抗', '战'],
  },
  {
    id: 'family',
    color: '#1f9d68',
    en: 'Family',
    zh: '家族 / 结义',
    keywords: ['family', 'parent', 'mother', 'father', 'mom', 'dad', 'son', 'daughter', 'child', 'brother', 'sister', 'sibling', 'twin', 'cousin', 'uncle', 'aunt', 'kin', 'blood', '结拜', '义', '兄', '弟', '姐', '妹', '父', '母', '子', '女', '亲', '族'],
  },
  {
    id: 'friendship',
    color: '#3478d6',
    en: 'Friendship',
    zh: '友谊',
    keywords: ['friend', 'buddy', 'pal', 'companion', 'comrade', 'confidant', 'close', 'trust', '友', '挚友', '伙伴', '同伴', '知己', '交好', '相交'],
  },
  {
    id: 'hierarchy',
    color: '#7c53cc',
    en: 'Hierarchy',
    zh: '上下级 / 师徒',
    keywords: ['boss', 'manager', 'mentor', 'teacher', 'master', 'student', 'apprentice', 'leader', 'king', 'lord', 'servant', 'vassal', 'reports', 'command', 'serve', '君', '臣', '师', '徒', '主', '仆', '上级', '下属', '统领', '效忠', '辅佐', '部下', '主公'],
  },
  {
    id: 'alliance',
    color: '#178a88',
    en: 'Alliance',
    zh: '同盟 / 协作',
    keywords: ['ally', 'alliance', 'team', 'guild', 'faction', 'colleague', 'coworker', 'member', 'cooperate', 'pact', '盟', '联', '同盟', '合作', '共事', '成员', '阵营'],
  },
  {
    id: 'rivalry',
    color: '#e07424',
    en: 'Rivalry',
    zh: '竞争 / 猜忌',
    keywords: ['rival', 'compete', 'competitor', 'jealous', 'tension', 'distrust', 'suspect', 'feud', '竞争', '对手', '猜忌', '嫉妒', '防备'],
  },
  {
    id: 'neutral',
    color: '#64748b',
    en: 'Other',
    zh: '其他',
    keywords: [],
  },
];

const CATEGORY_MAP = new Map(SEMANTIC_CATEGORIES.map((c) => [c.id, c]));

export function hashString(value) {
  let hash = 2166136261;
  for (const ch of String(value)) hash = Math.imul(hash ^ ch.codePointAt(0), 16777619);
  return hash >>> 0;
}

export function paletteColor(key) {
  return NODE_PALETTE[hashString(key) % NODE_PALETTE.length];
}

export function safeColor(value) {
  const text = valueText(value).trim();
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(text) ? text : null;
}

export function safeImageUrl(value) {
  const text = valueText(value).trim();
  if (!text) return null;
  if (/^(https?:\/\/|\/|data:image\/(png|jpeg|jpg|webp|gif);base64,)/i.test(text)) return text;
  return null;
}

export function initialsFor(label) {
  const clean = String(label ?? '').trim();
  if (!clean) return '?';
  // CJK characters: take up to 2 characters
  if (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(clean)) {
    const chars = Array.from(clean.replace(/\s+/g, ''));
    return chars.length <= 2 ? chars.join('') : chars.slice(0, 2).join('');
  }
  const parts = clean.split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

export function classifyRelation(label, customRules = {}) {
  const raw = String(label ?? '').trim();
  if (raw && customRules[raw]) {
    return { category: 'custom', color: customRules[raw], label: raw };
  }
  const lower = raw.toLowerCase();
  if (lower) {
    for (const [ruleKey, ruleColor] of Object.entries(customRules)) {
      if (ruleKey && ruleKey.toLowerCase() === lower) {
        return { category: 'custom', color: ruleColor, label: raw };
      }
    }
    for (const cat of SEMANTIC_CATEGORIES) {
      if (cat.keywords.some((kw) => lower.includes(kw))) {
        return { category: cat.id, color: cat.color, label: raw };
      }
    }
  }
  const fallback = CATEGORY_MAP.get('neutral');
  return { category: fallback.id, color: fallback.color, label: raw };
}

function recordDetails(record, options) {
  return (options.detailFields ?? []).map((field) => {
    const key = typeof field === 'string' ? field : field.field;
    return {
      label: typeof field === 'string' ? field : field.label ?? field.field,
      raw: record[key],
      value: valueText(record[key]),
    };
  }).filter((entry) => entry.value);
}

function recordLinks(record, options) {
  const raw = record[options.linkField];
  return (Array.isArray(raw) ? raw : [raw])
    .filter((url) => typeof url === 'string' && /^https?:\/\//i.test(url));
}

function parseTags(value) {
  if (value == null || isMissing(value)) return [];
  if (Array.isArray(value)) return value.flatMap(parseTags);
  const text = valueText(value).trim();
  return text ? text.split(/[,，;；]/).map((s) => s.trim()).filter(Boolean) : [];
}

function pickField(record, explicit, fallbacks = []) {
  if (explicit && record[explicit] != null && !isMissing(record[explicit])) return record[explicit];
  for (const name of fallbacks) {
    if (record[name] != null && !isMissing(record[name])) return record[name];
  }
  return undefined;
}

export function relationMapData(data = {}, options = {}) {
  const nodeAliases = options.nodeAliases ?? ['nodes'];
  const edgeAliases = options.edgeAliases ?? ['edges'];
  const groupAliases = options.groupAliases ?? ['groups'];
  const customRules = options.colorRules && typeof options.colorRules === 'object' ? options.colorRules : {};

  const { records, invalid } = mergedRecords(data, nodeAliases, options.idField);

  // Collect explicit groups first so we can map member -> group
  const groupMap = new Map();
  const memberToGroups = new Map();
  for (const alias of groupAliases) {
    for (const record of rows(data[alias])) {
      const id = identity(record.$id);
      if (!id) continue;
      const label = valueText(pickField(record, options.groupLabelField, ['label', '名称', 'name']), id);
      const summary = valueText(pickField(record, options.groupSummaryField, ['summary', '简介', 'description']));
      const color = safeColor(record[options.groupColorField ?? 'color']) ?? paletteColor(`group:${id}`);
      const members = Array.isArray(record.$members) ? record.$members.map(identity).filter(Boolean) : [];
      groupMap.set(id, { id, label, summary, color, members: new Set(members), explicit: true, record });
      for (const m of members) {
        if (!memberToGroups.has(m)) memberToGroups.set(m, []);
        memberToGroups.get(m).push(id);
      }
    }
  }

  // Build normalized character nodes
  const items = records.map(({ id, record }) => {
    const label = valueText(pickField(record, options.labelField, ['label', '名称', 'name']), id);
    const subtitle = valueText(pickField(record, options.subtitleField, ['subtitle', '字', 'role', '身份', 'title', '称号']));
    const summary = valueText(pickField(record, options.summaryField, ['summary', '简介', 'description', 'bio']));
    const rawGroup = options.groupField ? record[options.groupField] : pickField(record, null, ['group', '阵营', 'faction']);
    const groupId = identity(rawGroup) ?? memberToGroups.get(id)?.[0] ?? null;
    const groupLabel = valueText(rawGroup) || (groupId ? groupMap.get(groupId)?.label ?? groupId : '');
    const tags = [...new Set(parseTags(pickField(record, options.tagField, ['tags', '标签'])))];
    const avatar = safeImageUrl(pickField(record, options.avatarField, ['avatar', 'image', '头像']));
    const explicitColor = safeColor(record[options.colorField ?? 'color']);

    // Register implicit group if groupLabel exists and isn't already in groupMap
    const resolvedGroupId = groupId || (groupLabel ? `group:${groupLabel}` : null);
    if (resolvedGroupId) {
      if (!groupMap.has(resolvedGroupId)) {
        groupMap.set(resolvedGroupId, {
          id: resolvedGroupId,
          label: groupLabel || resolvedGroupId,
          summary: '',
          color: paletteColor(`group:${resolvedGroupId}`),
          members: new Set(),
          explicit: false,
          record: null,
        });
      }
      groupMap.get(resolvedGroupId).members.add(id);
    }

    const groupColor = resolvedGroupId ? groupMap.get(resolvedGroupId)?.color : null;
    const color = explicitColor ?? groupColor ?? paletteColor(id);

    return {
      id,
      record,
      label,
      subtitle,
      summary,
      type: valueText(record.$type),
      group: groupLabel,
      groupId: resolvedGroupId,
      groups: [...new Set([
        ...(resolvedGroupId ? [resolvedGroupId] : []),
        ...(memberToGroups.get(id) ?? []),
      ])],
      tags,
      avatar,
      color,
      initials: initialsFor(label),
      members: refs(record[options.selectionMembersField]),
      details: recordDetails(record, options),
      links: recordLinks(record, options),
    };
  });

  const ids = new Set(items.map((item) => item.id));

  // Build edges from edges dataset + declared relations + referenceFields
  const rawEdges = new Map();
  function addEdge(source, target, label, record, bindings) {
    if (!source || !target || source === target) return;
    const cleanLabel = String(label ?? '').trim();
    const key = JSON.stringify([source, target, cleanLabel]);
    const entry = rawEdges.get(key) ?? {
      source,
      target,
      label: cleanLabel,
      mutual: false,
      color: null,
      summaries: [],
      details: [],
      links: [],
    };
    if (record) {
      if (record.mutual === true || record.双向 === true) entry.mutual = true;
      const edgeColor = safeColor(record[options.edgeColorField ?? 'color']);
      if (edgeColor) entry.color = edgeColor;
      const summary = valueText(record[bindings?.summary ?? options.edgeSummaryField ?? 'summary']);
      if (summary && !entry.summaries.includes(summary)) entry.summaries.push(summary);
      const fields = bindings?.details;
      const detailSpec = fields && !Array.isArray(fields)
        ? Object.entries(fields).map(([field, lbl]) => ({ field, label: lbl }))
        : fields;
      for (const detail of recordDetails(record, { detailFields: detailSpec ?? options.edgeDetailFields })) {
        if (!entry.details.some((other) => other.label === detail.label && JSON.stringify(other.raw) === JSON.stringify(detail.raw))) {
          entry.details.push(detail);
        }
      }
      for (const url of recordLinks(record, { linkField: bindings?.links ?? options.edgeLinkField })) {
        if (!entry.links.includes(url)) entry.links.push(url);
      }
    }
    rawEdges.set(key, entry);
  }

  for (const alias of edgeAliases) {
    for (const record of rows(data[alias])) {
      const source = identity(record[options.sourceField ?? '$source']);
      const target = identity(record[options.targetField ?? '$target']);
      const rawLabel = pickField(record, options.edgeLabelField, ['label', '身份', '语义类型', 'type', 'relation']);
      if (Array.isArray(rawLabel)) {
        for (const entry of rawLabel) addEdge(source, target, valueText(entry), record);
      } else {
        addEdge(source, target, valueText(rawLabel), record);
      }
    }
  }

  for (const item of items) {
    for (const field of Array.isArray(options.relations) ? options.relations : []) {
      const override = options.relationOverrides?.[field] ?? {};
      const spec = typeof override === 'string' ? { label: override } : override;
      const label = typeof spec.label === 'string' ? spec.label : field;
      const bound = spec.summary || spec.links || spec.details?.length ? spec : null;
      for (const target of refs(item.record[field])) {
        addEdge(item.id, target, label, bound ? item.record : undefined, bound);
      }
    }
    for (const field of options.referenceFields ?? []) {
      for (const target of refs(item.record[field])) {
        addEdge(item.id, target, valueText(options.referenceLabels?.[field], field));
      }
    }
  }

  // Merge reciprocal edges with the same label into mutual <-> edges
  const mergedEdges = [];
  const consumed = new Set();
  for (const [key, entry] of rawEdges.entries()) {
    if (consumed.has(key)) continue;
    const reverseKey = JSON.stringify([entry.target, entry.source, entry.label]);
    const reverse = rawEdges.get(reverseKey);
    if (reverse && reverseKey !== key) {
      consumed.add(reverseKey);
      mergedEdges.push({
        ...entry,
        mutual: true,
        color: entry.color ?? reverse.color,
        summaries: [...new Set([...entry.summaries, ...reverse.summaries])],
        details: [...entry.details, ...reverse.details.filter((d) => !entry.details.some((e) => e.label === d.label && e.value === d.value))],
        links: [...new Set([...entry.links, ...reverse.links])],
      });
    } else {
      mergedEdges.push(entry);
    }
    consumed.add(key);
  }

  const visibleRaw = mergedEdges.filter((edge) => ids.has(edge.source) && ids.has(edge.target));
  const omitted = mergedEdges.length - visibleRaw.length;

  // Group edges by unordered endpoint pair for multi-edge curving
  const pairBuckets = new Map();
  for (const edge of visibleRaw) {
    const pairKey = edge.source < edge.target ? `${edge.source}\0${edge.target}` : `${edge.target}\0${edge.source}`;
    if (!pairBuckets.has(pairKey)) pairBuckets.set(pairKey, []);
    pairBuckets.get(pairKey).push(edge);
  }

  const edges = [];
  for (const [pairKey, bucket] of pairBuckets.entries()) {
    bucket.forEach((edge, index) => {
      const semantic = classifyRelation(edge.label, customRules);
      edges.push({
        id: JSON.stringify([edge.source, edge.target, edge.label, index]),
        pairKey,
        pairIndex: index,
        pairCount: bucket.length,
        source: edge.source,
        target: edge.target,
        label: edge.label,
        mutual: edge.mutual,
        category: edge.color ? 'custom' : semantic.category,
        color: edge.color ?? semantic.color,
        summary: edge.summaries.join('\n\n'),
        details: edge.details,
        links: edge.links,
      });
    });
  }

  // Finalize groups with only loaded members
  const groups = [...groupMap.values()]
    .map((g) => ({
      ...g,
      members: [...g.members].filter((m) => ids.has(m)),
    }))
    .filter((g) => g.members.length > 0);

  // Collect all unique tags across items
  const tagCounts = new Map();
  for (const item of items) {
    for (const tag of item.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
  }
  const tags = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => ({ name, count }));

  return {
    invalid,
    partial: Object.values(data).some((set) => set?.truncated),
    items,
    edges,
    groups,
    tags,
    omitted,
  };
}

export function formatCastList(model, title = '', zh = false) {
  const lines = [];
  if (title) {
    lines.push(`# ${title}`, '');
  }
  const byGroup = new Map();
  const ungrouped = [];
  for (const item of model.items) {
    if (item.group) {
      if (!byGroup.has(item.group)) byGroup.set(item.group, []);
      byGroup.get(item.group).push(item);
    } else {
      ungrouped.push(item);
    }
  }
  const formatNode = (item) => {
    const parts = [`- ${item.label}`];
    if (item.subtitle) parts.push(`| ${item.subtitle}`);
    if (item.tags.length) parts.push(item.tags.map((t) => `#${t}`).join(' '));
    return parts.join(' ');
  };
  for (const [groupName, members] of byGroup.entries()) {
    lines.push(`## ${groupName}`);
    for (const item of members) lines.push(formatNode(item));
    lines.push('');
  }
  if (ungrouped.length) {
    if (byGroup.size) lines.push(zh ? '## 其他' : '## Other');
    for (const item of ungrouped) lines.push(formatNode(item));
    lines.push('');
  }
  const nodeMap = new Map(model.items.map((item) => [item.id, item]));
  for (const edge of model.edges) {
    const src = nodeMap.get(edge.source)?.label ?? edge.source;
    const tgt = nodeMap.get(edge.target)?.label ?? edge.target;
    const arrow = edge.mutual ? '<->' : '->';
    lines.push(edge.label ? `${src} ${arrow} ${tgt} : ${edge.label}` : `${src} ${arrow} ${tgt}`);
  }
  return lines.join('\n').trim() + '\n';
}
