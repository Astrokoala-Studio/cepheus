import { userTheme, themeOptions, selectTheme, themeChange, readPreferences, savePreference, preferenceKey } from './theme.js';
import {cover, flowCover} from './view-covers.js';
import {presets as PRESET_META} from './view-catalog.js';
import {valueType, editValue, fieldUpdate, fieldRemoval, fieldSources, preferredFieldSource} from './field-editor.js';
import {createViewContext} from './client.js';
import {mountNav, localeChange} from './nav.js';
const nav = mountNav();
const app = document.querySelector('.model-browser');
const navigation = new URLSearchParams(location.search);
const project = navigation.get('p') ?? navigation.get('project') ?? '.';
const viewContext = createViewContext({project,root:app});
// Breaking view schemas need separate namespaces: stale open tabs must never
// normalize and overwrite a newer client's relation definitions.
const legacyStorageKey = `cepheus.browser:${project}`;
const storageKey = `cepheus.browser.v2:${project}`;
const readSaved = (key) => { try { return JSON.parse(localStorage.getItem(key)) ?? {}; } catch { return {}; } };
const versionedSaved = readSaved(storageKey);
const saved = versionedSaved.version === 2 ? versionedSaved : readSaved(legacyStorageKey), preferences = readPreferences();
const state = {
  mode: saved.mode === 'schema' ? 'schema' : 'items',
  kind: ['all','object','edge','group'].includes(saved.kind) ? saved.kind : 'all',
  type: typeof saved.type === 'string' ? saved.type : '', source: typeof saved.source === 'string' ? saved.source : '',
  view: location.pathname === '/views' || navigation.get('view') === 'presentations' ? 'presentations' : 'model',
  q: '', page: 0, key: '', field: '', focusField: '', locateRecord: '', hasField: '', related: null, detail: 'properties',
  locale: ['zh','en'].includes(preferences.locale) ? preferences.locale : navigator.language.startsWith('zh') ? 'zh' : 'en',
};
if (navigation.has('type')) {state.type = navigation.get('type');state.kind = 'object';state.source = '';}
if (['items','schema'].includes(navigation.get('mode'))) state.mode = navigation.get('mode');
if (['all','object','edge','group'].includes(navigation.get('kind'))) state.kind = navigation.get('kind');
const OTHER_PRESET = {zh:'未识别',en:'Other'};

