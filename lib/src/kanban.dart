import 'core/parser.dart';

/// Kanban options are part of a presentation, not model facts. Validation here
/// keeps a mistyped column, limit or status expression from reaching a browser
/// as a silently broken board. Values are still resolved by the view against
/// whatever records the query selected.
const kanbanColumnKeys = [
  'label',
  'values',
  'when',
  'wipLimit',
  'color',
  'order',
  'default',
  'description',
];

void validateKanbanOptions(Json options, {String path = ''}) {
  Never invalid(String message, [String? field]) =>
      throw ModelError('INVALID_PRESENTATION', message, {
        if (path.isNotEmpty) 'path': path,
        if (field != null) 'field': field,
        if (field != null) 'option': 'kanban.$field',
      });

  void text(String field) {
    final value = options[field];
    if (value != null && (value is! String || value.trim().isEmpty)) {
      invalid('$field must be nonempty text.', field);
    }
  }

  for (final field in [
    'statusField',
    'progressField',
    'orderField',
    'labelField',
    'summaryField',
    'dueField',
    'linkField',
    'title',
    'caption',
    'columnLabelField',
    'columnOrderField',
    'columnLimitField',
    'columnColorField',
    'columnSummaryField',
    'assigneeField',
    'priorityField',
    'tagField',
    'searchPlaceholder',
    'purpose',
  ]) {
    text(field);
  }
  for (final field in [
    'compact',
    'showTitle',
    'showHeader',
    'showStats',
    'showFilters',
    'collapsible',
    'showUnmapped',
    'inferColumns',
    'reverse',
    'showProgress'
  ]) {
    final value = options[field];
    if (value != null && value is! bool)
      invalid('$field must be a boolean.', field);
  }
  final sort = options['sort'];
  if (sort != null &&
      (sort is! String || !['order', 'due', 'progress', 'label'].contains(sort))) {
    invalid('sort must be order, due, progress or label.', 'sort');
  }
  for (final field in ['defaultColumn', 'unmappedColumn']) {
    final value = options[field];
    if (value != null && !_columnId(value))
      invalid('$field must name one column.', field);
  }
  final progressMax = options['progressMax'];
  if (progressMax != null &&
      (progressMax is! num ||
          !progressMax.isFinite ||
          progressMax <= 0 ||
          progressMax > 1000000000)) {
    invalid('progressMax must be a positive number.', 'progressMax');
  }
  for (final field in ['itemAliases', 'statusAliases']) {
    final value = options[field];
    if (value == null) continue;
    if (value is! List ||
        value.isEmpty ||
        value.length > 4 ||
        value.any((alias) => alias is! String || alias.isEmpty)) {
      invalid('$field must list one to four dataset aliases.', field);
    }
  }
  final details = options['detailFields'];
  if (details != null) {
    if (details is! List || details.length > 32) {
      invalid(
          'detailFields must be a list of at most 32 fields.', 'detailFields');
    }
    for (final detail in details) {
      if (detail is String) {
        if (detail.isEmpty)
          invalid('Detail field names must be nonempty text.', 'detailFields');
      } else if (detail is Map) {
        final field = detail['field'], label = detail['label'];
        if (detail.keys.any((key) => key != 'field' && key != 'label')) {
          invalid('detailFields entries accept only field and label.',
              'detailFields');
        }
        if (field is! String || field.isEmpty) {
          invalid('Detail field entries need a field name.', 'detailFields');
        }
        if (label != null && (label is! String || label.isEmpty)) {
          invalid('Detail labels must be nonempty text.', 'detailFields');
        }
      } else {
        invalid('detailFields entries must be field names or mappings.',
            'detailFields');
      }
    }
  }
  final badges = options['badgeFields'];
  if (badges != null) {
    if (badges is! List || badges.length > 8) {
      invalid('badgeFields must be a list of at most 8 fields.', 'badgeFields');
    }
    for (final badge in badges) {
      if (badge is String) {
        if (badge.isEmpty)
          invalid('Badge field names must be nonempty text.', 'badgeFields');
      } else if (badge is Map) {
        final field = badge['field'], label = badge['label'];
        if (badge.keys.any((key) => key != 'field' && key != 'label')) {
          invalid('badgeFields entries accept only field and label.',
              'badgeFields');
        }
        if (field is! String || field.isEmpty) {
          invalid('Badge field entries need a field name.', 'badgeFields');
        }
        if (label != null && (label is! String || label.isEmpty)) {
          invalid('Badge labels must be nonempty text.', 'badgeFields');
        }
      } else {
        invalid('badgeFields entries must be field names or mappings.',
            'badgeFields');
      }
    }
  }
  final columns = options['columns'];
  if (columns != null) {
    if (columns is! Map) {
      invalid(
          'columns must map column IDs to labels or definitions.', 'columns');
    }
    if (columns.length > 32)
      invalid('A kanban has at most 32 columns.', 'columns');
    var defaults = 0;
    for (final entry in columns.entries) {
      final id = entry.key;
      if (id is! String || !_columnId(id)) {
        invalid('Column IDs must be nonempty text of at most 64 characters.',
            'columns');
      }
      final definition = entry.value;
      if (definition is String) {
        if (definition.trim().isEmpty) {
          invalid('Column labels must be nonempty text.', 'columns');
        }
        continue;
      }
      if (definition is! Map) {
        invalid(
            'Column $id must be a label or a definition mapping.', 'columns');
      }
      for (final key in definition.keys) {
        if (key is! String || !kanbanColumnKeys.contains(key)) {
          invalid('Unknown column option: $key', 'columns.$id');
        }
      }
      final label = definition['label'];
      if (label != null && (label is! String || label.trim().isEmpty)) {
        invalid('Column $id label must be nonempty text.', 'columns.$id');
      }
      final values = definition['values'];
      if (values != null) {
        if (values is List) {
          if (values.length > 32 ||
              values.any((value) => value is Map || value is List)) {
            invalid('Column $id values must be up to 32 scalar values.',
                'columns.$id');
          }
        } else if (values is Map || values is List) {
          invalid('Column $id values must be a scalar or a list of scalars.',
              'columns.$id');
        }
      }
      final when = definition['when'];
      if (when != null) {
        if (when is! String || when.trim().isEmpty) {
          invalid(
              'Column $id when must be a nonempty expression.', 'columns.$id');
        }
        checkStatusExpression(when, path: path);
      }
      final limit = definition['wipLimit'];
      if (limit != null && (limit is! int || limit < 1 || limit > 1000)) {
        invalid('Column $id wipLimit must be an integer from 1 to 1000.',
            'columns.$id');
      }
      final color = definition['color'];
      if (color != null && (color is! String || !_hexColor(color))) {
        invalid('Column $id color must be a hex color such as #2f7d63.',
            'columns.$id');
      }
      final order = definition['order'];
      if (order != null &&
          (order is! num || !order.isFinite || order.abs() > 1000000)) {
        invalid('Column $id order must be a finite number.', 'columns.$id');
      }
      final isDefault = definition['default'];
      if (isDefault != null && isDefault is! bool) {
        invalid('Column $id default must be a boolean.', 'columns.$id');
      }
      if (isDefault == true && ++defaults > 1) {
        invalid('Only one column can be the default.', 'columns');
      }
      final description = definition['description'];
      if (description != null && description is! String) {
        invalid('Column $id description must be text.', 'columns.$id');
      }
    }
  }
  final statusMap = options['statusMap'];
  if (statusMap != null) {
    if (statusMap is! Map || statusMap.length > 64) {
      invalid('statusMap must map at most 64 status values to columns.',
          'statusMap');
    }
    for (final entry in statusMap.entries) {
      if (entry.key is! String || (entry.key as String).isEmpty) {
        invalid('statusMap keys must be nonempty text.', 'statusMap');
      }
      if (!_columnId(entry.value)) {
        invalid('statusMap values must name columns.', 'statusMap');
      }
    }
  }
}

