// Field values reuse CEP syntax, keeping references and literal maps distinct.
export function valueType(value) {
  return value === null ? 'null' : Array.isArray(value) ? 'list' :
    typeof value === 'object' ? value.$ref ? 'reference' : 'map' :
    typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'text';
}
function atom(value, forceMap = false) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (!forceMap && value.$ref && Object.keys(value).length === 1) return '@'+value.$ref;
  if (Array.isArray(value)) {
    const values = value.map(item => atom(item));
    if (values.every(item => item != null)) return '['+values.join(', ')+']';
    return null;
  }
  if (!Object.keys(value).length) return '{}';
  return null;
}
function lines(value, depth = 0) {
  const scalar = atom(value);
  if (scalar != null) return scalar;
  if (Array.isArray(value)) return '\n'+value.map(item => '  '.repeat(depth+1)+'- '+lines(item,depth+1)).join('\n');
  const contents = value.$map ?? value;
  if (!Object.keys(contents).length) return '{}';
  return '\n'+Object.entries(contents).map(([key,item]) => '  '.repeat(depth+1)+JSON.stringify(key)+': '+lines(item,depth+1)).join('\n');
}
export function editValue(value) {
  const type = valueType(value);
  if (type === 'text') return value;
  if (type === 'reference') return '@'+value.$ref;
  return lines(value).replace(/^\n/, '').replace(/^  /gm, '');
}
export function fieldUpdate(record, source, field, type, value) {
  let encoded;
  if (type === 'auto') {
    const text = value.trim();
    if (/^-(?:\s|$)/.test(text) || /^(?:"(?:[^"\\]|\\.)*"|[^\s:"]+)\s*:(?:\s|$)/.test(text)) encoded = '\n'+text.split('\n').map(line => '      '+line).join('\n');
    else if (/^(?:"|@|\[)/.test(text) || ['true','false','null','{}'].includes(text) ||
        /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text)) encoded = text;
    else encoded = JSON.stringify(value);
  }
  else if (type === 'text') encoded = JSON.stringify(value);
  else if (type === 'reference') encoded = '@'+value.trim().replace(/^@/, '');
  else if (type === 'number') {
    if (!value.trim() || !Number.isFinite(Number(value))) throw new Error('INVALID_NUMBER');
    encoded = JSON.stringify(Number(value));
  } else if (type === 'boolean') encoded = value === 'true' ? 'true' : 'false';
  else if (type === 'null') encoded = 'null';
  else {
    const text = value.trim();
    if (type === 'list' && text && !text.startsWith('[') && !/^-(?:\s|$)/.test(text)) throw new Error('INVALID_LIST');
    if (type === 'map' && (text.startsWith('[') || /^-(?:\s|$)/.test(text))) throw new Error('INVALID_MAP');
    if (type === 'list' && text.startsWith('[') || type === 'map' && text === '{}') encoded = text;
    else encoded = '\n'+text.split('\n').map(line => '      '+line).join('\n');
    if (!text) throw new Error('EMPTY_VALUE');
  }
  return updateHeader(record,source)+`  set:\n    ${JSON.stringify(field)}: ${encoded}\n`;
}
function updateHeader(record, source) {
  const target = record.kind === 'edge'
    ? `\n    source: ${JSON.stringify(record.source)}\n    target: ${JSON.stringify(record.target)}`
    : ' '+JSON.stringify(record.id);
  return `Request Change\n  target:${target}\n  source: ${JSON.stringify(source.path)}\n  declarationLine: ${source.line}\n  expectedSourceHash: ${JSON.stringify(source.sourceHash)}\n`;
}
export function fieldRemoval(record, source, field) {
  return updateHeader(record,source)+`  unset: [${JSON.stringify(field)}]\n`;
}
export function fieldSources(record, field) {
  const definitions = record.definitions ?? record.sources;
  if (field == null) return definitions;
  const origins = record.origins[field] ?? [];
  return definitions.filter(source => origins.some(origin => {
    if (origin.path !== source.path || origin.line < source.line) return false;
    return !definitions.some(other => other.path === source.path && other.line > source.line && other.line <= origin.line);
  }));
}
export function preferredFieldSource(record, sources, preferredPath = '') {
  const definitions = record.definitions ?? record.sources;
  const byPath = new Map(), counts = new Map();
  const key = source => source.path+'\0'+source.line;
  for (const source of definitions) {
    if (!byPath.has(source.path)) byPath.set(source.path,[]);
    byPath.get(source.path).push(source);
  }
  for (const entries of byPath.values()) entries.sort((a,b) => a.line-b.line);
  for (const origins of Object.values(record.origins ?? {})) {
    const owners = new Set();
    for (const origin of origins) {
      let owner;
      for (const source of byPath.get(origin.path) ?? []) {
        if (source.line > origin.line) break;
        owner = source;
      }
      if (owner) owners.add(key(owner));
    }
    for (const owner of owners) counts.set(owner,(counts.get(owner) ?? 0)+1);
  }
  const scoped = sources.some(source => source.path === preferredPath);
  let best = -1;
  for (let index=0; index<sources.length; index++) {
    const source = sources[index];
    if (scoped && source.path !== preferredPath) continue;
    const previous = sources[best], score = counts.get(key(source)) ?? 0;
    const previousScore = previous ? counts.get(key(previous)) ?? 0 : -1;
    if (!previous || score > previousScore || score === previousScore &&
        (source.path < previous.path || source.path === previous.path && source.line < previous.line)) best = index;
  }
  return best;
}
