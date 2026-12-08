// Kanban data preparation. Columns may come from a status catalog dataset,
// declared definitions, or be inferred from card values; a card is placed by
// exact status values first, then ordered condition rules, then fallbacks.
import { isMissing } from '../../web/client.js';
import { mergedRecords, refs, identity, valueText } from './data.js';

const IDENTIFIER_START = (code) =>
  (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || code === 0x5f || code === 0x24 || code >= 0x80;
const IDENTIFIER_PART = (code) => IDENTIFIER_START(code) || (code >= 0x30 && code <= 0x39) || code === 0x2d;
const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const MAX_EXPRESSION = 512, MAX_TOKENS = 256;
const expressionCache = new Map();

function fail(message, offset = 0) {
  throw new Error(`${message}${offset > 0 ? ` (at ${offset})` : ''}`);
}

function tokenize(source) {
  if (typeof source !== 'string' || source.trim() === '') fail('Status expressions cannot be empty.');
  if (source.length > MAX_EXPRESSION) fail('Status expressions are limited to 512 characters.');
  const tokens = [];
  let index = 0;
  const push = (kind, text, offset, value) => {
    tokens.push({ kind, text, offset, value });
    if (tokens.length > MAX_TOKENS) fail('Status expressions are limited to 256 tokens.', offset);
  };
  while (index < source.length) {
    const code = source.charCodeAt(index);
    if (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) { index++; continue; }
    const start = index;
    if (code >= 0x30 && code <= 0x39) {
      index++;
      while (index < source.length && source.charCodeAt(index) >= 0x30 && source.charCodeAt(index) <= 0x39) index++;
      if (index < source.length && source[index] === '.' && index + 1 < source.length && source.charCodeAt(index + 1) >= 0x30 && source.charCodeAt(index + 1) <= 0x39) {
        index++;
        while (index < source.length && source.charCodeAt(index) >= 0x30 && source.charCodeAt(index) <= 0x39) index++;
      }
      if (index < source.length && (source[index] === 'e' || source[index] === 'E')) {
        let exponent = index + 1;
        if (exponent < source.length && (source[exponent] === '+' || source[exponent] === '-')) exponent++;
        if (exponent < source.length && source.charCodeAt(exponent) >= 0x30 && source.charCodeAt(exponent) <= 0x39) {
          index = exponent + 1;
          while (index < source.length && source.charCodeAt(index) >= 0x30 && source.charCodeAt(index) <= 0x39) index++;
        }
      }
      const text = source.slice(start, index), value = Number(text);
      if (!Number.isFinite(value)) fail('Invalid number.', start);
      push('number', text, start, value);
      continue;
    }
    if (source[index] === '"' || source[index] === "'") {
      const quote = source[index];
      index++;
      let value = '', closed = false;
      while (index < source.length) {
        const character = source[index];
        if (character === quote) { index++; closed = true; break; }
        if (character === '\n' || character === '\r') fail('Status strings cannot span lines.', index);
        if (character === '\\') {
          index++;
          if (index >= source.length) fail('Unfinished string escape.', index);
          const escape = source[index];
          if (escape === 'n') value += '\n';
          else if (escape === 'r') value += '\r';
          else if (escape === 't') value += '\t';
          else if (escape === 'u') {
            if (index + 4 >= source.length) fail('Unfinished Unicode escape.', index);
            const hex = source.slice(index + 1, index + 5);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('Invalid Unicode escape.', index);
            value += String.fromCharCode(Number.parseInt(hex, 16));
            index += 4;
          } else value += escape;
          index++;
          continue;
        }
        value += character;
        index++;
      }
      if (!closed) fail('Unclosed status string.', start);
      push('string', source.slice(start, index), start, value);
      continue;
    }
    if (IDENTIFIER_START(code)) {
      index++;
      while (index < source.length && IDENTIFIER_PART(source.charCodeAt(index))) index++;
      push('identifier', source.slice(start, index), start);
      continue;
    }
    const pair = source.slice(index, index + 2);
    if (['&&', '||', '==', '!=', '>=', '<='].includes(pair)) {
      push('operator', pair, start);
      index += 2;
      continue;
    }
    if ('!><+-*/%()[],'.includes(source[index])) {
      push('operator', source[index], start);
      index++;
      continue;
    }
    fail(`Invalid character in status expression: ${source[index]}`, index);
  }
  tokens.push({ kind: 'eof', text: '', offset: source.length });
  return tokens;
}

const FIELD_FUNCTIONS = new Set(['field', 'empty', 'missing', 'contains', 'startsWith', 'endsWith', 'length']);
const KEYWORDS = new Set(['true', 'false', 'null', 'undefined', 'and', 'or', 'not', 'in']);

class StatusExpressionParser {
  constructor(source) {
    this.tokens = tokenize(source);
    this.index = 0;
    this.depth = 0;
    this.fields = new Set();
  }

  parse() {
    const test = this.parseOr();
    if (this.peek.kind !== 'eof') fail(`Unexpected token: ${this.peek.text}`, this.peek.offset);
    return { fields: this.fields, test };
  }

  get peek() { return this.tokens[this.index]; }
  peekIs(text) { return this.peek.text === text || (this.peek.kind === 'identifier' && this.peek.text === text); }
  match(text) {
    if (this.peekIs(text)) { this.index++; return true; }
    return false;
  }
  expect(text, message) { if (!this.match(text)) fail(message, this.peek.offset); }

  parseOr() {
    let left = this.parseAnd();
    while (this.match('||') || this.match('or')) {
      const right = this.parseAnd();
      left = this.binaryShortCircuit(left, right, 'or');
    }
    return left;
  }

  parseAnd() {
    let left = this.parseNot();
    while (this.match('&&') || this.match('and')) {
      const right = this.parseNot();
      left = this.binaryShortCircuit(left, right, 'and');
    }
    return left;
  }

  parseNot() {
    if (this.match('not')) {
      const node = this.parseNot();
      return (scope) => !truthy(node(scope));
    }
    return this.parseComparison();
  }

  parseComparison() {
    const left = this.parseAdditive();
    if (this.peekIs('in')) {
      this.index++;
      const right = this.parseAdditive();
      return (scope) => membership(left(scope), right(scope));
    }
    if (this.peekIs('not') && this.tokens[this.index + 1]?.text === 'in') {
      this.index += 2;
      const right = this.parseAdditive();
      return (scope) => !membership(left(scope), right(scope));
    }
    const operator = this.peek.text;
    if (['==', '!=', '>', '<', '>=', '<='].includes(operator)) {
      this.index++;
      const right = this.parseAdditive();
      return (scope) => compare(left(scope), right(scope), operator);
    }
    return left;
  }

  parseAdditive() {
    let left = this.parseMultiplicative();
    while (this.peek.text === '+' || this.peek.text === '-') {
      const operator = this.peek.text;
      this.index++;
      const right = this.parseMultiplicative();
      left = (scope) => arithmetic(left(scope), right(scope), operator);
    }
    return left;
  }

  parseMultiplicative() {
    let left = this.parseUnary();
    while (['*', '/', '%'].includes(this.peek.text)) {
      const operator = this.peek.text;
      this.index++;
      const right = this.parseUnary();
      left = (scope) => arithmetic(left(scope), right(scope), operator);
    }
    return left;
  }

  parseUnary() {
    if (this.match('!') || this.match('-') || this.match('+')) {
      const operator = this.tokens[this.index - 1].text;
      const node = this.parseUnary();
      if (operator === '!') return (scope) => !truthy(node(scope));
      if (operator === '-') return (scope) => { const value = numeric(node(scope)); return value == null ? null : -value; };
      return (scope) => { const value = numeric(node(scope)); return value == null ? null : value; };
    }
    return this.parsePrimary();
  }

  parsePrimary() {
    if (++this.depth > 32) fail('Status expression nesting is too deep.', this.peek.offset);
    try {
      const token = this.peek;
      if (token.kind === 'number') { this.index++; const value = token.value; return () => value; }
      if (token.kind === 'string') { this.index++; const value = token.value; return () => value; }
      if (token.kind === 'eof') fail('Expected a value.', token.offset);
      if (token.text === '(') {
        this.index++;
        const node = this.parseOr();
        this.expect(')', 'Expected a closing parenthesis.');
        return node;
      }
      if (token.text === '[') {
        this.index++;
        const items = [];
        if (!this.match(']')) {
          items.push(this.parseOr());
          while (this.match(',')) {
            if (this.peekIs(']')) break;
            items.push(this.parseOr());
          }
          this.expect(']', 'Expected a closing list bracket.');
        }
        return (scope) => items.map((item) => item(scope));
      }
      if (token.kind !== 'identifier') fail(`Unexpected token: ${token.text}`, token.offset);
      const name = token.text;
      this.index++;
      if (name === 'true') return () => true;
      if (name === 'false') return () => false;
      if (name === 'null' || name === 'undefined') return () => null;
      if (KEYWORDS.has(name)) fail(`Unexpected keyword: ${name}`, token.offset);
      if (this.peekIs('(')) {
        this.index++;
        if (!FIELD_FUNCTIONS.has(name)) fail(`Unknown status function: ${name}`, token.offset);
        if (name === 'field') {
          const argument = this.peek;
          if (argument.kind !== 'string' || typeof argument.value !== 'string' || argument.value === '') {
            fail('field() needs one quoted field name.', argument.offset);
          }
          this.fields.add(argument.value.split('.')[0]);
          this.index++;
          this.expect(')', 'Expected a closing parenthesis.');
          const path = argument.value;
          return ({ record }) => readPath(record, path);
        }
        const arity = name === 'contains' || name === 'startsWith' || name === 'endsWith' ? 2 : 1;
        const argumentsList = [this.parseOr()];
        for (let index = 1; index < arity; index++) {
          this.expect(',', `${name}() needs ${arity} arguments.`);
          argumentsList.push(this.parseOr());
        }
        if (this.peekIs(',')) fail(`${name}() needs ${arity} arguments.`, this.peek.offset);
        this.expect(')', 'Expected a closing parenthesis.');
        return (scope) => callStatusFunction(name, argumentsList.map((argument) => argument(scope)));
      }
      this.fields.add(name);
      return ({ record }) => readPath(record, name);
    } finally {
      this.depth--;
    }
  }

  binaryShortCircuit(left, right, kind) {
    return kind === 'and'
      ? (scope) => truthy(left(scope)) ? right(scope) : left(scope)
      : (scope) => truthy(left(scope)) ? left(scope) : right(scope);
  }
}

function compileStatusExpression(source) {
  return new StatusExpressionParser(source).parse();
}

export function statusExpressionFields(source) {
  return [...compileStatusExpression(source).fields];
}

function compileCached(source) {
  if (expressionCache.has(source)) {
    const cached = expressionCache.get(source);
    if (cached.error) throw cached.error;
    return cached.compiled;
  }
  let entry;
  try { entry = { compiled: compileStatusExpression(source) }; }
  catch (error) { entry = { error }; }
  if (expressionCache.size >= 64) expressionCache.clear();
  expressionCache.set(source, entry);
  if (entry.error) throw entry.error;
  return entry.compiled;
}

function unwrap(value) {
  if (isMissing(value)) return null;
  return value;
}

function scalar(value) {
  value = unwrap(value);
  if (value && typeof value === 'object' && typeof value.$ref === 'string') return value.$ref;
  if (value && typeof value === 'object' && value.$map && typeof value.$map === 'object') return value.$map;
  return value;
}

function readPath(record, path) {
  let value = record;
  for (const part of String(path).split('.')) {
    value = unwrap(value);
    if (value == null) return null;
    if (Array.isArray(value)) {
      if (!/^\d+$/.test(part)) return null;
      value = value[Number(part)];
      continue;
    }
    if (typeof value !== 'object') return null;
    if (value.$map && typeof value.$map === 'object' && hasOwn(value.$map, part)) value = value.$map[part];
    else if (hasOwn(value, part)) value = value[part];
    else return null;
  }
  return unwrap(value);
}

function numeric(value) {
  value = scalar(value);
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  return null;
}

function equals(left, right) {
  left = scalar(left);
  right = scalar(right);
  if (left == null && right == null) return true; // null and undefined mean "not recorded".
  if (left == null || right == null) return false;
  if (typeof left === 'boolean' || typeof right === 'boolean') return left === right;
  const leftNumber = numeric(left), rightNumber = numeric(right);
  if (leftNumber != null && rightNumber != null) return leftNumber === rightNumber;
  if (typeof left === 'object' || typeof right === 'object') return JSON.stringify(left) === JSON.stringify(right);
  return String(left) === String(right);
}

function compare(left, right, operator) {
  left = scalar(left);
  right = scalar(right);
  if (left == null || right == null) return false;
  let a = left, b = right;
  if (typeof left === 'boolean' || typeof right === 'boolean') {
    a = Number(Boolean(left));
    b = Number(Boolean(right));
  } else {
    const leftNumber = numeric(left), rightNumber = numeric(right);
    if (leftNumber != null && rightNumber != null) { a = leftNumber; b = rightNumber; }
    else { a = String(left); b = String(right); }
  }
  switch (operator) {
    case '==': return equals(left, right);
    case '!=': return !equals(left, right);
    case '>': return a > b;
    case '<': return a < b;
    case '>=': return a >= b;
    case '<=': return a <= b;
    default: return false;
  }
}

function arithmetic(left, right, operator) {
  const a = numeric(left), b = numeric(right);
  if (a == null || b == null) return null;
  switch (operator) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/': return b === 0 ? null : a / b;
    case '%': return b === 0 ? null : a % b;
    default: return null;
  }
}

