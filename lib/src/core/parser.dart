import 'dart:convert';
import 'unicode.dart';

typedef Json = Map<String, dynamic>;

String decodeModelSource(List<int> data) {
  final text = utf8.decode(data);
  return data.length >= 3 &&
          data[0] == 239 &&
          data[1] == 187 &&
          data[2] == 191 &&
          !text.startsWith('\ufeff')
      ? '\ufeff$text'
      : text;
}

/// Keep diagnostics useful even when a model has many contributing files.
Json boundedDiagnostic(Json diagnostic) {
  final result = {...diagnostic};
  for (final key in ['message', 'expected', 'actual', 'hint', 'record']) {
    final value = result[key];
    if (value is String && value.length > 1024) {
      result[key] = '${value.substring(0, 1024)}…';
      (result['truncatedFields'] ??= <String>[]).add(key);
    }
  }
  final sources = result['sources'];
  if (sources is List && sources.length > 8) {
    result['sources'] = sources.take(8).toList();
    result['sourceCount'] = sources.length;
    result['sourcesTruncated'] = true;
  }
  return result;
}

class ModelError implements Exception {
  ModelError(this.code, this.message, [this.details = const {}]);
  final String code, message;
  final Json details;
  Json toJson() => {'code': code, 'message': message, ...details};
  @override
  String toString() => '$code: $message';
}

String entityKey(String id) => 'entity:$id';
String edgeKey(String source, String target) =>
    'edge:${jsonEncode([source, target])}';
String canonical(dynamic value) {
  if (value is Map) {
    final keys = value.keys.cast<String>().toList()..sort();
    return '{${keys.map((k) => '${jsonEncode(k)}:${canonical(value[k])}').join(',')}}';
  }
  if (value is List) return '[${value.map(canonical).join(',')}]';
  if (value is num &&
      value.abs() <= 9007199254740991 &&
      value == value.truncateToDouble()) return value.toInt().toString();
  return jsonEncode(value);
}

class _Line {
  _Line(
    this.raw,
    this.number,
    this.offset, [
    this.columnBase = 0,
    String? original,
  ]) : original = original ?? raw;
  final String raw;
  final String original;
  final int number, offset, columnBase;
  _Line slice(int start, [int? end]) => _Line(
        raw.substring(start, end),
        number,
        offset + start,
        columnBase + start,
        original,
      );
  String get prefix => RegExp(r'^[ \t]*').stringMatch(raw)!;
  String get text => raw.substring(prefix.length);
  bool get ignored => text.trim().isEmpty || text.startsWith('#');
}

/// Pure parser. No filesystem, schema registry, or executable expressions.
class ModelParser {
  ModelParser(this.path, String source, this.hash,
      {this.maxValueDepth = 32, this.captureEdits = false}) {
    final hasBom = source.startsWith('\ufeff');
    if (hasBom) source = source.substring(1);
    var offset = hasBom ? 1 : 0;
    final rawLines = source.split('\n');
    for (var n = 0; n < rawLines.length; n++) {
      final raw = rawLines[n];
      lines.add(
        _Line(
          raw.endsWith('\r') ? raw.substring(0, raw.length - 1) : raw,
          n + 1,
          offset,
        ),
      );
      offset += raw.length + 1;
    }
  }
  final String path, hash;
  final int maxValueDepth;
  final bool captureEdits;
  final commentOffsets = <int>{};
  int _valueEnd = 0;
  final lines = <_Line>[];
  final declarations = <Json>[];
  int index = 0;
  String? unit;
  int ordinal = 0;
  Json? _current;

  Never fail(String message, [_Line? line, String code = 'E_SYNTAX']) {
    final at = line ?? lines[index.clamp(0, lines.length - 1)];
    throw ModelError(code, message, {'source': span(at), ...guidance(message)});
  }