/// Load-time checks know the declared datasets but not their rows. Reference
/// checks that need a status catalog run when the scene is evaluated.
void checkKanbanScene(
  Json options, {
  required Set<String> datasets,
  required List<String> statusIds,
  Set<String>? itemFields,
  String path = '',
}) {
  Never invalid(String message, [String? field]) =>
      throw ModelError('INVALID_PRESENTATION', message, {
        if (path.isNotEmpty) 'path': path,
        if (field != null) 'field': field,
        if (field != null) 'option': 'kanban.$field',
      });

  final itemAliases = _aliases(options['itemAliases'], 'items');
  for (final alias in itemAliases) {
    if (!datasets.contains(alias)) {
      invalid('No dataset is bound to item alias: $alias', 'itemAliases');
    }
  }
  if (options['statusAliases'] != null) {
    for (final alias in _aliases(options['statusAliases'], 'statuses')) {
      if (!datasets.contains(alias)) {
        invalid('No dataset is bound to status alias: $alias', 'statusAliases');
      }
    }
  }
  if (statusIds.length > 32) {
    invalid('A kanban has at most 32 columns; narrow the statuses query.',
        'statusAliases');
  }
  final columns = options['columns'];
  final declared =
      columns is Map ? columns.keys.whereType<String>().toSet() : <String>{};
  final baseColumns = <String>{...statusIds, ...declared};
  if (baseColumns.length > 32) {
    invalid('A kanban has at most 32 columns; narrow the statuses query.',
        'columns');
  }
  // Without a catalog or declared columns the view infers lanes from cards.
  // statusMap targets are the only columns knowable before records are read.
  final statusMap = options['statusMap'];
  final mapped = <String>{};
  if (statusMap is Map) {
    for (final value in statusMap.values) {
      if (value is String) mapped.add(value);
    }
  }
  if (baseColumns.isNotEmpty) {
    for (final value in mapped) {
      if (!baseColumns.contains(value)) {
        invalid('statusMap names an undeclared column: $value', 'statusMap');
      }
    }
  }
  final known = <String>{...baseColumns, ...mapped};
  for (final field in ['defaultColumn', 'unmappedColumn']) {
    final value = options[field];
    if (value is String && !known.contains(value)) {
      invalid('$field names an undeclared column: $value', field);
    }
  }
  final defaultColumn = options['defaultColumn'];
  final defaultFlagged = <String>[];
  if (columns is Map) {
    for (final entry in columns.entries) {
      final value = entry.value;
      if (value is Map && value['default'] == true)
        defaultFlagged.add(entry.key as String);
    }
  }
  if (defaultFlagged.length > 1) {
    invalid('Only one column can be the default.', 'columns');
  }
  if (defaultColumn != null &&
      defaultFlagged.isNotEmpty &&
      defaultColumn != defaultFlagged.single) {
    invalid('defaultColumn conflicts with the column marked default.',
        'defaultColumn');
  }
  final fields = <String>{};
  if (columns is Map) {
    for (final entry in columns.entries) {
      final value = entry.value;
      if (value is! Map) continue;
      final when = value['when'];
      if (when is String) fields.addAll(expressionFields(when, path: path));
    }
  }
  for (final field in [
    'statusField',
    'progressField',
    'orderField',
    'labelField',
    'summaryField',
    'dueField',
    'linkField',
    'assigneeField',
    'priorityField',
    'tagField',
  ]) {
    final value = options[field];
    if (value is String) fields.add(value);
  }
  final details = options['detailFields'];
  if (details is List) {
    for (final detail in details) {
      if (detail is String) fields.add(detail);
      if (detail is Map && detail['field'] is String) {
        fields.add(detail['field'] as String);
      }
    }
  }
  final badges = options['badgeFields'];
  if (badges is List) {
    for (final badge in badges) {
      if (badge is String) fields.add(badge);
      if (badge is Map && badge['field'] is String) {
        fields.add(badge['field'] as String);
      }
    }
  }
  if (itemFields != null) {
    for (final field in fields) {
      if (field.startsWith(r'$')) continue;
      if (!itemFields.contains(field)) {
        invalid(
            'Kanban field is not a property of the selected records: $field'
                '${_suggestion(field, itemFields)}',
            'statusField');
      }
    }
  }
}