function membership(left, right) {
  right = unwrap(right);
  left = scalar(left);
  if (Array.isArray(right)) return right.some((entry) => equals(left, entry));
  if (typeof right === 'string') return String(left ?? '').includes(right);
  return false;
}

function truthy(value) {
  value = unwrap(value);
  return Boolean(value);
}

function emptyValue(value) {
  const raw = unwrap(value);
  if (raw == null) return true;
  if (typeof raw === 'string') return raw.trim() === '';
  if (Array.isArray(raw)) return raw.length === 0;
  if (typeof raw === 'object' && raw.$map && typeof raw.$map === 'object') return Object.keys(raw.$map).length === 0;
  return false;
}

function callStatusFunction(name, values) {
  const [first, second] = values;
  switch (name) {
    case 'empty': return emptyValue(first);
    case 'missing': return isMissing(first) || unwrap(first) == null;
    case 'contains':
      if (Array.isArray(unwrap(first))) return unwrap(first).some((entry) => equals(entry, second));
      if (typeof unwrap(first) === 'string') return unwrap(first).includes(String(scalar(second) ?? ''));
      return false;
    case 'startsWith': return String(scalar(first) ?? '').startsWith(String(scalar(second) ?? ''));
    case 'endsWith': return String(scalar(first) ?? '').endsWith(String(scalar(second) ?? ''));
    case 'length': {
      const value = unwrap(first);
      if (typeof value === 'string' || Array.isArray(value)) return value.length;
      if (value && typeof value === 'object') return value.$map && typeof value.$map === 'object' ? Object.keys(value.$map).length : Object.keys(value).length;
      return 0;
    }
    default: return null;
  }
}

