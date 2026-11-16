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
  if (type === 'text') encoded = JSON.stringify(value);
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
  const target = record.kind === 'edge'
    ? `\n    source: ${JSON.stringify(record.source)}\n    target: ${JSON.stringify(record.target)}`
    : ' '+JSON.stringify(record.id);
  return `Request Change\n  target:${target}\n  source: ${JSON.stringify(source.path)}\n  declarationLine: ${source.line}\n  expectedSourceHash: ${JSON.stringify(source.sourceHash)}\n  set:\n    ${JSON.stringify(field)}: ${encoded}\n`;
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