List<String> _aliases(dynamic value, String fallback) => value is List
    ? [
        for (final alias in value)
          if (alias is String) alias
      ]
    : [fallback];

bool _columnId(dynamic value) =>
    value is String &&
    value.trim().isNotEmpty &&
    value.length <= 64 &&
    !value.contains(RegExp(r'[\x00-\x1f\x7f]'));

bool _hexColor(String value) => RegExp(r'^#[0-9a-fA-F]{3,8}$').hasMatch(value);

String _suggestion(String field, Set<String> names) {
  String? best;
  var distance = 3;
  for (final name in names) {
    final candidate = _distance(field, name);
    if (candidate < distance) {
      distance = candidate;
      best = name;
    }
  }
  return best == null ? '' : '. Did you mean $best?';
}

int _distance(String a, String b) {
  final left = a.runes.toList(), right = b.runes.toList();
  var previous = List<int>.generate(right.length + 1, (index) => index);
  for (var row = 1; row <= left.length; row++) {
    final current = <int>[row, ...List<int>.filled(right.length, 0)];
    for (var column = 1; column <= right.length; column++) {
      current[column] = [
        previous[column] + 1,
        current[column - 1] + 1,
        previous[column - 1] + (left[row - 1] == right[column - 1] ? 0 : 1),
      ].reduce((first, second) => first < second ? first : second);
    }
    previous = current;
  }
  return previous.last;
}