// ---------------------------------------------------------------------------
// Board preparation

function aliases(value, fallback) {
  return Array.isArray(value) && value.length ? value.filter((entry) => typeof entry === 'string' && entry) : [fallback];
}

function missingValue(value) {
  return value == null || isMissing(value);
}

function recordOrder(record, field) {
  return missingValue(record[field]) ? null : record[field];
}

function compareOrder(left, right) {
  const absent = (value) => missingValue(value);
  if (absent(left) && absent(right)) return 0;
  if (absent(left)) return 1;
  if (absent(right)) return -1;
  const a = numeric(left), b = numeric(right);
  if (a != null && b != null) return a - b;
  return valueText(left).localeCompare(valueText(right), undefined, { numeric: true });
}

function compareColumns(left, right) {
  const byOrder = compareOrder(left.orderValue, right.orderValue);
  return byOrder || left.rank - right.rank;
}

function safeColor(value, fallback) {
  value = valueText(value);
  return /^#[0-9a-fA-F]{3,8}$/.test(value) ? value : fallback;
}

function positiveLimit(value) {
  const number = numeric(value);
  return number != null && number >= 1 && number <= 1000 ? Math.floor(number) : null;
}

function normalizeCardColumns(value) {
  if (value === 'auto') return 'auto';
  const number = numeric(value);
  if (number != null && Number.isInteger(number) && number >= 1 && number <= 6) return number;
  return null;
}