let data = null, error = '', controller, generation = 0, debounce, polling = false;
let presentationCatalog = null, presentations = [], presentationError = '', presentationSignature = '', presentationRequest = null, presentationQuery = '';
let searchComposing = false;
let moreController, loadingMore = false, moreError = '', infiniteObserver;
const l = (en, zh) => state.locale === 'zh' ? zh : en;
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = (value) => new Intl.NumberFormat(state.locale === 'zh' ? 'zh-CN' : 'en', {maximumSignificantDigits: 6}).format(value);
const percent = (value) => new Intl.NumberFormat(state.locale === 'zh' ? 'zh-CN' : 'en', {maximumFractionDigits:1}).format(value * 100) + '%';
const filename = (path) => path.replaceAll('\\','/').split('/').at(-1);
const label = (record) => record.kind === 'edge' ? `${record.source} → ${record.target}` : record.id;
const kindName = (kind) => kind === 'edge' ? l('Relations','关系') : kind === 'group' ? l('Groups','群体') : l('All items','全部条目');
const pathLabel = (path) => Array.isArray(path) ? path.join('.') : viewSettings().relations?.find(rule => rule.id === path?.relation)?.name ?? path?.relation ?? '';
const pathKey = (path) => JSON.stringify(path);
const fieldPath = field => field.relation ? {relation:field.relation} : field.property;
const sortField = field => field.relation ? {relation:field.relation} : {property:field.property};
const validPath = path => Array.isArray(path) && path.length > 0 && path.length <= 32 && path.every(part => typeof part === 'string' && part.length > 0);
const validRelationRef = ref => ref && !Array.isArray(ref) && Object.keys(ref).length === 1 && typeof ref.relation === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(ref.relation);
const validSort = sort => sort && [1,-1].includes(sort.direction) && sort.field && Object.keys(sort.field).length === 1 && (validPath(sort.field.property) || validRelationRef(sort.field) || ['identity','type','summary'].includes(sort.field.meta)) && JSON.stringify(sort).length <= 4096;
const validRule = rule => rule && typeof rule.id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(rule.id) && typeof rule.name === 'string' && rule.name.trim().length > 0 && rule.name.length <= 80 && typeof rule.targetType === 'string' && rule.targetType.length > 0 && rule.targetType.length <= 160 && validPath(rule.property) && ['list','count'].includes(rule.display);
// An additive, one-shot relation link can restore a rule lost by an older tab.
// It never replaces unrelated columns or settings, and is removed from the URL.
let linkedRelation = null;
try {
  const raw = navigation.get('addRelation');
  if (raw && raw.length <= 16384) { const rule = JSON.parse(raw); if (validRule(rule)) linkedRelation = {id:rule.id,name:rule.name,targetType:rule.targetType,property:rule.property,display:rule.display}; }
} catch { /* Ignore invalid view-link metadata. */ }
function normalizedViews(raw) {
  const result = Object.create(null);
  if (!raw || typeof raw !== 'object') return result;
  for (const [key,view] of Object.entries(raw)) {
    if (!view || typeof view !== 'object') continue;
    const rules = Array.isArray(view.relations) ? [...new Map(view.relations.filter(validRule).slice(0,16).map(rule => [rule.id,rule])).values()] : [];
    const ids = new Set(rules.map(rule => rule.id));
    const fields = Array.isArray(view.columns) && view.columns.length <= 64 && view.columns.every(path => validPath(path) || validRelationRef(path)) && JSON.stringify(view.columns).length <= 8192 ? [...new Map(view.columns.filter(path => !path.relation || ids.has(path.relation)).map(path => [pathKey(path),path])).values()] : null;
    result[key] = {...(fields !== null ? {columns:fields} : {}),...(validSort(view.sort) && (!view.sort.field.relation || ids.has(view.sort.field.relation)) ? {sort:view.sort} : {}),...(rules.length ? {relations:rules} : {})};
  }
  return result;
}
const views = normalizedViews(saved.views);
const viewKey = () => JSON.stringify([state.kind,state.type]);
const viewSettings = () => views[viewKey()] ?? {};
const visiblePaths = () => viewSettings().columns ?? (data?.tableColumns ?? data?.columns ?? []).map(fieldPath);
const sortSettings = () => viewSettings().sort ?? null;
let pendingColumnFocus = null, draggedColumn = null;
let relationEditor = null, relationRequest = 0;
let fieldEditor = null, saveNotice = '', pendingFieldFocus = false, lastFieldDeletion = null;
const selectedField = () => (data?.fields ?? []).find(field => pathKey(fieldPath(field)) === state.field) ?? data?.fields?.[0];
function remember(changedView) {
  const url = new URL(location.href);
  url.pathname = state.view === 'presentations' ? '/views' : '/';
  url.searchParams.delete('addRelation');
  url.searchParams.delete('view');
  if (project === '.') { url.searchParams.delete('project'); url.searchParams.delete('p'); }
  for (const [key,value] of Object.entries({type:state.type,kind:state.kind === 'all' ? '' : state.kind,mode:state.mode === 'items' ? '' : state.mode})) {
    if (value) url.searchParams.set(key,value); else url.searchParams.delete(key);
  }
  history.replaceState(null,'',url);
  try {
    const stored = readSaved(storageKey);
    const latest = normalizedViews(stored.version === 2 ? stored.views : views);
    if (changedView != null) { if (Object.hasOwn(views,changedView)) latest[changedView] = views[changedView]; else delete latest[changedView]; }
    localStorage.setItem(storageKey, JSON.stringify({version:2,mode:state.mode, kind:state.kind, type:state.type, source:state.source, views:latest}));
    if (changedView != null) { Object.keys(views).forEach(key => delete views[key]); Object.assign(views,latest); }
  } catch { /* Storage can be unavailable in embedded/private contexts. */ }
}
function applyTheme() {
  const { choice, scheme } = userTheme();
  app.dataset.theme = choice;
  app.dataset.resolvedTheme = scheme;
  const select = app.querySelector('[data-preference="theme"]');
  if (select) select.value = choice;
}
function valueHtml(value) {
  if (value?.$missing === true) return `<span class="mb-missing" aria-label="${l('Missing','缺失')}">—</span>`;
  if (value === null) return '<span class="mb-shape">null</span>';
  if (Array.isArray(value)) return value.length ? `<span class="mb-value-list">${value.map(valueHtml).join(' · ')}</span>` : '<span class="mb-shape">[]</span>';
  if (value && typeof value === 'object') {
    if (value.$ref) return `<button type="button" class="mb-ref" data-cepheus-ref="${esc(value.$ref)}" data-action="reference" data-id="${esc(value.$ref)}">@${esc(value.$ref)}</button>`;
    if (value.$map) return `<span class="mb-file-value">{${Object.entries(value.$map).map(([key,item]) => `${esc(key)}: ${valueHtml(item)}`).join(', ')}}</span>`;
    return `<span class="mb-file-value">${esc(JSON.stringify(value.$map ?? value))}</span>`;
  }
  return `<span>${esc(typeof value === 'number' ? num(value) : value)}</span>`;
}
function shapes(field) {
  if (field.relation) return field.rule.display === 'count' ? 'number' : 'reference[]';
  if (field.shape === 'unknown') return 'unknown';
  return Object.keys(field.valueKinds).filter(kind => kind !== 'null').map(kind => kind === 'list' ? `${Object.keys(field.list?.itemKinds ?? {}).join(' | ') || 'value'}[]` : kind).join(' | ') || 'null';
}
function sortButton(field, text, className = 'mb-column-title') {
  const active = sortSettings(), selected = active && JSON.stringify(active.field) === JSON.stringify(field);
  return `<button type="button" class="${className}" data-action="sort" data-sort="${esc(JSON.stringify(field))}" aria-label="${esc(l('Sort by ','排序：') + text)}" title="${esc((field.relation ? l('By related count: ','按关联数量：') : '') + l('Ascending → descending → default','升序 → 降序 → 默认'))}">${esc(text)}<span class="mb-sort-indicator" aria-hidden="true">${selected ? active.direction === 1 ? ' ↑' : ' ↓' : ' ↕'}</span></button>`;
}
function sortAria(field) {
  const active = sortSettings();
  return active && JSON.stringify(active.field) === JSON.stringify(field) ? ` aria-sort="${active.direction === 1 ? 'ascending' : 'descending'}"` : '';
}
function chooseColumns(paths, focus) {
  const current = viewSettings();
  const next = {...current,columns:paths};
  if (next.sort?.field.property && !paths.some(path => pathKey(path) === pathKey(next.sort.field.property)) || next.sort?.field.meta && next.sort.field.meta !== 'identity') delete next.sort;
  if (next.sort?.field.relation && !paths.some(path => path.relation === next.sort.field.relation)) delete next.sort;
  views[viewKey()] = next; remember(viewKey()); state.page = 0;
  pendingColumnFocus = focus; state.focusField = focus ?? ''; if (focus) state.field = focus; load();
}
function moveColumn(key, direction) {
  const paths = visiblePaths().slice(), index = paths.findIndex(path => pathKey(path) === key), next = index + direction;
  if (index < 0 || next < 0 || next >= paths.length) return;
  [paths[index],paths[next]] = [paths[next],paths[index]]; chooseColumns(paths,key);
}
async function openRelationEditor(id) {
  const existing = viewSettings().relations?.find(rule => rule.id === id);
  relationEditor = {id:existing?.id ?? 'rel_'+crypto.randomUUID(),name:existing?.name ?? '',targetType:existing?.targetType ?? '',property:existing?.property ?? [],display:existing?.display ?? 'list',editing:!!existing,loading:true,error:'',types:[],fields:[],sourceType:state.type};
  render(); await loadRelationOptions();
}
async function loadRelationOptions() {
  const draft = relationEditor, sequence = ++relationRequest; if (!draft) return;
  draft.loading = true; draft.error = ''; render();
  try {
    const options = await request({mode:'relation-options',type:draft.sourceType,...(draft.targetType ? {targetType:draft.targetType} : {})});
    if (sequence !== relationRequest || relationEditor !== draft) return;
    draft.types = options.types; draft.fields = options.fields; draft.targetType = options.targetType ?? '';
    if (!draft.name || draft.name === draft.autoName) { draft.name = l('Related ','相关')+draft.targetType; draft.autoName = draft.name; }
    if (!draft.fields.some(field => pathKey(field.property) === pathKey(draft.property))) draft.property = draft.fields[0]?.property ?? [];
  } catch (reason) { if (sequence === relationRequest && relationEditor === draft) draft.error = reason.message; }
  if (sequence === relationRequest && relationEditor === draft) { draft.loading = false; render(); }
}
function closeRelationEditor() { relationEditor = null; relationRequest++; render(); }
function relationDialog() {
  const draft = relationEditor; if (!draft) return '';
  const valid = validRule(draft) && !draft.loading;
  return `<dialog class="mb-relation-dialog" aria-labelledby="mb-relation-title"><form data-relation-form><h3 id="mb-relation-title">${draft.editing ? l('Edit relation field','编辑关联字段') : l('Add relation field','添加关联字段')}</h3><label>${l('Field name','字段名称')}<input name="name" aria-label="${l('Field name','字段名称')}" data-relation-input="name" required maxlength="80" value="${esc(draft.name)}"></label><label>${l('Related type','关联类型')}<select name="targetType" aria-label="${l('Related type','关联类型')}" data-relation-input="targetType" required>${draft.types.length ? draft.types.map(type => `<option value="${esc(type.name)}" ${type.name === draft.targetType ? 'selected' : ''}>${esc(type.name)}</option>`).join('') : `<option value="">${l('Loading…','加载中…')}</option>`}</select></label><label>${l('Reference field','引用字段')}<select name="property" aria-label="${l('Reference field','引用字段')}" data-relation-input="property" required ${draft.loading ? 'disabled' : ''}>${draft.fields.length ? draft.fields.map(field => `<option value="${esc(pathKey(field.property))}" ${pathKey(field.property) === pathKey(draft.property) ? 'selected' : ''}>${esc(pathLabel(field.property))} → ${esc(field.targets.map(target => target.type).join(' / '))}</option>`).join('') : `<option value="">${draft.loading ? l('Loading…','加载中…') : l('No reference fields in this type','此类型没有引用字段')}</option>`}</select></label><label>${l('Display','显示方式')}<select name="display" aria-label="${l('Display','显示方式')}" data-relation-input="display"><option value="list" ${draft.display === 'list' ? 'selected' : ''}>${l('Related records','名称列表')}</option><option value="count" ${draft.display === 'count' ? 'selected' : ''}>${l('Related count','关联数量')}</option></select></label>${draft.property.length ? `<p class="mb-stat-note">${esc(draft.targetType)}.${esc(pathLabel(draft.property))} → ${esc(draft.sourceType)}</p>` : ''}${draft.error ? `<p role="alert">${esc(draft.error)}</p>` : ''}<div class="mb-dialog-actions"><button type="button" class="mb-inline-button" data-action="cancel-relation">${l('Cancel','取消')}</button><button type="submit" class="mb-primary" ${valid ? '' : 'disabled'}>${draft.editing ? l('Save','保存') : l('Add','添加')}</button></div></form></dialog>`;
}
function saveRelation() {
  const draft = relationEditor; if (!draft || !validRule(draft) || draft.loading) return;
  const rule = {id:draft.id,name:draft.name.trim(),targetType:draft.targetType,property:draft.property,display:draft.display};
  const settings = viewSettings(), rules = settings.relations?.slice() ?? [], index = rules.findIndex(item => item.id === rule.id);
  if (index < 0) { if (rules.length >= 16) return; rules.push(rule); } else rules[index] = rule;
  const paths = visiblePaths().slice(), ref = {relation:rule.id};
  if (!paths.some(path => pathKey(path) === pathKey(ref)) && paths.length < 64) paths.push(ref);
  views[viewKey()] = {...settings,relations:rules}; relationEditor = null; relationRequest++; app.querySelector('dialog')?.remove(); chooseColumns(paths,pathKey(ref));
}
function removeRelation(id) {
  const settings = viewSettings(), paths = visiblePaths().filter(path => path.relation !== id);
  views[viewKey()] = {...settings,relations:(settings.relations ?? []).filter(rule => rule.id !== id)};
  state.field = ''; chooseColumns(paths,null);
}
function openFieldEditor(field = null) {
  const record = data.record;
  if (!record || data.stale || fieldEditor?.saving) return;
  if (fieldEditor?.record.key === record.key && fieldEditor.field === (field ?? '')) return;
  const value = field === '成员' && record.members ? record.members.map(id => ({$ref:id})) : record.props[field];
  const sources = fieldSources(record,field);
  fieldEditor = {record,field:field ?? '',editing:field != null,type:field == null ? 'auto' : valueType(value),value:field == null ? '' : editValue(value),sources,source:field == null ? preferredFieldSource(record,sources,state.source) : sources.length === 1 ? 0 : -1,error:'',saving:false};
  saveNotice = ''; pendingFieldFocus = true; render();
}
function closeFieldEditor() {
  if (fieldEditor?.saving) return;
  const field = fieldEditor?.editing ? fieldEditor.field : null;
  fieldEditor = null; pendingFieldFocus = false; render();
  app.querySelector(field == null ? '[data-action="add-field"]' : `[data-action="edit-field"][data-field="${CSS.escape(field)}"]`)?.focus({preventScroll:true});
}
function fieldForm() {
  const draft = fieldEditor; if (!draft) return '';
  const types = [['text',l('Text','文本')],['number',l('Number','数字')],['boolean',l('Boolean','是 / 否')],['reference',l('Reference','引用')],['list',l('List','列表')],['map',l('Map','映射')],['null',l('Empty (null)','空值（null）')]];
  const disabled = draft.saving ? 'disabled' : '';
  const multiline = !draft.editing || ['list','map'].includes(draft.type) || draft.type === 'text' && (draft.value.includes('\n') || draft.value.length > 120);
  const attributes = `name="value" data-field-input="value" aria-label="${l('Value','值')}" ${!draft.editing ? `placeholder="${l('Text, 42, @Alice, [a, b]…','文字、42、@刘备、[a, b]…')}" aria-describedby="mb-new-field-hint"` : ''} spellcheck="false" maxlength="50000" ${disabled}`;
  const control = draft.type === 'boolean' ? `<select ${attributes}><option value="true" ${draft.value === 'true' ? 'selected' : ''}>${l('True','是')}</option><option value="false" ${draft.value !== 'true' ? 'selected' : ''}>${l('False','否')}</option></select>` : draft.type === 'null' ? '<span class="mb-shape">null</span>' : multiline ? `<textarea ${attributes} rows="${Math.max(3,Math.min(8,draft.value.split('\n').length+1))}">${esc(draft.value)}</textarea>` : `<input ${attributes} ${draft.type === 'number' ? 'inputmode="decimal"' : ''} value="${esc(draft.value)}">`;
  const hint = !draft.editing ? l('Text · 42 · true/false · null · @name · [a, b]. Maps: key: value on each line. Quote text to keep it literal.','文字、42、true/false、null、@名字、[a, b]；映射按行写 key: value。双引号固定为文本。') : draft.type === 'reference' ? l('Enter an existing name, e.g. @Alice','输入已有条目的名称，例如 @刘备') : draft.type === 'list' ? l('CEP list: [one, @Alice] or one “- value” per line','CEP 列表：[文本, @刘备]，或每行写一个「- 值」') : draft.type === 'map' ? l('CEP mapping: one “field: value” per line','CEP 映射：每行写一个「字段: 值」') : '';
  const source = draft.sources[draft.source];
  const typeControl = draft.editing ? `<span class="mb-field-type">${esc(types.find(([type]) => type === draft.type)?.[1] ?? '')}</span>` : '';
  const deletion = draft.editing && !(draft.record.kind === 'group' && draft.field === '成员') ? `<button type="button" class="mb-inline-button mb-delete-field" data-action="delete-field" aria-label="${esc(l('Delete field: ','删除字段：')+draft.field)}" ${draft.saving || !source ? 'disabled' : ''}>${l('Delete','删除')}</button>` : '';
  return `<form data-field-form class="mb-field-form" aria-label="${draft.editing ? l('Edit field: ','修改字段：')+esc(draft.field) : l('Add field','添加字段')}">${draft.editing ? '' : `<input name="field" data-field-input="field" aria-label="${l('Field name','字段名称')}" placeholder="${l('Field name','字段名称')}" value="${esc(draft.field)}" required maxlength="160" ${disabled}>`}${control}<div class="mb-field-controls">${typeControl}${deletion}<button type="submit" class="mb-inline-button" ${draft.saving || !source ? 'disabled' : ''}>${draft.saving ? l('Saving…','保存中…') : l('Save','保存')}</button><button type="button" class="mb-inline-button" data-action="cancel-field" ${disabled}>${l('Cancel','取消')}</button></div>${draft.editing && draft.sources.length > 1 ? `<select name="source" data-field-input="source" aria-label="${l('Save to','写入来源')}" required ${disabled}><option value="">${l('Choose a definition','选择写入来源')}</option>${draft.sources.map((item,index) => `<option value="${index}" ${draft.source === index ? 'selected' : ''}>${esc(item.path)}:${item.line}</option>`).join('')}</select>` : !source ? `<p role="alert">${l('No editable definition found','未找到可编辑的定义')}</p>` : ''}${hint ? `<p class="mb-stat-note" ${!draft.editing ? 'id="mb-new-field-hint"' : ''}>${hint}</p>` : ''}${draft.error ? `<p role="alert" class="mb-edit-error">${esc(draft.error)}</p>` : ''}</form>`;
}
async function saveField(operation = 'set') {
  const draft = fieldEditor; if (!draft || draft.saving || !draft.sources[draft.source]) return;
  if (operation === 'delete' && (!draft.editing || draft.record.kind === 'group' && draft.field === '成员')) return;
  try {
    const field = draft.editing ? draft.field : draft.field.trim();
    if (!field) throw new Error(l('Enter a field name','请输入字段名称'));
    if (operation === 'delete' && draft.sources.length > 1) throw new Error(l('This field has multiple definitions; remove it from those definitions together.','该字段有多处定义，需要同时从这些定义中删除。'));
    if (!draft.editing && (Object.hasOwn(draft.record.props,field) || field === '成员' && draft.record.members)) throw new Error(l('This field already exists; edit its value instead','字段已存在，请修改现有字段'));
    const originalValue = field === '成员' && draft.record.members ? draft.record.members.map(id => ({$ref:id})) : draft.record.props[field];
    const type = draft.editing ? valueType(originalValue) : draft.restoring ? draft.type : 'auto';
    const input = operation === 'delete' ? fieldRemoval(draft.record,draft.sources[draft.source],field) : fieldUpdate(draft.record,draft.sources[draft.source],field,type,draft.value);
    draft.saving = true; draft.error = ''; render();
    const response = await fetch(`/api/update?${new URLSearchParams({project})}`,{method:'POST',headers:{'Content-Type':'text/cep'},body:input});
    const body = await response.json();
    if (!response.ok || !body.ok) {
      const code = body.error?.code;
      if (code === 'SOURCE_CHANGED' || code === 'REVISION_CHANGED') throw new Error(draft.restoring ? l('The source changed. Add this field again to restore it.','源文件已变化，可重新添加该字段来恢复。') : l('The source changed. Cancel and reopen this field to review the latest value.','源文件已变化。请取消并重新打开此字段，核对最新值后保存。'));
      const diagnostic = body.error?.diagnostics?.[0];
      throw new Error([body.error?.message ?? l('Cannot save field','无法保存字段'),diagnostic?.message].filter(Boolean).join(' '));
    }
    fieldEditor = null;
    lastFieldDeletion = operation === 'delete' ? {key:draft.record.key,field,type,value:editValue(originalValue),source:{...draft.sources[draft.source],sourceHash:body.result.sourceHash}} : null;
    state.key = draft.record.key; state.detail = 'properties'; state.page = 0;
    saveNotice = operation === 'delete' ? l('Deleted ','已删除 ')+field : draft.restoring ? l('Restored ','已恢复 ')+field : l('Saved to ','已保存到 ')+body.result.source; await load();
  } catch (reason) {
    if (fieldEditor !== draft) return;
    draft.saving = false;
    draft.error = reason.message === 'INVALID_NUMBER' ? l('Enter a finite number','请输入有效数字') : reason.message === 'INVALID_LIST' ? l('Enter a CEP list','请输入 CEP 列表') : reason.message === 'INVALID_MAP' ? l('Enter a CEP mapping','请输入 CEP 映射') : reason.message === 'EMPTY_VALUE' ? l('Enter a value','请输入值') : reason.message;
    pendingFieldFocus = true; render();
  }
}
function undoFieldDeletion() {
  const deleted = lastFieldDeletion;
  if (!deleted || fieldEditor || data.record?.key !== deleted.key) return;
  fieldEditor = {record:data.record,field:deleted.field,editing:false,restoring:true,type:deleted.type,value:deleted.value,sources:[deleted.source],source:0,error:'',saving:false};
  saveField();
}
function cellHtml(record, cell) {
  if (cell?.relation) {
    const count = `<button type="button" class="mb-related-count" data-action="related-records" data-relation="${esc(cell.relation)}" data-key="${esc(record.key)}" ${cell.matchCount ? '' : 'disabled'} aria-label="${esc(l(`View ${cell.matchCount} related records`,`查看 ${cell.matchCount} 个关联条目`))}">${num(cell.matchCount)}</button>`;
    return `<div class="mb-related-cell">${count}${cell.display === 'list' ? `<div class="mb-cell-value">${valueHtml(cell.value)}${cell.truncated ? ' …' : ''}</div>` : ''}</div>`;
  }
  return `<div class="mb-cell-value">${valueHtml(cell?.value ?? (cell?.value === null ? null : {$missing:true}))}${cell?.truncated ? '<span class="mb-preview-more"> …</span>' : ''}</div>`;
}
function header() {
  return `<header class="mb-header"><span class="mb-brand">Cepheus</span><span class="mb-project">${esc(data?.project ?? project)} <span>›</span> <strong>${l('Project home','项目首页')}</strong></span><span class="mb-status" data-stale="${Boolean(data?.stale)}"><span></span>${data?.stale ? l('Source errors · last good model','源文件有误 · 上次有效模型') : l('Compiled','已编译')}<small>${l('Revision','版本')} ${data?.revision ?? '—'}</small></span><div class="mb-preferences"><label class="mb-preference"><select data-theme-picker data-preference="theme" aria-label="${l('Appearance','外观')}">${themeOptions(state.locale)}</select></label><label class="mb-preference"><select data-preference="locale" aria-label="${l('Language','语言')}"><option value="zh" ${state.locale === 'zh' ? 'selected' : ''}>中文</option><option value="en" ${state.locale === 'en' ? 'selected' : ''}>English</option></select></label></div></header>`;
}
function presentationHref(item) {
  const projectPath = presentationCatalog?.projectPath ?? project;
  if (item.path.endsWith('.html')) {
    const encoded = Array.from(new TextEncoder().encode(projectPath)).map(byte => String.fromCharCode(byte)).join('');
    const token = btoa(encoded).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
    const file = item.path.split('/').map(encodeURIComponent).join('/');
    return `/p/${token}/${file}`;
  }
  if (item.url) return item.url;
  const stem = item.path.replace(/\.cepv$/i, '').replace(/^\/+/, '');
  return `/${stem}/cepv${projectPath && projectPath !== '.' ? '?' + new URLSearchParams({ p: projectPath }) : ''}`;
}
function presentationCount() {
  if (!presentationCatalog && !presentationError) return '…';
  return presentationCatalog?.truncated ? `${presentations.length}+` : String(presentations.length);
}
function presentationMatches(item, needle) {
  if (!needle) return true;
  const preset = PRESET_META[item.presentation] ?? OTHER_PRESET;
  return [item.title, item.path, item.purpose, item.audience, item.presentation, preset.zh, preset.en].some(value => String(value ?? '').toLowerCase().includes(needle));
}
function presentationCard(item, featured = false) {
  const preset = Object.hasOwn(PRESET_META,item.presentation) ? PRESET_META[item.presentation] : OTHER_PRESET;
  const type = preset === OTHER_PRESET ? 'other' : item.presentation;
  const detail = item.error?.message ?? '', invalid = item.valid === false;
  const purpose = item.purpose || item.audience || '';
  const title = esc(item.title);
  const name = esc(l(preset.en,preset.zh));
  const info = `<span class="mb-format">${name}</span><strong class="mb-presentation-title">${title}</strong>${purpose ? `<span class="mb-presentation-purpose">${esc(purpose)}</span>` : ''}`;
  const content = featured
    ? `<span class="mb-feature-copy">${info}<span class="mb-open-view">${l('Open view','打开视图')} <span aria-hidden="true">↗</span></span></span><span class="mb-feature-art" data-feature="${esc(item.path)}">${flowCover(null)}</span><span class="mb-feature-meta"></span>`
    : `<span class="mb-preview" data-plate="${type}">${cover(type)}</span><span class="mb-card-copy">${info}<span class="mb-card-arrow" aria-hidden="true">↗</span></span>`;
  return `<a class="mb-presentation${featured ? ' mb-feature' : ''}${invalid ? ' invalid' : ''}" href="${esc(presentationHref(item))}" title="${esc(item.path)}">${content}${invalid ? `<span class="mb-presentation-error">${esc(detail || l('Invalid ViewModel','无效的 ViewModel'))}</span>` : ''}</a>`;
}
function presentationSearch() {
  return `<label class="mb-presentations-search"><svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor"><circle cx="8.5" cy="8.5" r="5.5"/><path d="m13 13 4 4"/></svg><input type="search" maxlength="200" data-presentation-search value="${esc(presentationQuery)}" placeholder="${l('Search views','搜索视图')}" aria-label="${l('Filter presentations','筛选呈现')}" autocomplete="off" spellcheck="false"></label>`;
}
let featureRequest;
async function renderFeature() {
  const slot = app.querySelector('[data-feature]');
  if (!slot) return;
  const path = slot.dataset.feature;
  const item = presentations.find(item => item.path === path);
  const key = JSON.stringify([path,item?.modified,data?.session,data?.revision,data?.stale]);
  if (featureRequest?.key !== key) {
    const url = '/api/scene?' + new URLSearchParams({project,presentation:path});
    const result = Promise.all([
      import('./views/compiled/view-data.js'),
      fetch(url,{cache:'no-store'}).then(response => {
        if (!response.ok) throw new Error('Scene unavailable');
        return response.json();
      }),
    ]).then(([{flowData},body]) => {
      const scene = body.scene, view = scene.views[0];
      const bindings = Object.fromEntries(Object.entries(view.data).map(([alias,key])=>[alias,scene.datasets[key]]));
      return flowData(bindings,view.options);
    });
    featureRequest = {key,result};
  }
  try {
    const model = await featureRequest.result;
    if (!slot.isConnected || featureRequest?.key !== key) return;
    slot.innerHTML = flowCover(model);
    const branch = [...slot.querySelectorAll('text')].map(label => label.textContent).filter(Boolean);
    if (branch.length) {
      slot.setAttribute('role','img');
      slot.setAttribute('aria-label',l('Flow excerpt','流程节选') + ' · ' + branch.join(' · '));
    }
    const scope = model.partial ? l('Loaded ','已载入 ') : '';
    slot.nextElementSibling.textContent = `${scope}${model.items.length} ${l('nodes','个节点')}  ·  ${model.edges.length} ${l('connections','条连接')}`;
  } catch {
    if (featureRequest?.key === key) featureRequest = null;
  }
}
function presentationContentHtml() {
  if (presentationError) return `<div class="mb-presentations-empty" role="alert"><strong>${l('Cannot read presentations','无法读取呈现')}</strong><p>${esc(presentationError)}</p><button type="button" class="mb-inline-button" data-action="presentation-retry">${l('Retry','重试')}</button></div>`;
  if (!presentationCatalog) return `<div class="mb-presentations-empty"><p>${l('Reading presentations…','正在读取呈现…')}</p></div>`;
  if (!presentations.length) return `<div class="mb-presentations-empty"><strong>${l('No .cepv yet','还没有 .cepv 呈现')}</strong><p>${l('Write a ViewModel in this project; saving it adds an entry here.','在项目里写一个 ViewModel，保存后会自动出现在这里。')}</p></div>`;
  const needle = presentationQuery.trim().toLowerCase();
  const visible = presentations.filter(item => presentationMatches(item, needle));
  if (!visible.length) return `<div class="mb-presentations-empty"><strong>${l('No matching presentations','没有匹配的呈现')}</strong><p>${l('Try another title, purpose or path.','试试其他标题、用途或路径。')}</p><button type="button" class="mb-inline-button" data-action="presentation-clear">${l('Clear filter','清除筛选')}</button></div>`;
  const feature = needle ? null : visible.find(item => item.presentation === 'flow' && item.valid !== false);
  const grid = visible.filter(item => item !== feature);
  return (feature ? presentationCard(feature,true) : '') +
    `<div class="mb-presentations-grid">${grid.map(item => presentationCard(item)).join('')}</div>`;
}
function presentationPage() {
  const search = presentations.length > 6 || presentationQuery ? presentationSearch() : '';
  return `<div class="mb-presentations-page" id="mb-view-panel" role="tabpanel" aria-labelledby="mb-tab-presentations"><div class="mb-library"><div class="mb-presentations-page-head"><h2>${l('View library','视图库')} <span data-presentation-total>${presentationCount()}</span></h2>${search}</div><div class="mb-presentations-content">${presentationContentHtml()}</div></div></div>`;
}
function viewTabs() {
  const active = state.view === 'presentations';
  return `<nav class="mb-view-tabs" role="tablist" aria-label="${l('Project views','项目视图')}"><button type="button" role="tab" id="mb-tab-model" aria-controls="mb-view-panel" aria-selected="${!active}" class="mb-view-tab${active ? '' : ' active'}" data-action="view" data-view="model">${l('Model','模型')}</button><button type="button" role="tab" id="mb-tab-presentations" aria-controls="mb-view-panel" aria-selected="${active}" class="mb-view-tab${active ? ' active' : ''}" data-action="view" data-view="presentations">${l('Presentations','呈现')} <span class="mb-count" data-presentation-count>${presentationCount()}</span></button></nav>`;
}
function syncPresentationSearch() {
  const page = app.querySelector('.mb-presentations-page'), existing = page?.querySelector('.mb-presentations-search');
  const needed = presentations.length > 6 || Boolean(presentationQuery);
  if (!page || needed === Boolean(existing)) return;
  if (needed) page.querySelector('.mb-presentations-page-head').insertAdjacentHTML('beforeend', presentationSearch());
  else existing.remove();
}
function refreshPresentationContent() {
  app.querySelectorAll('[data-presentation-count],[data-presentation-total]').forEach(node => { node.textContent = presentationCount(); });
  const content = app.querySelector('.mb-presentations-content');
  if (content) { content.innerHTML = presentationContentHtml(); renderFeature(); }
}
function typeButton(kind, type, title, count) {
  const active = state.kind === kind && state.type === type;
  return `<button type="button" class="mb-type-button ${active ? 'active' : ''}" data-action="type" data-kind="${kind}" data-type="${esc(type)}" aria-pressed="${active}"><span>${esc(title)}</span><span>${num(count)}</span></button>`;
}
function sidebar() {
  const overview = data.overview;
  return `<aside class="mb-sidebar"><div class="mb-sidebar-label">${l('Types','类型')}</div><div class="mb-type-list">${typeButton('all','',l('All items','全部条目'),overview.total)}${overview.types.map(type => typeButton('object',type.name,type.name,type.count)).join('')}${['edge','group'].filter(kind => overview.kinds[kind]).map(kind => typeButton(kind,'',kindName(kind),overview.kinds[kind])).join('')}</div><div class="mb-sources"><div class="mb-sidebar-label">${l('Source files','来源文件')}</div>${overview.sources.length > 8 ? `<select class="mb-source-select" data-preference="source" aria-label="${l('Source file','来源文件')}"><option value="">${l('All source files','全部来源')}</option>${overview.sources.map(source => `<option value="${esc(source.path)}" ${state.source === source.path ? 'selected' : ''}>${esc(source.path)} (${source.count})</option>`).join('')}</select>` : overview.sources.map(source => `<button type="button" class="mb-type-button ${state.source === source.path ? 'active' : ''}" data-action="source" data-source="${esc(source.path)}" title="${esc(source.path)}"><span>${esc(filename(source.path))}</span><span>${source.count}</span></button>`).join('')}</div></aside>`;
}
function toolbar() {
  const custom = Object.hasOwn(viewSettings(),'columns') || sortSettings() || viewSettings().relations?.length;
  return `<div class="mb-content-head"><h2>${esc(state.type || kindName(state.kind))}</h2><span class="mb-count" aria-live="polite">${num(data.total)}</span><div class="mb-mode-switch" role="group" aria-label="${l('Model section','模型内容')}">${[['items',l('Items','条目')],['schema',l('Schema','结构')]].map(([mode,text]) => `<button type="button" data-action="mode" data-mode="${mode}" class="${state.mode === mode ? 'active' : ''}" aria-pressed="${state.mode === mode}">${text}</button>`).join('')}</div></div><div class="mb-search-row"><label class="mb-search"><input type="search" maxlength="200" aria-label="${l('Search','搜索')}" placeholder="${state.mode === 'items' ? l('Search names, fields, or @references','搜索名称、字段或 @引用') : l('Find a field','搜索字段')}" value="${esc(state.q)}"></label>${state.source ? `<button class="mb-filter-chip" data-action="clear-source">${esc(state.source)} ×</button>` : ''}${state.hasField ? `<button class="mb-filter-chip" data-action="clear-field">${l('Has','包含')} ${esc(pathLabel(JSON.parse(state.hasField)))} ×</button>` : ''}${custom ? `<button type="button" class="mb-inline-button" data-action="reset-view">${l('Reset view','恢复默认')}</button>` : ''}${state.mode === 'schema' ? `<button type="button" class="mb-inline-button" data-action="add-relation" ${state.kind !== 'object' || !state.type || (viewSettings().relations?.length ?? 0) >= 16 ? 'disabled' : ''}>＋ ${l('Relation field','关联字段')}</button>` : ''}${state.related ? `<button class="mb-filter-chip" data-action="clear-related">${l('Related to','关联：')} ${esc(state.related.id)} ×</button>` : ''}</div>`;
}
function infiniteTable(table, note = '') {
  const count = state.mode === 'schema' ? data.fields?.length ?? 0 : data.items?.length ?? 0;
  const first = (data.startPage ?? data.page) * data.pageSize, last = first + count;
  const more = last < data.total;
  return `<div class="mb-list-viewport" aria-label="${l('Scrollable results','滚动结果')}" tabindex="0">${first > 0 ? `<div class="mb-load-sentinel" data-load-direction="-1"><button class="mb-inline-button" data-action="load-before" ${loadingMore ? 'disabled' : ''}>${l('Load earlier items','加载前面的条目')}</button></div>` : ''}${table}<div class="mb-load-sentinel" data-load-direction="1"><span role="status">${first + 1}–${last} / ${num(data.total)}</span>${more ? `<button class="mb-inline-button" data-action="load-more" ${loadingMore ? 'disabled' : ''}>${loadingMore ? l('Loading…','加载中…') : l('Load more','加载更多')}</button>` : `<span>${first === 0 ? l('All loaded','已加载全部') : l('End of results','已到末尾')}</span>`}</div>${moreError ? `<p class="mb-stat-note" role="alert">${esc(moreError)}</p>` : ''}${note}</div>`;
}
function observeMore() {
  infiniteObserver?.disconnect();
  const viewport = app.querySelector('.mb-list-viewport');
  if (!viewport || !globalThis.IntersectionObserver) return;
  infiniteObserver = new IntersectionObserver(entries => {
    const ready = entries.find(entry => entry.isIntersecting && entry.target.querySelector('button:not(:disabled)'));
    if (ready && !loadingMore && !moreError && app.getAttribute('aria-busy') !== 'true') loadMore(Number(ready.target.dataset.loadDirection));
  },{root:viewport,rootMargin:'160px 0px'});
  viewport.querySelectorAll('[data-load-direction]').forEach(sentinel => infiniteObserver.observe(sentinel));
}
function empty() {
  return `<div class="mb-empty"><strong>${l('No matching results','没有匹配的结果')}</strong><button class="mb-primary" data-action="reset">${l('Clear filters','清除筛选')}</button></div>`;
}
function itemTable() {
  if (!data.items?.length) return empty();
  const columns = data.columns ?? [], values = columns.length > 0 || data.columnMode === 'custom';
  const headings = values ? columns.map(column => `<th${sortAria(sortField(column))}>${sortButton(sortField(column),pathLabel(fieldPath(column)))}<button type="button" class="mb-column-coverage" data-action="column-field" data-field="${esc(pathKey(fieldPath(column)))}" aria-label="${esc(l('Inspect field ','查看字段：') + pathLabel(fieldPath(column)))}" title="${l('Nonempty coverage','非空覆盖率')}: ${column.valueCount} / ${data.total}">${percent(column.coverageRate)}</button></th>`).join('') : `<th${sortAria({meta:'type'})}>${sortButton({meta:'type'},l('Type','类型'))}</th><th${sortAria({meta:'summary'})}>${sortButton({meta:'summary'},l('Summary','简介'))}</th>`;
  const rows = data.items.map(record => `<tr class="mb-row ${data.record?.key === record.key ? 'selected' : ''}" data-action="record" data-key="${esc(record.key)}"><td><button class="mb-row-title" data-action="record" data-key="${esc(record.key)}">${esc(label(record))}</button>${record.sources[0] ? `<span class="mb-row-sub">${esc(record.sources[0].path)}:${record.sources[0].line}</span>` : ''}</td>${values ? columns.map((column,index) => `<td data-property="${esc(pathKey(fieldPath(column)))}">${cellHtml(record,record.values?.[index])}</td>`).join('') : `<td><span class="mb-type-tag">${esc(record.kind === 'object' ? record.type : kindName(record.kind))}</span></td><td><span class="mb-description">${esc(record.summary)}</span></td>`}</tr>`).join('');
  const colgroup = values ? `<col style="width:${columns.length ? 26 : 100}%">${columns.map(() => `<col style="width:${74 / columns.length}%">`).join('')}` : '<col style="width:43%"><col style="width:17%"><col style="width:40%">';
  return infiniteTable(`<table class="mb-table mb-items-table ${columns.length ? 'mb-value-table' : values ? 'mb-identity-table' : ''}" ${columns.length > 4 ? `style="min-width:${180 + columns.length * 140}px"` : ''} aria-label="${l('Model items','模型条目')}"><colgroup>${colgroup}</colgroup><thead><tr><th${sortAria({meta:'identity'})}>${sortButton({meta:'identity'},l('Identity','标识'))}</th>${headings}</tr></thead><tbody>${rows}</tbody></table>`);
}
function schemaTable() {
  if (!data.fields?.length) return empty();
  const paths = visiblePaths(), order = new Map(paths.map((path,index) => [pathKey(path),index]));
  const rows = data.fields.map((field,index) => {
    const key = pathKey(fieldPath(field)), position = order.get(key), checked = position != null, name = pathLabel(fieldPath(field));
    return `<tr class="mb-row ${key === state.field ? 'selected' : ''}" data-action="field" data-index="${index}" data-field-key="${esc(key)}"><td><div class="mb-schema-field"><span class="mb-drag-slot">${checked ? `<button type="button" draggable="true" class="mb-column-drag" data-column-drag="${esc(key)}" aria-label="${esc(l('Drag to reorder ','拖动排序：') + name)}" title="${l('Drag to reorder columns','拖动调整列顺序')}">⠿</button>` : ''}</span><input type="checkbox" data-column-checkbox="${esc(key)}" aria-label="${esc(l('Show in table: ','在表格中显示：') + name)}" ${checked ? 'checked' : ''} ${!checked && paths.length >= 64 ? 'disabled' : ''}><button class="mb-row-title" data-action="field" data-index="${index}">${esc(name)}</button>${field.relation ? `<button type="button" class="mb-relation-badge" data-action="edit-relation" data-relation="${esc(field.relation)}">${l('Related','关联')}</button>` : ''}</div></td><td><span class="mb-shape">${esc(shapes(field))}</span></td><td>${field.presentCount}<span style="color:var(--cp-muted)"> / ${data.totalRecords}</span></td><td><span class="mb-coverage">${percent(field.coverageRate)}</span></td><td>${checked ? `<div class="mb-column-order"><span>${position + 1}</span><button type="button" class="mb-reorder-button" data-action="move-column" data-column="${esc(key)}" data-direction="-1" aria-label="${esc(l('Move up: ','上移：') + name)}" ${position === 0 ? 'disabled' : ''}>↑</button><button type="button" class="mb-reorder-button" data-action="move-column" data-column="${esc(key)}" data-direction="1" aria-label="${esc(l('Move down: ','下移：') + name)}" ${position === paths.length - 1 ? 'disabled' : ''}>↓</button></div>` : ''}</td></tr>`;
  }).join('');
  return infiniteTable(`<table class="mb-table mb-schema-table mb-schema-config" aria-label="${l('Observed schema fields','观测到的结构字段')}"><colgroup><col style="width:35%"><col style="width:23%"><col style="width:12%"><col style="width:14%"><col style="width:16%"></colgroup><thead><tr><th>${l('Show field','显示字段')}</th><th>${l('Value shape','值类型')}</th><th>${l('Present','出现')}</th><th>${l('Coverage','覆盖率')}</th><th>${l('Column order','列顺序')}</th></tr></thead><tbody>${rows}</tbody></table>`, `<p class="mb-scope">${l(`Observed from all ${data.totalRecords} matching items.`,`从全部 ${data.totalRecords} 个匹配条目观测得出。`)}</p>`);
}
function metric(title, value) { return `<div class="mb-field-metric"><span>${title}</span><strong>${value}</strong></div>`; }
function fieldInspector() {
  const field = selectedField();
  if (!field) return `<aside class="mb-inspector"><div class="mb-empty">${l('Select a field','选择一个字段')}</div></aside>`;
  const typical = field.typicalValues, numeric = field.numeric, list = field.list;
  const relationControls = field.relation ? `<div class="mb-relation-rule">${esc(field.rule.targetType)}.${esc(pathLabel(field.rule.property))} → ${esc(state.type)}</div><div class="mb-relation-actions"><button class="mb-inline-button" data-action="edit-relation" data-relation="${esc(field.relation)}">${l('Edit relation','编辑关联')}</button><button class="mb-inline-button" data-action="remove-relation" data-relation="${esc(field.relation)}">${l('Remove relation','移除关联')}</button></div>` : '';
  const statistics = numeric ? `<h4>${l('Numeric values','数值统计')} <span class="mb-count">${numeric.count}</span></h4>${metric(l('Mean','平均值'),num(numeric.mean))}${metric(l('Median','中位数'),num(numeric.median))}${metric(l('Range','范围'),`${num(numeric.min)} – ${num(numeric.max)}`)}` : '';
  const title = typical?.mode === 'frequent' ? typical.basis === 'listItems' ? l('Common elements','常见元素') : l('Common values','常见值') : l('Example values','示例值');
  const values = typical?.values?.length ? `<h4>${title}${typical.distinctCount != null ? ` <span class="mb-count">${l(`${typical.distinctCount} distinct`,`${typical.distinctCount} 种`)}</span>` : ''}</h4>${typical.values.map(entry => `<div class="mb-stat-value"><span>${valueHtml(entry.value)}</span><small>${entry.count} / ${typical.denominator}</small></div>`).join('')}${typical.basis !== 'values' ? `<p class="mb-stat-note">${l('Each element counts once per containing item.','元素在每个条目中最多计一次。')}</p>` : ''}${!typical.complete ? `<p class="mb-stat-note">${l('Many or large values; showing examples.','值较多或较长，显示部分示例。')}</p>` : ''}` : '';
  return `<aside class="mb-inspector" aria-label="${l('Field inspector','字段详情')}"><div class="mb-inspector-top"><span>${l('Field inspector','字段详情')}</span></div><div class="mb-inspector-title"><h3>${esc(pathLabel(fieldPath(field)))}</h3><span class="mb-shape">${esc(shapes(field))}</span></div><div class="mb-field-details">${relationControls}${metric(l('Present in','出现于'),`${field.presentCount} / ${data.totalRecords}`)}${field.missingCount ? metric(l('Missing in','缺失'),num(field.missingCount)) : ''}${field.nullCount ? metric('null',num(field.nullCount)) : ''}${field.emptyCount ? metric(l('Empty','空值'),num(field.emptyCount)) : ''}${statistics}${list?.length ? `<h4>${l('List length','列表长度')}</h4>${metric(l('Mean','平均'),num(list.length.mean))}${metric(l('Range','范围'),`${list.length.min} – ${list.length.max}`)}` : ''}${values}<button class="mb-primary" data-action="instances">${field.relation ? l('Show in table','在表格中查看') : l(`Browse ${field.presentCount} items`,`查看 ${field.presentCount} 个条目`)} →</button></div></aside>`;
}
function referenceSection(title, values, total, incoming = false) {
  return `<section class="mb-reference-section"><h4>${title} <span class="mb-count">${total}</span></h4>${values.length ? values.map(entry => `<div class="mb-reference-row"><button class="mb-ref" ${entry.id && entry.kind !== 'edge' ? `data-cepheus-ref="${esc(entry.id)}"` : ''} data-action="${incoming ? 'navigate' : 'reference'}" ${incoming ? `data-key="${esc(entry.key)}"` : `data-id="${esc(entry.id)}"`}>${esc(incoming ? label(entry) : '@' + entry.id)}</button><small>${esc(incoming ? entry.type : pathLabel(entry.property))}</small></div>`).join('') : `<span class="mb-description">${l('None in this model','当前模型中没有引用')}</span>`}${total > values.length ? `<p class="mb-stat-note">${l(`Showing ${values.length} of ${total}`,`显示 ${values.length} / ${total} 条`)}</p>` : ''}</section>`;
}
function itemProperty(field, value, index = null) {
  const editing = fieldEditor?.editing && fieldEditor.record.key === data.record.key && fieldEditor.field === field;
  const title = index == null ? l('Members','成员') : field;
  return `<div class="mb-property" data-field-row="${esc(field)}"><div class="mb-property-name">${index == null ? esc(title) : `<button class="mb-inline-button" data-action="show-field" data-index="${index}">${esc(title)} ↗</button>`}${editing ? '' : `<button class="mb-inline-button mb-edit-field" data-action="edit-field" data-field="${esc(field)}" aria-label="${esc(l('Edit field: ','修改字段：')+field)}" ${data.stale ? 'disabled' : ''}>${l('Edit','修改')}</button>`}</div>${editing ? fieldForm() : `<div class="mb-property-value mb-editable-value" data-action="edit-field" data-field="${esc(field)}" title="${l('Click to edit','点击修改')}">${valueHtml(value)}</div>`}</div>`;
}
function itemInspector() {
  const record = data.record;
  if (!record) return `<aside class="mb-inspector"><div class="mb-empty">${l('Select an item','选择一个条目')}</div></aside>`;
  let body;
  if (state.detail === 'references') body = `<div class="mb-references">${referenceSection(l('References','引用'),record.references,record.referenceCount)}${referenceSection(l('Referenced by','被引用'),record.incoming,record.incomingCount,true)}</div>`;
  else if (state.detail === 'source') body = record.sources.map(source => `<div class="mb-source-link"><code>${esc(source.path)}:${source.line}</code></div>${source.unavailable ? `<p class="mb-stat-note">${l('Source changed since this model was compiled.','源文件已发生变化，无法显示此编译版本的原文。')}</p>` : `<pre class="mb-code"><code>${esc(source.text)}</code></pre>${source.truncated ? `<p class="mb-stat-note">${l('Source excerpt','来源片段')}</p>` : ''}`}`).join('');
  else body = `<div class="mb-properties">${Object.entries(record.props).map(([field,value],index) => itemProperty(field,value,index)).join('')}${record.members ? itemProperty('成员',record.members.map(id => ({$ref:id}))) : ''}<div class="mb-property-toolbar"><button class="mb-inline-button" data-action="add-field" ${data.stale ? 'disabled' : ''}>＋ ${l('Field','字段')}</button>${saveNotice ? `<span class="mb-save-notice" role="status">${esc(saveNotice)}</span>` : ''}${lastFieldDeletion?.key === record.key ? `<button class="mb-inline-button" data-action="undo-field-deletion" ${fieldEditor || data.stale ? 'disabled' : ''}>${l('Undo','撤销')}</button>` : ''}</div>${fieldEditor && !fieldEditor.editing && fieldEditor.record.key === record.key ? `<div class="mb-new-field">${fieldForm()}</div>` : ''}</div>`;
  return `<aside class="mb-inspector" aria-label="${l('Item inspector','条目详情')}"><div class="mb-inspector-top"><span>${l('Item inspector','条目详情')}</span></div><div class="mb-inspector-title"><h3>${esc(label(record))}</h3><button class="mb-inline-button" data-action="show-schema"><span class="mb-type-tag">${esc(record.kind === 'object' ? record.type : kindName(record.kind))}</span>${l('View schema','查看结构')} ↗</button></div><nav class="mb-inspector-tabs" aria-label="${l('Item details','条目信息')}">${[['properties',l('Properties','属性')],['references',l('References','引用')],['source',l('Source','来源')]].map(([key,text]) => `<button data-action="detail" data-detail="${key}" class="${state.detail === key ? 'active' : ''}" aria-pressed="${state.detail === key}">${text}</button>`).join('')}</nav>${body}</aside>`;
}
function render({scrollTop, prependHeight, resetInspector = false, resetList = false} = {}) {
  // Replacing an input's DOM node ends the browser's native IME session.
  // Composition end always schedules a fresh query/render with committed text.
  if (searchComposing) return;
  const previousViewport = app.querySelector('.mb-list-viewport');
  const previousScroll = scrollTop ?? previousViewport?.scrollTop ?? 0;
  const previousLeft = resetList ? 0 : previousViewport?.scrollLeft ?? 0;
  const inspectorScroll = resetInspector ? 0 : app.querySelector('.mb-inspector')?.scrollTop ?? 0;
  const sidebarScroll = app.querySelector('.mb-sidebar')?.scrollTop ?? 0;
  infiniteObserver?.disconnect();
  applyTheme(); document.documentElement.lang = state.locale === 'zh' ? 'zh-CN' : 'en';
  document.title = data?.project ? `${data.project} · Cepheus` : `Cepheus · ${l('Project home','项目首页')}`;
  const focus = app.contains(document.activeElement) ? document.activeElement : null;
  const searchFocused = focus?.matches('input[type=search]');
  const searchSelection = searchFocused ? [focus.selectionStart,focus.selectionEnd,focus.selectionDirection] : null;
  const preference = focus?.dataset.preference;
  const fieldFocus = focus?.dataset.fieldInput;
  const fieldSelection = focus?.matches('input[data-field-input],textarea[data-field-input]') ? [focus.selectionStart,focus.selectionEnd] : null;
  const columnFocus = pendingColumnFocus ?? focus?.dataset.columnCheckbox ?? focus?.dataset.column;
  const reorderDirection = focus?.dataset.action === 'move-column' ? focus.dataset.direction : null;
  const sortFocus = focus?.dataset.sort;
  const focusedKey = focus?.matches('button[data-action="record"]') ? focus.dataset.key : null;
  if (data?.fields?.length && !data.fields.some(field => pathKey(fieldPath(field)) === state.field)) state.field = pathKey(fieldPath(data.fields[0]));
  const statusPill = `<span class="mb-status" data-stale="${Boolean(data?.stale)}"><span></span>${data?.stale ? l('Source errors · last good model','源文件有误 · 上次有效模型') : l('Compiled','已编译')}<small>${l('Revision','版本')} ${data?.revision ?? '—'}</small></span>`;
  const modelView = (error ? `<div class="mb-message" role="alert">${esc(error)}<button class="mb-inline-button" data-action="retry">${l('Retry','重试')}</button></div>` : '') + (data ? `<div class="mb-body" id="mb-view-panel" role="tabpanel">${sidebar()}<main class="mb-center">${toolbar()}<section>${state.mode === 'schema' ? schemaTable() : itemTable()}</section></main>${state.mode === 'schema' ? fieldInspector() : itemInspector()}</div><footer class="mb-footer"><span>${num(data.overview.total)} ${l('items','条目')}</span><span>${num(data.overview.types.length)} ${l('types','类型')}</span><span>${num(data.overview.sources.length)} ${l('source files','来源文件')}</span><span>${l('Observed schema','从条目观测结构')}</span>${statusPill}</footer>` : !error ? `<div class="mb-empty" role="status">${l('Loading model…','正在读取模型…')}</div>` : '');
  app.innerHTML = state.view === 'presentations' ? presentationPage() : modelView;
  renderFeature();
  if (data && state.mode === 'items' && state.q.trim() && sortSettings()) {
    const button = document.createElement('button');button.type = 'button';button.className = 'mb-inline-button';
    button.dataset.action = 'relevance-sort';button.textContent = l('Sort by relevance','按相关度');
    app.querySelector('.mb-search-row')?.append(button);
  }
  if (searchFocused) { const input = app.querySelector('input[type=search]'); input?.focus({preventScroll:true}); try { input?.setSelectionRange(...searchSelection); } catch {} }
  else if (preference) app.querySelector(`[data-preference="${preference}"]`)?.focus({preventScroll:true});
  else if (focusedKey) app.querySelector(`button[data-action="record"][data-key="${CSS.escape(focusedKey)}"]`)?.focus({preventScroll:true});
  const viewport = app.querySelector('.mb-list-viewport');
  if (viewport) {
    viewport.scrollTop = previousScroll + (prependHeight == null ? 0 : viewport.scrollHeight - prependHeight);
    viewport.scrollLeft = previousLeft;
  }
  const inspectorPane = app.querySelector('.mb-inspector'), sidebarPane = app.querySelector('.mb-sidebar');
  if (inspectorPane) inspectorPane.scrollTop = inspectorScroll;
  if (sidebarPane) sidebarPane.scrollTop = sidebarScroll;
  if (relationEditor) {
    app.insertAdjacentHTML('beforeend',relationDialog());
    const dialog = app.querySelector('.mb-relation-dialog');
    dialog.addEventListener('cancel',event => {event.preventDefault();closeRelationEditor();});
    dialog.showModal();
  }
  if (fieldEditor && (fieldFocus || pendingFieldFocus)) {
    const form = app.querySelector('[data-field-form]');
    const input = form?.querySelector(`[data-field-input="${fieldFocus ?? (fieldEditor.editing ? 'value' : 'field')}"]`) ?? form?.querySelector('[data-action="cancel-field"]');
    input?.focus({preventScroll:true});
    if (fieldSelection && fieldFocus) { try {input?.setSelectionRange(...fieldSelection);} catch {} }
    if (pendingFieldFocus) form?.scrollIntoView({block:'nearest'});
    pendingFieldFocus = false;
  }
  if (columnFocus) {
    const checkbox = app.querySelector(`input[data-column-checkbox="${CSS.escape(columnFocus)}"]`);
    const mover = reorderDirection ? app.querySelector(`button[data-action="move-column"][data-column="${CSS.escape(columnFocus)}"][data-direction="${reorderDirection}"]:not(:disabled)`) : null;
    (mover ?? checkbox)?.focus({preventScroll:true});
    if (pendingColumnFocus) checkbox?.scrollIntoView({block:'nearest',inline:'nearest'});
    pendingColumnFocus = null;
  } else if (sortFocus) app.querySelector(`button[data-sort="${CSS.escape(sortFocus)}"]`)?.focus({preventScroll:true});
  observeMore();
  refreshReferences();
}
function refreshReferences() {
  if (data) viewContext.refreshReferences({model:{session:data.session,revision:data.revision,stale:data.stale,diagnosticCount:data.diagnosticCount},views:[{options:{locale:state.locale}}]});
}
async function request(parameters, signal) {
  const response = await fetch(`/api/browser?${new URLSearchParams({project,...parameters})}`, {signal});
  const body = await response.json();
  if (!response.ok || !body.ok) throw new Error(body.error?.message ?? l('Cannot read model','无法读取模型'));
  return body.result;
}
async function load() {
  if (searchComposing) return;
  const sequence = ++generation; controller?.abort(); moreController?.abort(); loadingMore = false; moreError = ''; infiniteObserver?.disconnect(); controller = new AbortController();
  app.setAttribute('aria-busy','true');
  try {
    const result = await request({...parameters(),page:String(state.page),key:state.key,focusField:state.focusField,locateRecord:state.locateRecord},controller.signal);
    if (sequence !== generation) return;
    // Drop filters removed by an external model edit.
    if (state.type && !result.overview.types.some(type => type.name === state.type) || state.source && !result.overview.sources.some(source => source.path === state.source)) {
      state.type = ''; state.source = ''; state.kind = 'all'; state.page = 0; return load();
    }
    data = {...result,startPage:result.page}; state.page = result.page; state.focusField = ''; state.locateRecord = ''; if (result.record) state.key = result.record.key;
    if (linkedRelation && state.kind === 'object' && state.type) {
      const rule = linkedRelation; linkedRelation = null;
      const settings = viewSettings(), rules = settings.relations?.slice() ?? [];
      let restored = rules.find(item => item.targetType === rule.targetType && pathKey(item.property) === pathKey(rule.property));
      if (!restored && rules.length < 16) { if (rules.some(item => item.id === rule.id)) rule.id = 'rel_'+crypto.randomUUID(); rules.push(rule); restored = rule; }
      if (restored) {
        const paths = visiblePaths().slice(), ref = {relation:restored.id};
        if (!paths.some(path => pathKey(path) === pathKey(ref)) && paths.length < 64) paths.push(ref);
        views[viewKey()] = {...settings,relations:rules}; chooseColumns(paths,pathKey(ref)); return;
      }
    }
    error = ''; render({scrollTop:0,resetInspector:true,resetList:true}); remember();
  } catch (reason) { if (sequence === generation && reason.name !== 'AbortError') { error = reason.message; render(); } }
  finally { if (sequence === generation) app.setAttribute('aria-busy','false'); }
}
function parameters() {
  const view = viewSettings();
  return {mode:state.mode,kind:state.kind,type:state.type,source:state.source,q:state.q,hasField:state.hasField,scroll:'1',session:data?.session ?? '',revision:String(data?.revision ?? ''),...(Array.isArray(view.columns) ? {columns:JSON.stringify(view.columns)} : {}),...(view.sort ? {sort:JSON.stringify(view.sort)} : {}),...(view.relations?.length ? {relations:JSON.stringify(view.relations)} : {}),...(state.related ? {related:JSON.stringify(state.related)} : {})};
}
async function loadPresentations() {
  if (presentationRequest) return presentationRequest;
  presentationRequest = (async () => {
    try {
      const response = await fetch(`/api/presentations?${new URLSearchParams({project})}`, {cache:'no-store'});
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.ok !== true) throw new Error(body.error?.message ?? l('Cannot read presentations','无法读取呈现'));
      presentationCatalog = body;
      presentations = Array.isArray(body.presentations) ? body.presentations : [];
      presentationError = '';
    } catch (reason) {
      presentationError = reason.message ?? String(reason);
    }
    const signature = JSON.stringify([presentationError, presentations.map(item => [item.path,item.title,item.presentation,item.valid,item.purpose,item.audience,item.modified,item.error?.message])]);
    if (signature !== presentationSignature) {
      presentationSignature = signature;
      refreshPresentationContent();
      syncPresentationSearch();
    }
  })().finally(() => { presentationRequest = null; });
  return presentationRequest;
}
async function loadMore(direction = 1) {
  if (searchComposing || !data || loadingMore || app.getAttribute('aria-busy') === 'true') return;
  const firstPage = data.startPage ?? data.page, key = state.mode === 'schema' ? 'fields' : 'items';
  const loaded = data[key]?.length ?? 0, last = firstPage * data.pageSize + loaded;
  if (direction < 0 ? firstPage === 0 : last >= data.total) return;
  const page = direction < 0 ? firstPage - 1 : data.page + 1, sequence = generation;
  const viewport = app.querySelector('.mb-list-viewport');
  const beforeHeight = viewport?.scrollHeight ?? 0, beforeTop = viewport?.scrollTop ?? 0;
  loadingMore = true; moreError = ''; moreController = new AbortController();
  app.querySelectorAll('[data-action="load-more"],[data-action="load-before"]').forEach(button => { button.disabled = true; });
  try {
    const result = await request({...parameters(),page:String(page),details:'0'},moreController.signal);
    if (sequence !== generation) return;
    if (result.session !== data.session || result.revision !== data.revision || result.page !== page || JSON.stringify(result.columns) !== JSON.stringify(data.columns) || JSON.stringify(result.sort) !== JSON.stringify(data.sort)) {
      state.page = 0; await load(); return;
    }
    const identity = entry => key === 'items' ? entry.key : pathKey(entry.property);
    const incoming = direction < 0 ? [...result[key],...data[key]] : [...data[key],...result[key]];
    data[key] = [...new Map(incoming.map(entry => [identity(entry),entry])).values()];
    if (direction < 0) data.startPage = page; else data.page = page;
    loadingMore = false;
    render({scrollTop:beforeTop,...(direction < 0 ? {prependHeight:beforeHeight} : {})});
  } catch (reason) {
    if (sequence === generation && reason.name !== 'AbortError') { loadingMore = false; moreError = reason.message; render(); }
  } finally { if (sequence === generation) loadingMore = false; }
}
async function inspectRecord(key) {
  controller?.abort(); moreController?.abort(); loadingMore = false; moreError = ''; const sequence = ++generation;
  controller = new AbortController(); app.setAttribute('aria-busy','true');
  try {
    const result = await request({mode:'record',key},controller.signal);
    if (sequence !== generation) return;
    if (result.session !== data.session || result.revision !== data.revision) { state.page = 0; await load(); return; }
    state.key = key; state.detail = 'properties'; data.record = result.record; error = ''; render({resetInspector:true});
  } catch (reason) { if (sequence === generation && reason.name !== 'AbortError') { error = reason.message; render(); } }
  finally { if (sequence === generation) { app.setAttribute('aria-busy','false'); observeMore(); } }
}
async function navigate(target) {
  clearTimeout(debounce); debounce = null; controller?.abort(); moreController?.abort(); loadingMore = false; const sequence = ++generation;
  controller = new AbortController();
  app.setAttribute('aria-busy','true');
  try {
    const result = await request({mode:'record',...target},controller.signal);
    if (sequence !== generation) return;
    state.key = result.record.key; state.kind = result.record.kind; state.locateRecord = '1';
    state.type = result.record.kind === 'object' ? result.record.type : '';
    state.source = ''; state.hasField = ''; state.related = null; state.q = ''; state.page = 0; state.mode = 'items'; state.detail = 'properties';
    await load();
  } catch (reason) { if (sequence === generation && reason.name !== 'AbortError') { error = reason.message; render(); } }
  finally { if (sequence === generation) app.setAttribute('aria-busy','false'); }
}
app.addEventListener('click', event => {
  if (event.target.closest('[data-column-checkbox],[data-column-drag]')) return;
  const target = event.target.closest('[data-action]'); if (!target || target.disabled) return;
  const action = target.dataset.action; clearTimeout(debounce); debounce = null;
  if (fieldEditor?.saving) {event.preventDefault();return;}
  if (action === 'view') { const view = target.dataset.view === 'presentations' ? 'presentations' : 'model'; if (view !== state.view) { state.view = view; nav?.setPageType(view === 'presentations' ? 'presentations' : 'home'); remember(); render(); } return; }
  if (action === 'presentation-retry') { presentationSignature = ''; loadPresentations(); return; }
  if (action === 'presentation-clear') { presentationQuery = ''; render(); return; }
  if (action === 'add-field' || action === 'edit-field') { openFieldEditor(action === 'edit-field' ? target.dataset.field : null); return; }
  if (action === 'cancel-field') { closeFieldEditor(); return; }
  if (action === 'delete-field') { saveField('delete'); return; }
  if (action === 'undo-field-deletion') { undoFieldDeletion(); return; }
  if (action === 'relevance-sort') {
    const next = {...viewSettings()};delete next.sort;views[viewKey()] = next;
    fieldEditor = null;pendingFieldFocus = false;state.page = 0;state.key = '';remember(viewKey());load();return;
  }
  if (fieldEditor && ['record','navigate','reference','detail','mode','type','source','reset','related-records','show-schema','show-field','column-field','instances'].includes(action)) {fieldEditor = null;pendingFieldFocus = false;}
  if (action === 'add-relation' || action === 'edit-relation') { openRelationEditor(target.dataset.relation); return; }
  if (action === 'cancel-relation') { closeRelationEditor(); return; }
  if (action === 'remove-relation') { removeRelation(target.dataset.relation); return; }
  if (action === 'related-records') {
    const rule = viewSettings().relations?.find(item => item.id === target.dataset.relation), record = data.items?.find(item => item.key === target.dataset.key);
    if (!rule || !record) return;
    Object.assign(state,{kind:'object',type:rule.targetType,mode:'items',source:'',q:'',page:0,key:'',hasField:'',related:{property:rule.property,id:record.id}}); load(); return;
  }
  if (action === 'move-column') { moveColumn(target.dataset.column,Number(target.dataset.direction)); return; }
  if (action === 'sort') {
    const field = JSON.parse(target.dataset.sort), active = sortSettings();
    const same = active && JSON.stringify(active.field) === JSON.stringify(field);
    const next = {...viewSettings()};
    if (same && active.direction === -1) delete next.sort;
    else next.sort = {field,direction:same ? -1 : 1};
    views[viewKey()] = next; state.page = 0; remember(viewKey()); load(); return;
  }
  if (action === 'reset-view') { delete views[viewKey()]; state.page = 0; state.focusField = ''; remember(viewKey()); load(); return; }
  if (action === 'load-more' || action === 'load-before') { loadMore(action === 'load-before' ? -1 : 1); return; }
  if (action === 'detail') { state.detail = target.dataset.detail; render(); return; }
  if (action === 'field') { state.field = pathKey(fieldPath(data.fields[Number(target.dataset.index)])); render(); return; }
  if (action === 'reference') { navigate({id:target.dataset.id}); return; }
  if (action === 'navigate') { navigate({key:target.dataset.key}); return; }
  if (action === 'record') { saveNotice = ''; inspectRecord(target.dataset.key); return; }
  else if (action === 'mode') { state.mode = target.dataset.mode; state.q = ''; state.hasField = ''; state.page = 0; }
  else if (action === 'type') { Object.assign(state,{kind:target.dataset.kind,type:target.dataset.type,source:'',q:'',hasField:'',related:null,page:0,key:''}); }
  else if (action === 'source') { state.source = state.source === target.dataset.source ? '' : target.dataset.source; state.page = 0; state.q = ''; }
  else if (action === 'clear-source') { state.source = ''; state.page = 0; }
  else if (action === 'clear-field') { state.hasField = ''; state.page = 0; }
  else if (action === 'clear-related') { state.related = null; state.page = 0; state.key = ''; }
  else if (action === 'reset') Object.assign(state,{kind:'all',type:'',source:'',q:'',hasField:'',related:null,page:0,key:''});
  else if (action === 'column-field') { state.field = target.dataset.field; state.focusField = state.field; state.mode = 'schema'; state.q = ''; state.page = 0; state.hasField = ''; }
  else if (action === 'show-schema' || action === 'show-field') {
    const record = data.record; state.kind = record.kind; state.type = record.kind === 'object' ? record.type : '';
    state.field = action === 'show-field' ? pathKey([Object.keys(record.props)[Number(target.dataset.index)]]) : '';
    state.focusField = state.field;
    state.mode = 'schema'; state.q = ''; state.page = 0; state.hasField = '';
  } else if (action === 'instances') {
    const field = selectedField();
    if (field.relation) {
      const paths = visiblePaths().slice(), ref = fieldPath(field);
      if (!paths.some(path => pathKey(path) === pathKey(ref)) && paths.length < 64) paths.push(ref);
      views[viewKey()] = {...viewSettings(),columns:paths}; remember(viewKey()); state.hasField = '';
    } else state.hasField = pathKey(field.property);
    state.mode = 'items'; state.q = ''; state.page = 0; state.key = '';
  }
  load();
});
app.addEventListener('change', event => {
  if (event.target.matches('[data-field-input]') && fieldEditor) {
    const key = event.target.dataset.fieldInput;
    if (key === 'source') {fieldEditor.source = event.target.value === '' ? -1 : Number(event.target.value);fieldEditor.error = '';render();}
    else if (key === 'field' || key === 'value') fieldEditor[key] = event.target.value;
    return;
  }
  if (event.target.matches('[data-relation-input]') && relationEditor) {
    const key = event.target.dataset.relationInput;
    relationEditor[key] = key === 'property' ? JSON.parse(event.target.value || '[]') : event.target.value;
    if (key === 'targetType') { relationEditor.property = []; loadRelationOptions(); }
    else app.querySelector('[data-relation-form] button[type=submit]').disabled = !validRule(relationEditor) || relationEditor.loading;
    return;
  }
  if (event.target.matches('[data-column-checkbox]')) {
    clearTimeout(debounce); debounce = null;
    const key = event.target.dataset.columnCheckbox, path = JSON.parse(key), paths = visiblePaths().slice();
    if (event.target.checked) { if (paths.length >= 64) { render(); return; } if (!paths.some(entry => pathKey(entry) === key)) paths.push(path); }
    else { const index = paths.findIndex(entry => pathKey(entry) === key); if (index >= 0) paths.splice(index,1); }
    chooseColumns(paths,key); return;
  }
  const preference = event.target.dataset.preference;
  if (preference === 'theme') selectTheme(event.target.value);
  else if (preference === 'locale') { state.locale = event.target.value; savePreference('locale', state.locale); nav?.setLocale(state.locale); render(); }
  else if (preference === 'source') { state.source = event.target.value; state.page = 0; load(); }
});
app.addEventListener('dragstart',event => {
  const handle = event.target.closest('[data-column-drag]'); if (!handle) return;
  draggedColumn = handle.dataset.columnDrag;
  event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain',draggedColumn);
});
app.addEventListener('dragover',event => {
  if (!draggedColumn) return;
  const row = event.target.closest('tr[data-field-key]');
  app.querySelectorAll('.mb-column-drop').forEach(node => node.classList.remove('mb-column-drop'));
  if (!row || !visiblePaths().some(path => pathKey(path) === row.dataset.fieldKey)) return;
  event.preventDefault(); event.dataTransfer.dropEffect = 'move'; row.classList.add('mb-column-drop');
});
app.addEventListener('drop',event => {
  const source = draggedColumn, row = event.target.closest('tr[data-field-key]');
  draggedColumn = null; app.querySelectorAll('.mb-column-drop').forEach(node => node.classList.remove('mb-column-drop'));
  if (!source || !row) return;
  const paths = visiblePaths().slice(), from = paths.findIndex(path => pathKey(path) === source), to = paths.findIndex(path => pathKey(path) === row.dataset.fieldKey);
  if (from < 0 || to < 0) return;
  event.preventDefault();
  const bounds = row.getBoundingClientRect(), after = event.clientY > bounds.top + bounds.height / 2;
  const [path] = paths.splice(from,1), destination = to + (after ? 1 : 0) - (from < to + (after ? 1 : 0) ? 1 : 0);
  paths.splice(destination,0,path); chooseColumns(paths,source);
});
app.addEventListener('dragend',() => { draggedColumn = null; app.querySelectorAll('.mb-column-drop').forEach(node => node.classList.remove('mb-column-drop')); });
function pauseSearchLoads() {
  ++generation; controller?.abort(); moreController?.abort(); loadingMore = false;
  infiniteObserver?.disconnect(); app.setAttribute('aria-busy','false');
}
function beginSearchComposition() {
  if (searchComposing) return;
  searchComposing = true; clearTimeout(debounce); debounce = null; pauseSearchLoads();
}
function queueSearch(value) {
  if (state.mode === 'items' && state.q !== value) {state.key = '';if (!fieldEditor?.saving) {fieldEditor = null;pendingFieldFocus = false;}}
  clearTimeout(debounce); state.q = value; state.page = 0; pauseSearchLoads();
  debounce = setTimeout(() => {debounce = null;load();},150);
}
app.addEventListener('compositionstart',event => {if (event.target.matches('input[type=search]')) beginSearchComposition();});
app.addEventListener('compositionend',event => {
  if (!event.target.matches('input[type=search]')) return;
  searchComposing = false; queueSearch(event.target.value);
});
app.addEventListener('focusout',event => {
  if (searchComposing && event.target.matches('input[type=search]')) {searchComposing = false;queueSearch(event.target.value);}
});
app.addEventListener('input', event => {
  if (event.target.matches('[data-presentation-search]')) { presentationQuery = event.target.value; refreshPresentationContent(); return; }
  if (event.target.matches('[data-field-input]') && fieldEditor) { const key = event.target.dataset.fieldInput; if (key === 'field' || key === 'value') fieldEditor[key] = event.target.value; return; }
  if (event.target.matches('[data-relation-input="name"]') && relationEditor) {relationEditor.name = event.target.value;app.querySelector('[data-relation-form] button[type=submit]').disabled = !validRule(relationEditor) || relationEditor.loading;return;}
  if (!event.target.matches('input[type=search]')) return;
  if (searchComposing || event.isComposing) {beginSearchComposition();return;}
  queueSearch(event.target.value);
});
app.addEventListener('submit',event => {
  if (event.target.matches('[data-field-form]')) {event.preventDefault();saveField();}
  if (event.target.matches('[data-relation-form]')) {event.preventDefault();saveRelation();}
});
app.addEventListener('keydown',event => {
  if (!fieldEditor || !event.target.closest('[data-field-form]') || event.isComposing || event.keyCode === 229) return;
  if (event.key === 'Escape') {event.preventDefault();closeFieldEditor();}
  if (event.key !== 'Enter' || fieldEditor.saving) return;
  if (event.shiftKey && event.target.matches('input[data-field-input="value"]') && fieldEditor.type === 'text') {
    event.preventDefault();
    const input = event.target, start = input.selectionStart, end = input.selectionEnd;
    fieldEditor.value = input.value.slice(0,start)+'\n'+input.value.slice(end); render();
    const textarea = app.querySelector('textarea[data-field-input="value"]');
    textarea?.focus({preventScroll:true}); textarea?.setSelectionRange(start+1,start+1);
  } else if (event.ctrlKey || event.metaKey || event.target.matches('input[data-field-input="value"]') && !event.shiftKey) {
    event.preventDefault();saveField();
  }
});
window.addEventListener(localeChange,({detail}) => {
  if (detail && detail !== state.locale) { state.locale = detail; render(); }
});
window.addEventListener(themeChange,applyTheme);
window.addEventListener('storage', event => {
  if (event.key === storageKey) {
    const before = JSON.stringify(viewSettings()), latest = normalizedViews(readSaved(storageKey).views);
    Object.keys(views).forEach(key => delete views[key]); Object.assign(views,latest);
    if (JSON.stringify(viewSettings()) !== before) { state.page = 0; load(); }
    return;
  }
  if (event.key !== preferenceKey && event.key !== null) return;
  const {locale} = readPreferences();
  if (['zh','en'].includes(locale) && locale !== state.locale) { state.locale = locale; render(); }
});
const poll = setInterval(async () => {
  if (polling || searchComposing || fieldEditor || document.hidden || app.getAttribute('aria-busy') === 'true' || loadingMore || debounce) return;
  polling = true;
  try {
    const response = await fetch(`/api/status?${new URLSearchParams({project})}`), body = await response.json();
    if (body.ok && (!data || body.status.session !== data.session || body.status.revision !== data.revision || body.status.stale !== data.stale || body.status.diagnosticCount !== data.diagnosticCount)) { state.page = 0; await load(); }
    else if (body.ok) refreshReferences();
  } catch { /* Keep the current publication during a transient disconnect. */ }
  finally { polling = false; }
},2500);
const presentationPoll = setInterval(() => {
  if (!document.hidden && !searchComposing) loadPresentations();
},5000);
document.addEventListener('visibilitychange',() => { if (!document.hidden) loadPresentations(); });
window.addEventListener('pagehide',() => { clearInterval(poll); clearInterval(presentationPoll); clearTimeout(debounce); controller?.abort(); moreController?.abort(); infiniteObserver?.disconnect(); },{once:true});
render(); loadPresentations(); load();