// ---------------------------------------------------------------------------
// Status expressions are a small, side-effect-free condition language. The
// browser compiles the same grammar to a predicate; this parser only proves the
// source is valid and collects the record fields it reads.

const _fieldFunctions = {
  'empty',
  'missing',
  'contains',
  'startsWith',
  'endsWith',
  'length'
};
const _functions = {'field', ..._fieldFunctions};

Set<String> expressionFields(String source, {String path = ''}) {
  final parser = _StatusParser(source, path);
  final fields = parser.parse();
  return fields;
}

void checkStatusExpression(String source, {String path = ''}) {
  expressionFields(source, path: path);
}

class _Token {
  _Token(this.kind, this.text, this.offset, [this.value]);
  final String kind, text;
  final int offset;
  final dynamic value;
}

class _StatusParser {
  _StatusParser(this.source, this.path) {
    if (source.trim().isEmpty) {
      _fail('Status expressions cannot be empty.', 0);
    }
    if (source.length > 512) {
      _fail('Status expressions are limited to 512 characters.', 0);
    }
    _tokens = _tokenize(source);
  }

  final String source, path;
  late final List<_Token> _tokens;
  int _index = 0, _depth = 0;
  final _fields = <String>{};

  Set<String> parse() {
    _parseOr();
    if (!_eof) _fail('Unexpected token: ${_peek.text}', _peek.offset);
    return _fields;
  }

  _Token get _peek => _tokens[_index];
  bool get _eof => _peek.kind == 'eof';

  bool _match(String text) {
    if (_peek.text == text ||
        (_peek.kind == 'identifier' && _peek.text == text)) {
      _index++;
      return true;
    }
    return false;
  }

  bool _peekIs(String text) =>
      _peek.text == text || (_peek.kind == 'identifier' && _peek.text == text);

  void _expect(String text, String message) {
    if (!_match(text)) _fail(message, _peek.offset);
  }

  void _parseOr() {
    _parseAnd();
    while (_match('||') || _match('or')) {
      _parseAnd();
    }
  }

  void _parseAnd() {
    _parseNot();
    while (_match('&&') || _match('and')) {
      _parseNot();
    }
  }