function columnLabel(record, field, fallback) {
  const label = valueText(record[field]);
  return label || fallback;
}

function valueMatches(raw, expected) {
  if (isMissing(raw) || raw == null) return expected == null;
  const actual = scalar(raw);
  if (Array.isArray(actual) || (actual && typeof actual === 'object' && actual.$map)) return false;
  if (expected == null) return false;
  if (typeof actual === 'boolean' || typeof expected === 'boolean') return actual === expected;
  const a = numeric(actual), b = numeric(expected);
  if (a != null && b != null) return a === b;
  return valueText(actual) === valueText(expected);
}

function rawStatus(record, field) {
  const value = record[field];
  return {
    missing: isMissing(value) || value == null,
    id: identity(value),
    text: valueText(value),
    value,
  };
}

function badgeSpecs(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 8).flatMap((entry) => {
    if (typeof entry === 'string' && entry) return [{ field: entry, label: entry }];
    if (entry && typeof entry === 'object' && typeof entry.field === 'string' && entry.field) {
      return [{ field: entry.field, label: typeof entry.label === 'string' && entry.label.trim() ? entry.label : entry.field }];
    }
    return [];
  });
}

function initials(value) {
  const text = valueText(value).trim();
  if (!text) return '';
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length > 1) return words.slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase();
  return Array.from(text).slice(0, 2).join('').toUpperCase();
}