  Json guidance(String message) {
    if (message.contains('ASCII colon'))
      return {
        'expected': '属性: 值',
        'hint': 'Use an ASCII colon (:) between the property name and value.',
      };
    if (message.contains('indent') || message.contains('spaces'))
      return {
        'expected': unit == '\t'
            ? 'One tab per level'
            : '${unit?.length ?? 2} spaces per level',
        'hint':
            'Use one consistent indentation unit throughout this file; align siblings.',
      };
    if (message.contains('identifier') || message.contains('property name'))
      return {
        'expected':
            'A Unicode identifier; property names may also be JSON-quoted strings',
        'hint':
            'Quote property names containing punctuation. Object IDs and categories must be identifiers.',
      };
    if (message.contains('list') || message.contains('List'))
      return {
        'expected': '[value, value] or indented - value entries',
        'hint':
            'Check brackets, quotes and commas; inline lists cannot have empty items.',
      };
    if (message.contains('string') || message.contains('numeric'))
      return {
        'expected':
            'A valid value, JSON-quoted string, or | followed by indented text',
        'hint':
            'Use double quotes and escape embedded quotes; quote numeric-looking text.',
      };
    if (message.contains('category'))
      return {
        'expected': '人物 刘备',
        'hint':
            'Start a declaration with a category and an object ID separated by whitespace.',
      };
    if (message.contains('Duplicate'))
      return {
        'hint':
            'Keep one occurrence in this declaration; combine the intended content explicitly.',
      };
    return {
      'hint':
          'Check this source range against the Cepheus syntax; fix and query again.',
    };
  }

  Json span(_Line line) {
    final leading = line.raw.trim().isEmpty ? 0 : line.prefix.length;
    final start = line.columnBase + leading;
    final excerptStart = (start - 80).clamp(0, line.original.length);
    final excerptEnd = (excerptStart + 240).clamp(0, line.original.length);
    return {
      'path': path,
      'sourceHash': hash,
      'line': line.number,
      'column': start + 1,
      'utf16Offset': line.offset + leading,
      'endLine': line.number,
      'endColumn': line.columnBase + line.raw.length + 1,
      'endUtf16Offset': line.offset + line.raw.length,
      'context': {
        'text': line.original.substring(excerptStart, excerptEnd),
        'startColumn': excerptStart + 1,
        'truncated': excerptStart > 0 || excerptEnd < line.original.length,
      },
    };
  }

  void skip() {
    while (index < lines.length && lines[index].ignored) {
      if (captureEdits && lines[index].text.startsWith('#'))
        commentOffsets.add(lines[index].offset);
      index++;
    }
  }

  int depth(_Line line) {
    final prefix = line.prefix;
    if (prefix.isEmpty) return 0;
    if (prefix.contains(' ') && prefix.contains('\t'))
      fail(
        'Do not mix tabs and spaces in indentation.',
        line.slice(0, prefix.length),
      );
    unit ??= prefix.startsWith('\t')
        ? '\t'
        : prefix.length == 2
            ? '  '
            : prefix.length == 4
                ? '    '
                : null;
    if (unit == null || prefix.replaceAll(unit!, '').isNotEmpty)
      fail(
        'Use consistent tabs, two spaces, or four spaces.',
        line.slice(0, prefix.length),
      );
    return prefix.length ~/ unit!.length;
  }

  String identifier(String text, _Line at) {
    final name = normalizeNfc(text);
    if (!validIdentifier(name)) fail('Invalid identifier.', at);
    return name;
  }

  Json record(
    String kind,
    String id,
    String type,
    _Line line, {
    String? target,
  }) =>
      {
        'key': kind == 'edge' ? edgeKey(id, target!) : entityKey(id),
        'kind': kind,
        'id': id,
        'type': type,
        if (target != null) ...{'source': id, 'target': target},
        'props': <String, dynamic>{},
        'origins': <String, dynamic>{},
        if (captureEdits) 'editRanges': <String, dynamic>{},
        'referenceOrigins': <String, dynamic>{},
        'origin': span(line),
        'ordinal': ordinal++,
      };