  void _parseNot() {
    if (_match('not')) {
      _parseNot();
      return;
    }
    _parseComparison();
  }

  void _parseComparison() {
    _parseAdditive();
    const operators = {'==', '!=', '>', '<', '>=', '<='};
    if (_peekIs('in')) {
      _index++;
      _parseAdditive();
      return;
    }
    if (_peekIs('not') &&
        _index + 1 < _tokens.length &&
        _tokens[_index + 1].text == 'in') {
      _index += 2;
      _parseAdditive();
      return;
    }
    if (operators.contains(_peek.text)) {
      _index++;
      _parseAdditive();
    }
  }

  void _parseAdditive() {
    _parseMultiplicative();
    while (_match('+') || _match('-')) {
      _parseMultiplicative();
    }
  }

  void _parseMultiplicative() {
    _parseUnary();
    while (_match('*') || _match('/') || _match('%')) {
      _parseUnary();
    }
  }

  void _parseUnary() {
    if (_match('!') || _match('-') || _match('+')) {
      _parseUnary();
      return;
    }
    _parsePrimary();
  }

  void _parsePrimary() {
    if (++_depth > 32)
      _fail('Status expression nesting is too deep.', _peek.offset);
    try {
      final token = _peek;
      if (token.kind == 'number' || token.kind == 'string') {
        _index++;
        return;
      }
      if (token.kind == 'eof') _fail('Expected a value.', token.offset);
      if (token.text == '(') {
        _index++;
        _parseOr();
        _expect(')', 'Expected a closing parenthesis.');
        return;
      }
      if (token.text == '[') {
        _index++;
        if (_match(']')) return;
        _parseOr();
        while (_match(',')) {
          if (_peekIs(']')) break;
          _parseOr();
        }
        _expect(']', 'Expected a closing list bracket.');
        return;
      }
      if (token.kind != 'identifier') {
        _fail('Unexpected token: ${token.text}', token.offset);
      }
      final name = token.text;
      _index++;
      if (name == 'true' ||
          name == 'false' ||
          name == 'null' ||
          name == 'undefined') return;
      if (name == 'and' || name == 'or' || name == 'not' || name == 'in') {
        _fail('Unexpected keyword: $name', token.offset);
      }
      if (_peekIs('(')) {
        _index++;
        if (!_functions.contains(name)) {
          _fail('Unknown status function: $name', token.offset);
        }
        if (name == 'field') {
          final argument = _peek;
          if (argument.kind != 'string' ||
              argument.value is! String ||
              (argument.value as String).isEmpty) {
            _fail('field() needs one quoted field name.', argument.offset);
          }
          _fields.add((argument.value as String).split('.').first);
          _index++;
        } else {
          final arity =
              name == 'contains' || name == 'startsWith' || name == 'endsWith'
                  ? 2
                  : 1;
          _parseOr();
          for (var index = 1; index < arity; index++) {
            _expect(',', '$name() needs $arity arguments.');
            _parseOr();
          }
          if (_peekIs(','))
            _fail('$name() needs $arity arguments.', _peek.offset);
        }
        _expect(')', 'Expected a closing parenthesis.');
        return;
      }
      _fields.add(name);
      return;
    } finally {
      _depth--;
    }
  }

  Never _fail(String message, int offset) => throw ModelError(
      'INVALID_PRESENTATION',
      message,
      {if (path.isNotEmpty) 'path': path, 'offset': offset});