function tagValues(value) {
  if (Array.isArray(value)) return value.map((entry) => valueText(entry)).filter(Boolean);
  const text = valueText(value);
  return text ? [text] : [];
}

function priorityTone(value) {
  const text = valueText(value).toLowerCase();
  if (/^(p0|p1|high|urgent|critical|blocker)$|^(高|紧急|阻塞|急)/.test(text)) return 'high';
  if (/^(p2|p3|low|minor)$|^(低|次要)/.test(text)) return 'low';
  return 'normal';
}

export function kanbanData(data, options = {}) {
  const itemAliases = aliases(options.itemAliases, 'items');
  const statusAliases = aliases(options.statusAliases, 'statuses');
  const itemsModel = mergedRecords(data, itemAliases, options.idField ?? '$id');
  const statusModel = mergedRecords(data, statusAliases, '$id');
  const partial = Object.values(data).some((dataset) => dataset?.truncated);
  const locale = String(options.locale ?? 'en');
  const zh = locale.startsWith('zh');
  const statusField = options.statusField ?? 'status';
  const progressField = options.progressField ?? 'progress';
  const orderField = options.orderField ?? 'order';
  const labelField = options.labelField ?? 'label';
  const summaryField = options.summaryField ?? 'summary';
  const dueField = options.dueField ?? 'due';
  const assigneeField = options.assigneeField;
  const priorityField = options.priorityField;
  const tagField = options.tagField;
  const rowField = options.rowField ?? options.groupField ?? assigneeField ?? null;
  const badgeFields = badgeSpecs(options.badgeFields);
  const linkField = options.linkField;
  const columnLabelField = options.columnLabelField ?? 'label';
  const columnOrderField = options.columnOrderField ?? 'order';
  const columnLimitField = options.columnLimitField ?? 'wipLimit';
  const columnColorField = options.columnColorField ?? 'color';
  const columnSummaryField = options.columnSummaryField ?? 'description';
  const progressMax = numeric(options.progressMax) ?? 100;
  const statusMap = options.statusMap && typeof options.statusMap === 'object' && !Array.isArray(options.statusMap)
    ? new Map(Object.entries(options.statusMap).filter(([key, value]) => key && typeof value === 'string')) : new Map();
  const definitions = options.columns && typeof options.columns === 'object' && !Array.isArray(options.columns)
    ? Object.entries(options.columns).slice(0, 32) : [];
  const rowDefinitions = options.rows && typeof options.rows === 'object' && !Array.isArray(options.rows)
    ? Object.entries(options.rows).slice(0, 32) : [];
  const boardCardColumns = normalizeCardColumns(options.cardColumns);
  const columns = [];
  const columnById = new Map();
  const rows = [];
  const rowById = new Map();
  const ruleErrors = [];
  const reportedRules = new Set();
  let rank = 0;
  let rowRank = 0;

  function reportRule(column, error) {
    const message = String(error?.message ?? error);
    const key = `${column}|${message}`;
    if (!reportedRules.has(key)) { reportedRules.add(key); ruleErrors.push({ column, message }); }
  }

  function addColumn(column) {
    if (columnById.has(column.id)) return columnById.get(column.id);
    column.rank = rank++;
    column.items = [];
    columns.push(column);
    columnById.set(column.id, column);
    return column;
  }

  for (const { id, record } of statusModel.records) {
    addColumn({
      id, label: columnLabel(record, columnLabelField, id), description: valueText(record[columnSummaryField]),
      color: safeColor(record[columnColorField], null), wipLimit: positiveLimit(record[columnLimitField]),
      orderValue: recordOrder(record, columnOrderField), values: [], when: null, default: false, inferred: false,
      cardColumns: null,
    });
  }
  for (const [index, [id, definition]] of definitions.entries()) {
    const spec = typeof definition === 'string' ? { label: definition } : definition && typeof definition === 'object' ? definition : {};
    const existing = columnById.get(id);
    const column = existing ?? addColumn({
      id, label: id, description: '', color: null, wipLimit: null, orderValue: 1_000_000 + index,
      values: [], when: null, default: false, inferred: false, cardColumns: null,
    });
    if (typeof spec.label === 'string' && spec.label.trim()) column.label = spec.label;
    if (typeof spec.description === 'string') column.description = spec.description;
    if (typeof spec.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(spec.color)) column.color = spec.color;
    if (typeof spec.when === 'string' && spec.when.trim()) {
      try {
        column.when = compileCached(spec.when);
      } catch (error) {
        reportRule(id, error);
        column.when = null;
      }
    }
    if (spec.values != null) column.values = Array.isArray(spec.values) ? spec.values : [spec.values];
    if (typeof spec.wipLimit === 'number') column.wipLimit = positiveLimit(spec.wipLimit);
    if (typeof spec.order === 'number' && Number.isFinite(spec.order)) column.orderValue = spec.order;
    if (spec.default === true) column.default = true;
    const colCardColumns = normalizeCardColumns(spec.cardColumns);
    if (colCardColumns != null) column.cardColumns = colCardColumns;
  }
  function addRow(row) {
    if (rowById.has(row.id)) return rowById.get(row.id);
    row.rank = rowRank++;
    rows.push(row);
    rowById.set(row.id, row);
    return row;
  }
  for (const [index, [id, definition]] of rowDefinitions.entries()) {
    const spec = typeof definition === 'string' ? { label: definition } : definition && typeof definition === 'object' ? definition : {};
    const row = addRow({
      id, label: id, description: '', color: null, orderValue: 1_000_000 + index,
      values: [], collapsed: false, inferred: false, ungrouped: false,
    });
    if (typeof spec.label === 'string' && spec.label.trim()) row.label = spec.label;
    if (typeof spec.description === 'string') row.description = spec.description;
    if (typeof spec.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(spec.color)) row.color = spec.color;
    if (spec.values != null) row.values = Array.isArray(spec.values) ? spec.values : [spec.values];
    if (typeof spec.order === 'number' && Number.isFinite(spec.order)) row.orderValue = spec.order;
    if (spec.collapsed === true) row.collapsed = true;
  }
  for (const row of rows) {
    if (row.orderValue == null) row.orderValue = row.rank;
  }
  rows.sort(compareColumns);
  for (const column of columns) {
    if (column.orderValue == null) column.orderValue = column.rank;
  }
  columns.sort(compareColumns);
  const explicitColumns = columns.length > 0;
  const autoColumns = !explicitColumns && !statusMap.size && !definitions.length;
  // Without explicit lanes, values or statusMap targets become lanes too.
  if (!explicitColumns) {
    for (const [raw, target] of statusMap) {
      if (!columnById.has(target)) addColumn({
        id: target, label: target, description: '', color: null, wipLimit: null,
        orderValue: columns.length, values: [], when: null, default: false, inferred: true,
      });
    }
  }
  const defaultColumn = typeof options.defaultColumn === 'string' ? columnById.get(options.defaultColumn) : null;
  const flaggedDefault = columns.find((column) => column.default);
  const inferColumns = options.inferColumns === true;
  const cards = [];
  const unmapped = [];
  let invalid = itemsModel.invalid + statusModel.invalid;

  function inferColumn(raw) {
    if (raw.missing || raw.id == null && raw.text === '') return null;
    const id = raw.id ?? raw.text;
    const existing = columnById.get(id);
    if (existing) return existing;
    if (id.length > 64) return null;
    return addColumn({
      id, label: raw.text || id, description: '', color: null, wipLimit: null,
      orderValue: columns.length, values: [], when: null, default: false, inferred: true,
    });
  }

  function place(card, raw) {
    if (raw.id && columnById.has(raw.id)) return columnById.get(raw.id);
    const mapKey = raw.id ?? raw.text;
    if (statusMap.has(mapKey)) {
      const target = columnById.get(statusMap.get(mapKey));
      if (target) return target;
    }
    if (raw.id != null && statusMap.has(raw.text)) {
      const target = columnById.get(statusMap.get(raw.text));
      if (target) return target;
    }
    for (const column of columns) {
      if (column.values?.some((value) => valueMatches(raw.value, value))) return column;
      if (raw.text && raw.text === column.label) return column;
    }
    for (const column of columns) {
      if (!column.when) continue;
      try {
        if (column.when.test({ record: card.record })) return column;
      } catch (error) {
        reportRule(column.id, error);
      }
    }
    if (defaultColumn) return defaultColumn;
    if (flaggedDefault) return flaggedDefault;
    if (typeof options.unmappedColumn === 'string' && columnById.has(options.unmappedColumn)) return columnById.get(options.unmappedColumn);
    return null;
  }

  function displayStatus(raw) {
    if (raw.missing) return '';
    const direct = raw.id != null ? columnById.get(raw.id) : null;
    if (direct) return direct.label;
    if (raw.text && statusMap.has(raw.text)) {
      const mapped = columnById.get(statusMap.get(raw.text));
      if (mapped) return mapped.label;
    }
    return raw.text || raw.id || '';
  }

  function addCard({ id, record }) {
    const raw = rawStatus(record, statusField);
    let column = place({ id, record }, raw);
    if (!column && (autoColumns || inferColumns)) column = inferColumn(raw);
    const progressValue = numeric(record[progressField]);
    const linkValues = (Array.isArray(record[linkField]) ? record[linkField] : [record[linkField]])
      .filter((url) => typeof url === 'string' && /^https?:\/\//i.test(url));
    const details = (options.detailFields ?? []).map((field) => ({
      label: typeof field === 'string' ? field : field.label ?? field.field,
      raw: record[typeof field === 'string' ? field : field.field],
      value: valueText(record[typeof field === 'string' ? field : field.field]),
    })).filter((detail) => detail.value);
    const assigneeName = assigneeField ? valueText(record[assigneeField]) : '';
    const priority = priorityField ? valueText(record[priorityField]) : '';
    const tags = tagField ? tagValues(record[tagField]).slice(0, 8) : [];
    const badges = badgeFields.map((badge) => ({
      field: badge.field, label: badge.label, value: valueText(record[badge.field]),
    })).filter((badge) => badge.value);
    const card = {
      id, record, members: [], groupId: null,
      label: valueText(record[labelField], id) || id,
      summary: valueText(record[summaryField]),
      type: valueText(record.$type),
      statusText: raw.missing ? '' : raw.id ?? raw.text,
      statusLabel: displayStatus(raw),
      due: valueText(record[dueField]),
      assignee: assigneeName ? { name: assigneeName, initials: initials(assigneeName) } : null,
      priority, priorityTone: priority ? priorityTone(priority) : '',
      tags, badges,
      progress: progressValue == null ? null : {
        value: progressValue,
        percent: progressMax <= 0 ? 0 : Math.max(0, Math.min(100, progressValue / progressMax * 100)),
        text: valueText(record[progressField]),
      },
      details, links: linkValues,
      orderValue: recordOrder(record, orderField),
    };
    if (column) { card.column = column.id; column.items.push(card); }
    else unmapped.push(card);
    cards.push(card);
    return card;
  }

  for (const entry of itemsModel.records) addCard(entry);
  cards.sort((left, right) => compareOrder(left.orderValue, right.orderValue));
  let omitted = 0;
  if (autoColumns && !columns.length && unmapped.length) {
    const allColumn = addColumn({
      id: '__all', label: zh ? '全部' : 'All', description: '', color: null, wipLimit: null,
      orderValue: 0, values: [], when: null, default: false, inferred: true, all: true,
    });
    for (const card of unmapped) { card.column = allColumn.id; allColumn.items.push(card); }
    unmapped.length = 0;
  }
  if (unmapped.length && options.showUnmapped !== false) {
    const unmappedColumn = addColumn({
      id: '__unmapped', label: options.unmappedLabel ?? (zh ? '未归类' : 'Unmapped'), description: '',
      color: null, wipLimit: null,
      orderValue: columns.length, values: [], when: null, default: false, inferred: true, unmapped: true,
    });
    for (const card of unmapped) { card.column = unmappedColumn.id; unmappedColumn.items.push(card); }
  } else if (unmapped.length) {
    // Hidden cards are not part of the visible board; report them instead of
    // silently treating an unclassified status as a known column.
    omitted = unmapped.length;
    for (const card of unmapped) { card.column = null; }
  }
  for (const column of columns) {
    column.items.sort((left, right) => compareOrder(left.orderValue, right.orderValue));
    column.total = column.items.length;
    column.overLimit = column.wipLimit != null && column.total > column.wipLimit;
  }
  if (options.reverse === true) columns.reverse();
  const visibleCards = cards.filter((card) => card.column != null);
  const unassignedRowLabel = typeof options.unassignedRowLabel === 'string' && options.unassignedRowLabel.trim()
    ? options.unassignedRowLabel.trim()
    : (rowField && rowField === assigneeField && !options.rowField && !options.groupField
      ? (zh ? '未指派' : 'Unassigned')
      : (zh ? '未分组' : 'Ungrouped'));
  const inferredRows = [];
  let ungroupedRow = null;

  function placeRow(record) {
    if (!rowField) return null;
    const raw = rawStatus(record, rowField);
    if (!raw.missing) {
      if (raw.id && rowById.has(raw.id)) return rowById.get(raw.id);
      for (const row of rows) {
        if (row.values?.some((value) => valueMatches(raw.value, value))) return row;
        if (raw.text && raw.text === row.label) return row;
      }
      const id = raw.id ?? raw.text;
      if (id) {
        const inferred = addRow({
          id, label: raw.text || id, description: '', color: null,
          orderValue: 2_000_000 + inferredRows.length, values: [],
          collapsed: false, inferred: true, ungrouped: false,
        });
        inferredRows.push(inferred);
        return inferred;
      }
    }
    if (!ungroupedRow) {
      ungroupedRow = {
        id: '__ungrouped', label: unassignedRowLabel, description: '', color: null,
        orderValue: 3_000_000, values: [], collapsed: false, inferred: true, ungrouped: true, rank: 3_000_000,
      };
    }
    return ungroupedRow;
  }

  for (const card of visibleCards) {
    const row = placeRow(card.record);
    card.row = row?.id ?? null;
    card.rowLabel = row?.label ?? '';
  }
  inferredRows.sort((left, right) => left.label.localeCompare(right.label, undefined, { numeric: true }));
  const explicitRows = rows.filter((row) => !row.inferred);
  const finalRows = [...explicitRows, ...inferredRows, ...(ungroupedRow ? [ungroupedRow] : [])];
  const defaultBoardMode = options.boardMode === 'columns'
    ? 'columns'
    : (options.boardMode === 'swimlanes' || options.boardMode === 'owners' || Boolean(options.rowField) || rowDefinitions.length > 0)
      ? 'swimlanes'
      : 'columns';

  return {
    items: visibleCards, columns: columns.filter((column) => column.items.length || !column.unmapped),
    rows: finalRows, rowField, defaultBoardMode, cardColumns: boardCardColumns,
    unmapped: unmapped.length && omitted === 0 ? unmapped.length : 0,
    omitted, invalid, partial, ruleErrors,
  };
}