  List<Json> parse() {
    while (true) {
      skip();
      if (index == lines.length) break;
      final line = lines[index];
      if (depth(line) != 0) fail('Expected a top-level declaration.', line);
      final parts = line.text.trim().split(RegExp(r'\s+'));
      if (parts.length != 2) fail('Expected category and object ID.', line);
      final type = identifier(parts[0], line.slice(0, parts[0].length)),
          id = identifier(
            parts[1],
            line.slice(line.raw.indexOf(parts[1], parts[0].length)),
          );
      final item = record(type == '关系' ? 'group' : 'object', id, type, line);
      declarations.add(item);
      index++;
      var relationsSeen = false;
      while (true) {
        skip();
        if (index == lines.length || depth(lines[index]) == 0) break;
        final child = lines[index];
        if (depth(child) != 1) fail('Unexpected indentation.', child);
        if (child.text.trim() == '关系' && item['kind'] == 'object') {
          if (relationsSeen) fail('Duplicate relationship block.', child);
          relationsSeen = true;
          index++;
          final targets = <String>{};
          while (true) {
            skip();
            if (index == lines.length || depth(lines[index]) < 2) break;
            final targetLine = lines[index];
            if (depth(targetLine) != 2 || !targetLine.text.startsWith('@'))
              fail('Expected @target.', targetLine);
            final target = identifier(
              targetLine.text.substring(1).trim(),
              targetLine,
            );
            if (!targets.add(target))
              fail(
                'Duplicate relationship target.',
                targetLine,
                'E_DUPLICATE_TARGET',
              );
            final edge = record('edge', id, '', targetLine, target: target);
            (edge['referenceOrigins'] as Json)[target] = [span(targetLine)];
            declarations.add(edge);
            index++;
            while (true) {
              skip();
              if (index == lines.length || depth(lines[index]) < 3) break;
              if (depth(lines[index]) != 3)
                fail('Unexpected relationship property indentation.');
              property(edge, 3);
            }
          }
          if (targets.isEmpty)
            fail('A relationship block needs a target.', child);
        } else if (item['kind'] == 'group' && child.text.startsWith('[')) {
          _current = item;
          put(
            item,
            '成员',
            inline(
              child.text.trim(),
              child.slice(child.prefix.length, child.raw.trimRight().length),
            ),
            child,
          );
          index++;
        } else {
          property(item, 1);
        }
      }
    }
    return declarations;
  }

  void put(Json record, String key, dynamic value, _Line line) {
    final props = record['props'] as Json;
    if (props.containsKey(key))
      fail('Duplicate property: $key', line, 'E_DUPLICATE_PROPERTY');
    props[key] = value;
    (record['origins'] as Json)[key] = span(line);
    if (captureEdits)
      (record['editRanges'] as Json)[key] = {
        'start': line.offset,
        'end': line.offset + line.raw.length,
      };
  }

  (String, String) pair(_Line line) {
    var quote = false, escape = false, split = -1;
    for (var i = 0; i < line.text.length; i++) {
      final c = line.text[i];
      if (escape) {
        escape = false;
        continue;
      }
      if (c == '\\' && quote) {
        escape = true;
        continue;
      }
      if (c == '"') quote = !quote;
      if (c == ':' && !quote) {
        split = i;
        break;
      }
    }
    if (split < 1) fail('Expected property: value (ASCII colon).', line);
    final raw = line.text.substring(0, split).trim();
    String key;
    if (raw.startsWith('"')) {
      try {
        key = normalizeNfc(jsonDecode(raw) as String);
      } catch (_) {
        fail(
          'Invalid quoted property name.',
          line.slice(line.prefix.length, line.prefix.length + split),
        );
      }
    } else {
      key = identifier(
        raw,
        line.slice(line.prefix.length, line.prefix.length + raw.length),
      );
    }
    if (key.isEmpty) fail('Empty property name.', line);
    return (key, line.text.substring(split + 1).trim());
  }

  void property(Json item, int level) {
    _current = item;
    final line = lines[index];
    final (key, value) = pair(line);
    index++;
    put(item, key, valueAfter(value, level, line), line);
    if (captureEdits) {
      final end = lines[_valueEnd - 1];
      item['editRanges'][key]['end'] = end.offset + end.raw.length;
    }
  }