  List<_Token> _tokenize(String text) {
    final tokens = <_Token>[];
    var index = 0;
    while (index < text.length) {
      final code = text.codeUnitAt(index);
      if (_space(code)) {
        index++;
        continue;
      }
      final start = index;
      if (_digit(code)) {
        index++;
        while (index < text.length && _digit(text.codeUnitAt(index))) {
          index++;
        }
        if (index < text.length &&
            text[index] == '.' &&
            index + 1 < text.length &&
            _digit(text.codeUnitAt(index + 1))) {
          index++;
          while (index < text.length && _digit(text.codeUnitAt(index))) {
            index++;
          }
        }
        if (index < text.length && (text[index] == 'e' || text[index] == 'E')) {
          var exponent = index + 1;
          if (exponent < text.length &&
              (text[exponent] == '+' || text[exponent] == '-')) exponent++;
          if (exponent < text.length && _digit(text.codeUnitAt(exponent))) {
            index = exponent + 1;
            while (index < text.length && _digit(text.codeUnitAt(index))) {
              index++;
            }
          }
        }
        final value = num.tryParse(text.substring(start, index));
        if (value == null || !value.isFinite) _fail('Invalid number.', start);
        tokens
            .add(_Token('number', text.substring(start, index), start, value));
        _limit(tokens, start);
        continue;
      }
      if (text[index] == '"' || text[index] == "'") {
        final quote = text[index];
        index++;
        final buffer = StringBuffer();
        var closed = false;
        while (index < text.length) {
          final character = text[index];
          if (character == quote) {
            index++;
            closed = true;
            break;
          }
          if (character == '\n' || character == '\r')
            _fail('Status strings cannot span lines.', index);
          if (character == '\\') {
            index++;
            if (index >= text.length) _fail('Unfinished string escape.', index);
            final escape = text[index];
            switch (escape) {
              case 'n':
                buffer.write('\n');
                break;
              case 'r':
                buffer.write('\r');
                break;
              case 't':
                buffer.write('\t');
                break;
              case 'u':
                if (index + 4 >= text.length)
                  _fail('Unfinished Unicode escape.', index);
                final hex = text.substring(index + 1, index + 5);
                final value = int.tryParse(hex, radix: 16);
                if (value == null) _fail('Invalid Unicode escape.', index);
                buffer.write(String.fromCharCode(value));
                index += 4;
                break;
              default:
                buffer.write(escape);
            }
            index++;
            continue;
          }
          buffer.write(character);
          index++;
        }
        if (!closed) _fail('Unclosed status string.', start);
        tokens.add(_Token(
            'string', text.substring(start, index), start, buffer.toString()));
        _limit(tokens, start);
        continue;
      }
      if (_identifierStart(code)) {
        index++;
        while (index < text.length && _identifierPart(text.codeUnitAt(index))) {
          index++;
        }
        tokens.add(_Token('identifier', text.substring(start, index), start));
        _limit(tokens, start);
        continue;
      }
      final pair =
          index + 1 < text.length ? text.substring(index, index + 2) : '';
      if (const ['&&', '||', '==', '!=', '>=', '<='].contains(pair)) {
        tokens.add(_Token('operator', pair, start));
        index += 2;
        _limit(tokens, start);
        continue;
      }
      if (const [
        '!',
        '>',
        '<',
        '+',
        '-',
        '*',
        '/',
        '%',
        '(',
        ')',
        '[',
        ']',
        ','
      ].contains(text[index])) {
        tokens.add(_Token('operator', text[index], start));
        index++;
        _limit(tokens, start);
        continue;
      }
      _fail('Invalid character in status expression: ${text[index]}', index);
    }
    tokens.add(_Token('eof', '', text.length));
    if (tokens.length > 256)
      _fail('Status expressions are limited to 256 tokens.', text.length);
    return tokens;
  }

  void _limit(List<_Token> tokens, int offset) {
    if (tokens.length > 256)
      _fail('Status expressions are limited to 256 tokens.', offset);
  }

  bool _space(int code) =>
      code == 0x20 || code == 0x09 || code == 0x0a || code == 0x0d;
  bool _digit(int code) => code >= 0x30 && code <= 0x39;
  bool _identifierStart(int code) =>
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a) ||
      code == 0x5f ||
      code == 0x24 ||
      code >= 0x80;
  bool _identifierPart(int code) =>
      _identifierStart(code) || _digit(code) || code == 0x2d;
}
