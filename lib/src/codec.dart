import 'dart:convert';

import 'core/parser.dart';
import 'core/unicode.dart';

/// Wire documents reuse CEP syntax. JSON is detected from its leading token;
/// malformed JSON objects are never silently reinterpreted as another format.
dynamic decodeDocument(String source, {String path = '<input>'}) {
  if (utf8.encode(source).length > 1024 * 1024) {
    throw ModelError('INPUT_TOO_LARGE', 'Input exceeds 1 MiB.');
  }
  if (source.startsWith('\ufeff')) source = source.substring(1);
  final text = source.trim();
  if (text.isEmpty) throw ModelError('INVALID_INPUT', 'Input is empty.');
  if (text.startsWith('{')) return jsonDecode(text);
  if (text.startsWith('[') ||
      text.startsWith('"') ||
      text == 'true' ||
      text == 'false' ||
      text == 'null' ||
      RegExp(r'^-?[0-9]').hasMatch(text)) {
    try {
      return jsonDecode(text);
    } on FormatException {
      if (!text.startsWith('[')) rethrow;
      source = 'Value Payload\n  value: $text';
    }
  } else {
    final meaningful = const LineSplitter()
        .convert(source)
        .where((line) =>
            line.trim().isNotEmpty && !line.trimLeft().startsWith('#'))
        .toList();
    if (meaningful.isEmpty)
      throw ModelError('INVALID_INPUT', 'Input has no values.');
    final header = meaningful.first.trim().split(RegExp(r'\s+'));
    if (!(header.length == 2 && header.every(validIdentifier))) {
      final nested = meaningful
          .map((line) => RegExp(r'^[ \t]*').stringMatch(line)!)
          .where((prefix) => prefix.isNotEmpty);
      final unit = nested.isEmpty ? '  ' : nested.first;
      source =
          'Request Payload\n${const LineSplitter().convert(source).map((line) => '$unit$line').join('\n')}';
    }
  }
  final declarations = ModelParser(path, source, '', maxValueDepth: 64).parse();
  if (declarations.length != 1 || declarations.single['kind'] != 'object') {
    throw ModelError('INVALID_INPUT', 'A request needs one CEP document.');
  }
  final declaration = declarations.single;
  final result = <String, dynamic>{
    for (final entry in (declaration['props'] as Json).entries)
      entry.key: plainCepValue(entry.value)
  };
  if (declaration['type'] == 'Value') return result['value'];
  if (declaration['type'] == 'Create') {
    result['type'] = declaration['id'];
  }
  if (declaration['type'] == 'Update') {
    if (result.containsKey('target')) {
      throw ModelError(
          'INVALID_INPUT', 'An Update header already supplies target.');
    }
    result['target'] = declaration['id'];
  }
  // Both Update headers and request mappings with an explicit target carry
  // model values. Preserve literal maps whose keys look like reference tags.
  if (result.containsKey('target') || declaration['type'] == 'Create') {
    final values = declaration['props']['set'];
    if (values is Map && values[r'$map'] is Map)
      result['set'] = values[r'$map'];
  }
  return result;
}

dynamic plainCepValue(dynamic value) {
  if (value is Map) {
    final contents = value.length == 1 && value[r'$map'] is Map
        ? value[r'$map'] as Map
        : value;
    return <String, dynamic>{
      for (final entry in contents.entries)
        entry.key as String: plainCepValue(entry.value)
    };
  }
  if (value is List) return value.map(plainCepValue).toList();
  return value;
}

String outputFormat(dynamic value) {
  if (value == null) return 'cep';
  if (value == 'cep' || value == 'json') return value as String;
  throw ModelError('INVALID_FORMAT', 'Output format must be cep or json.');
}

String encodeDocument(dynamic value, {String format = 'cep'}) {
  if (outputFormat(format) == 'json')
    return const JsonEncoder.withIndent('  ').convert(value);
  return value is Map<String, dynamic>
      ? 'Result Response\n${encodeCepFields(value, maxDepth: 64)}'
      : 'Value Response\n${encodeCepFields({'value': value}, maxDepth: 64)}';
}

String encodeCepFields(Json fields,
    {String unit = '  ',
    int level = 1,
    int maxDepth = 32,
    bool modelValues = false}) {
  final out = StringBuffer();
  String key(String value) =>
      validIdentifier(value) ? value : jsonEncode(value);
  String? scalar(dynamic value, {bool forceMap = false}) {
    if (value == null || value is bool) return '$value';
    if (value is num) {
      if (!value.isFinite || value is int && value.abs() > 9007199254740991) {
        throw ModelError(
            'INVALID_VALUE', 'Number outside supported CEP range.');
      }
      return jsonEncode(value);
    }
    if (value is String) {
      final quoted = value.isEmpty ||
          value.trim() != value ||
          value.codeUnits.any((char) => char < 32) ||
          value.contains(RegExp(r'[,\[\]"]')) ||
          ['true', 'false', 'null', '|'].contains(value) ||
          RegExp(r'^(?:["@\[{#]|-?[0-9])').hasMatch(value);
      return quoted ? jsonEncode(value) : value;
    }
    if (value is Map &&
        !forceMap &&
        value.length == 1 &&
        value[r'$ref'] is String &&
        validIdentifier(value[r'$ref'])) return '@${value[r'$ref']}';
    if (value is Map && value.isEmpty) return '{}';
    if (value is List && value.isEmpty) return '[]';
    return null;
  }

  void write(dynamic value, String prefix, int depth) {
    if (depth > maxDepth)
      throw ModelError('INVALID_VALUE', 'Value nesting exceeds $maxDepth.');
    if (value is String &&
        value.contains('\n') &&
        value.endsWith('\n') &&
        !value.endsWith('\n\n') &&
        !value.contains('\r') &&
        !value
            .split('\n')
            .any((line) => line.isNotEmpty && line.trim().isEmpty)) {
      out.writeln('$prefix |');
      for (final line in value.substring(0, value.length - 1).split('\n'))
        out.writeln('${unit * (depth + 1)}$line');
      return;
    }
    var forceMap = false;
    if (modelValues &&
        value is Map &&
        value.length == 1 &&
        value[r'$map'] is Map) {
      value = value[r'$map'];
      forceMap = true;
    }
    var atom = scalar(value, forceMap: forceMap);
    if (atom == null && value is List) {
      final atoms = value.map((entry) => scalar(entry)).toList();
      if (atoms.every((entry) => entry != null) &&
          atoms.join(', ').length < 160) {
        atom = '[${atoms.join(', ')}]';
      }
    }
    if (atom != null) {
      out.writeln('$prefix $atom');
      return;
    }
    out.writeln(prefix);
    if (value is Map) {
      for (final entry in value.entries) {
        if (entry.key is! String || (entry.key as String).isEmpty) {
          throw ModelError(
              'INVALID_VALUE', 'CEP mapping keys must be nonempty text.');
        }
        write(
            entry.value, '${unit * (depth + 1)}${key(entry.key)}:', depth + 1);
      }
    } else if (value is List) {
      for (final entry in value)
        write(entry, '${unit * (depth + 1)}-', depth + 1);
    } else {
      throw ModelError('INVALID_VALUE', 'Unsupported CEP value.');
    }
  }

  for (final entry in fields.entries)
    write(entry.value, '${unit * level}${key(entry.key)}:', level);
  return out.toString();
}