  dynamic valueAfter(String value, int level, _Line line) {
    if (level > maxValueDepth)
      fail('Value nesting exceeds $maxValueDepth.', line);
    if (value == '|') {
      final buffer = <String>[];
      final required = (unit ?? '  ') * (level + 1);
      _valueEnd = line.number;
      while (index < lines.length) {
        final next = lines[index];
        if (next.raw.trim().isEmpty) {
          buffer.add('');
          index++;
          continue;
        }
        if (!next.raw.startsWith(required)) break;
        buffer.add(next.raw.substring(required.length));
        _valueEnd = next.number;
        index++;
      }
      while (buffer.isNotEmpty && buffer.last.isEmpty) {
        buffer.removeLast();
      }
      return '${buffer.join('\n')}\n';
    }
    if (value.isNotEmpty) {
      _valueEnd = line.number;
      return inline(
        value,
        line.slice(
          line.raw.lastIndexOf(value),
          line.raw.lastIndexOf(value) + value.length,
        ),
      );
    }
    skip();
    if (index == lines.length || depth(lines[index]) != level + 1)
      fail('Expected an indented value.', line);
    if (lines[index].text == '-' || lines[index].text.startsWith('- ')) {
      final values = <dynamic>[];
      while (true) {
        skip();
        if (index == lines.length || depth(lines[index]) <= level) break;
        final next = lines[index];
        if (depth(next) != level + 1 ||
            !(next.text == '-' || next.text.startsWith('- ')))
          fail('Expected list item.', next);
        index++;
        values.add(valueAfter(next.text.substring(1).trim(), level + 1, next));
      }
      return values;
    }
    final map = <String, dynamic>{};
    while (true) {
      skip();
      if (index == lines.length || depth(lines[index]) <= level) break;
      final next = lines[index];
      if (depth(next) != level + 1)
        fail('Unexpected mapping indentation.', next);
      final (key, value) = pair(next);
      if (map.containsKey(key))
        fail('Duplicate mapping key.', next, 'E_DUPLICATE_PROPERTY');
      index++;
      map[key] = valueAfter(value, level + 1, next);
    }
    return {'\$map': map};
  }

  dynamic inline(String text, _Line at, [int nesting = 0]) {
    if (nesting > maxValueDepth)
      fail('Value nesting exceeds $maxValueDepth.', at);
    if (text.startsWith('"')) {
      try {
        return jsonDecode(text) as String;
      } catch (_) {
        fail('Invalid quoted string.', at);
      }
    }
    if (text.startsWith('@')) {
      final id = identifier(text.substring(1), at);
      if (_current != null) {
        final origins = _current!['referenceOrigins'] as Json;
        (origins[id] ??= <dynamic>[]).add(span(at));
      }
      return {'\$ref': id};
    }
    if (text == '{}') return {'\$map': <String, dynamic>{}};
    if (text.startsWith('[')) {
      if (!text.endsWith(']')) fail('Unclosed list.', at);
      final body = text.substring(1, text.length - 1);
      if (body.trim().isEmpty) return <dynamic>[];
      final pieces = <String>[];
      var quote = false, escaped = false, nested = 0, start = 0;
      for (var i = 0; i < body.length; i++) {
        final c = body[i];
        if (escaped) {
          escaped = false;
          continue;
        }
        if (quote && c == '\\') {
          escaped = true;
          continue;
        }
        if (c == '"') quote = !quote;
        if (!quote) {
          if (c == '[') nested++;
          if (c == ']') nested--;
          if (c == ',' && nested == 0) {
            pieces.add(body.substring(start, i).trim());
            start = i + 1;
          }
        }
      }
      pieces.add(body.substring(start).trim());
      if (quote || nested != 0 || pieces.any((v) => v.isEmpty))
        fail('Invalid list.', at);
      var position = 1;
      return pieces.map((v) {
        final start = text.indexOf(v, position);
        position = start + v.length;
        return inline(v, at.slice(start, position), nesting + 1);
      }).toList();
    }
    if (text == 'true') return true;
    if (text == 'false') return false;
    if (text == 'null') return null;
    if (RegExp(r'^-?[0-9]').hasMatch(text)) {
      if (!RegExp(
        r'^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?$',
      ).hasMatch(text))
        fail('Quote non-numeric text beginning with a number.', at);
      final number = num.tryParse(text);
      if (number == null ||
          !number.isFinite ||
          (number is int && number.abs() > 9007199254740991))
        fail('Number outside supported range.', at);
      return number;
    }
    if (text.isEmpty) fail('Empty value.', at);
    return text;
  }
}
