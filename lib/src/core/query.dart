import 'dart:convert';
import 'package:crypto/crypto.dart';
import 'parser.dart';
import 'store.dart';
import 'schema.dart';
import 'unicode.dart';

const missing = <String, dynamic>{r'$missing': true};
typedef Predicate = bool Function(Json record);

/// Data-only document queries over one synchronous published revision.
class ModelQuery {
  ModelQuery(this.store, {this.budget = const Duration(seconds: 2)});
  final ModelStore store;
  final Duration budget;
  final _watch = Stopwatch();
  static const maxBytes = 65536;
  Never invalid(String message) => throw ModelError('INVALID_QUERY', message);
  void tick() {
    if (_watch.elapsed > budget)
      throw ModelError(
        'QUERY_BUDGET_EXCEEDED',
        'Query exceeded its execution budget.',
      );
  }

  int bounded(dynamic raw, int fallback, int maximum) {
    if (raw == null) return fallback;
    if (raw is! int || raw < 1 || raw > maximum)
      invalid('Expected integer from 1 to $maximum.');
    return raw;
  }

  Json object(dynamic raw) {
    if (raw is! Map || raw.keys.any((k) => k is! String))
      invalid('Expected an object.');
    return Map<String, dynamic>.from(raw);
  }

  void keys(Map map, Iterable<String> allowed) {
    if (map.keys.any((k) => !allowed.contains(k)))
      invalid('Unknown query parameter.');
  }

  Json run(String method, Json input) {
    final allowed = switch (method) {
      'model_status' => ['diagnosticCursor', 'limit'],
      'model_get' => ['targets', 'select', 'sources'],
      'model_query' => ['query', 'sources', 'limit', 'cursor'],
      'model_describe' => [
        'section',
        'from',
        'type',
        'where',
        'limit',
        'cursor',
      ],
      'model_neighbors' => [
        'ids',
        'direction',
        'edgeWhere',
        'groupWhere',
        'includeGroups',
        'depth',
        'nodeLimit',
        'edgeLimit',
        'groupLimit',
        'membershipLimit',
      ],
      _ => throw ModelError('UNKNOWN_TOOL', method),
    };
    keys(input, ['project', 'atRevision', 'requireFresh', ...allowed]);
    for (final flag in ['requireFresh', 'sources', 'includeGroups']) {
      if (input.containsKey(flag) && input[flag] is! bool)
        invalid('$flag must be boolean.');
    }
    if (input.containsKey('atRevision') && input['atRevision'] is! int)
      invalid('atRevision must be an integer.');
    _watch
      ..reset()
      ..start();
    try {
      final state = store.status();
      if (method != 'model_status') {
        if (store.revision == 0)
          throw ModelError(
            'MODEL_NOT_READY',
            'No valid model has been published.',
            compilationDetails(state),
          );
        if (input['atRevision'] != null &&
            input['atRevision'] != store.revision)
          throw ModelError('REVISION_CHANGED', 'Model revision changed.');
        if (input['requireFresh'] == true && state['stale'] == true)
          throw ModelError(
            'MODEL_NOT_CURRENT',
            'Source changes have not been published.',
            compilationDetails(state),
          );
      }
      final result = switch (method) {
        'model_status' => status(input, state),
        'model_get' => get(input),
        'model_query' => query(input),
        'model_describe' => describe(input),
        'model_neighbors' => neighbors(input),
        _ => throw StateError('Unreachable'),
      };
      final response = {...state}
        ..remove('diagnostics')
        ..remove('stats');
      response.addAll(result);
      final encoded = jsonEncode(response);
      if (utf8.encode(encoded).length > maxBytes)
        throw ModelError(
          'FIELD_TOO_LARGE',
          'Response exceeds 64 KiB. Select fewer fields or read the source file.',
        );
      tick();
      return jsonDecode(encoded)
          as Json; // No mutable published aliases escape.
    } finally {
      _watch.stop();
    }
  }

  Json compilationDetails(Json state) {
    final all = state['diagnostics'] as List;
    final diagnostics = <dynamic>[];
    var bytes = 0;
    for (final diagnostic in all.take(10)) {
      final size = utf8.encode(jsonEncode(diagnostic)).length;
      if (bytes + size > 16384) break;
      diagnostics.add(diagnostic);
      bytes += size;
    }
    return jsonDecode(
          jsonEncode({
            'revision': state['revision'],
            'stale': state['stale'],
            'diagnostics': diagnostics,
            'diagnosticCount': state['diagnosticCount'],
            'diagnosticsTruncated':
                diagnostics.length < (state['diagnosticCount'] as int),
            'hint':
                'Fix the source diagnostics and query again. Use model_status for paginated diagnostics.',
          }),
        )
        as Json;
  }

  String cursor(int offset, String hash, {int? generation}) => base64Url.encode(
    utf8.encode(
      jsonEncode({
        'session': store.session,
        'revision': generation ?? store.revision,
        'query': hash,
        'offset': offset,
      }),
    ),
  );
  int decodeCursor(dynamic raw, String hash, {int? generation}) {
    if (raw == null) return 0;
    try {
      if (raw is! String || raw.length > 2048) invalid('Invalid cursor.');
      final data = jsonDecode(utf8.decode(base64Url.decode(raw))) as Map;
      if (data['session'] != store.session ||
          data['revision'] != (generation ?? store.revision))
        throw ModelError('REVISION_CHANGED', 'Cursor version has expired.');
      if (data['query'] != hash ||
          data['offset'] is! int ||
          data['offset'] < 0 ||
          data['offset'] > store.maxRecords * 64)
        invalid('Cursor does not match query.');
      return data['offset'] as int;
    } on ModelError {
      rethrow;
    } catch (_) {
      invalid('Invalid cursor.');
    }
  }

  Json status(Json input, Json state) {
    final all = state['diagnostics'] as List,
        limit = bounded(input['limit'], 50, 200);
    final hash = sha256.convert(utf8.encode(canonical(all))).toString();
    final offset = decodeCursor(
      input['diagnosticCursor'],
      hash,
      generation: store.generation,
    );
    final rows = <dynamic>[];
    var bytes = 0;
    for (final diagnostic in all.skip(offset).take(limit)) {
      final size = utf8.encode(jsonEncode(diagnostic)).length;
      if (bytes + size > 49152 && rows.isNotEmpty) break;
      rows.add(diagnostic);
      bytes += size;
    }
    return {
      ...state,
      'diagnostics': rows,
      'nextCursor': offset + rows.length < all.length
          ? cursor(offset + rows.length, hash, generation: store.generation)
          : null,
    };
  }

  String kind(dynamic from) => switch (from) {
    'objects' => 'object',
    'relations' => 'edge',
    'groups' => 'group',
    _ => invalid('Invalid from collection.'),
  };
  Json field(dynamic raw, String recordKind) {
    final spec = raw is String
        ? (raw.startsWith(r'$')
              ? {'meta': raw.substring(1)}
              : {'property': raw.split('.')})
        : object(raw);
    keys(spec, ['meta', 'property']);
    if (spec.containsKey('meta') == spec.containsKey('property'))
      invalid('Field needs exactly one of meta or property.');
    if (spec.containsKey('meta')) {
      final allowed = recordKind == 'edge'
          ? ['source', 'target']
          : recordKind == 'group'
          ? ['id', 'members']
          : ['id', 'type'];
      if (!allowed.contains(spec['meta'])) invalid('Invalid metadata field.');
      return spec;
    }
    final path = spec['property'];
    if (path is! List ||
        path.isEmpty ||
        path.length > 32 ||
        path.any((v) => v is! String || v.isEmpty))
      invalid('Invalid property path.');
    return {'property': path.cast<String>().map(normalizeNfc).toList()};
  }

  dynamic fieldValue(Json record, Json spec) {
    if (spec.containsKey('meta')) return record[spec['meta']];
    dynamic map = record['props'], value;
    for (final segment in spec['property'] as List) {
      if (map is! Map || !map.containsKey(segment)) return missing;
      value = map[segment];
      map = value is Map ? value[r'$map'] : null;
    }
    return value;
  }

  void validateValue(dynamic value, [int depth = 0]) {
    if (depth > 32) invalid('Value nesting exceeds 32.');
    if (value == null || value is String || value is bool) return;
    if (value is num &&
        value.isFinite &&
        (value is! int || value.abs() <= 9007199254740991))
      return;
    if (value is List) {
      for (final v in value) {
        validateValue(v, depth + 1);
      }
      return;
    }
    if (value is Map && value.length == 1) {
      if (value[r'$ref'] is String &&
          validIdentifier(normalizeNfc(value[r'$ref'] as String)))
        return;
      if (value[r'$map'] is Map) {
        for (final v in object(value[r'$map']).values) {
          validateValue(v, depth + 1);
        }
        return;
      }
    }
    invalid(
      'Invalid model value; mappings use \$map and references use \$ref.',
    );
  }

  Predicate filter(
    dynamic raw,
    String recordKind, [
    int depth = 0,
    List<int>? count,
  ]) {
    count ??= [0];
    if (raw == null)
      return (_) {
        tick();
        return true;
      };
    if (depth > 4 || ++count[0] > 64) invalid('Filter is too complex.');
    final spec = object(raw), tests = <Predicate>[];
    if (spec['field'] is Map && spec['op'] is String) {
      keys(spec, ['field', 'op', 'value']);
      if (!spec.containsKey('value') && spec['op'] != 'exists')
        invalid('Missing filter value.');
      return comparison(
        field(spec['field'], recordKind),
        spec['op'] as String,
        spec['op'] == 'exists' ? (spec['value'] ?? true) : spec['value'],
      );
    }
    for (final entry in spec.entries) {
      if (entry.key == r'$search') {
        final needle = entry.value;
        if (needle is! String || needle.trim().isEmpty || needle.length > 128)
          invalid(r'$search needs 1–128 characters of text.');
        if (++count[0] > 64) invalid('Filter is too complex.');
        tests.add(searchTest(needle.trim()));
        continue;
      }
      if ([r'$and', r'$or'].contains(entry.key)) {
        final values = entry.value;
        if (values is! List || values.isEmpty || values.length > 32)
          invalid('Logical operator requires 1–32 filters.');
        final children = values
            .map((v) => filter(v, recordKind, depth + 1, count))
            .toList();
        tests.add(
          entry.key == r'$and'
              ? (r) => children.every((p) => p(r))
              : (r) => children.any((p) => p(r)),
        );
      } else {
        final f = field(entry.key, recordKind), value = entry.value;
        if (value is Map &&
            !value.containsKey(r'$ref') &&
            !value.containsKey(r'$map')) {
          if (value.isEmpty) invalid('Empty operator expression.');
          for (final op in object(value).entries) {
            if (++count[0] > 64 || !op.key.startsWith(r'$'))
              invalid('Invalid filter operator.');
            tests.add(comparison(f, op.key.substring(1), op.value));
          }
        } else {
          if (++count[0] > 64) invalid('Filter is too complex.');
          tests.add(comparison(f, 'eq', value));
        }
      }
    }
    return (r) {
      tick();
      return tests.every((test) => test(r));
    };
  }

  Predicate comparison(Json f, String op, dynamic expected) {
    if (![
      'exists',
      'eq',
      'ne',
      'in',
      'lt',
      'lte',
      'gt',
      'gte',
      'contains',
    ].contains(op))
      invalid('Unknown operator: $op');
    if (op == 'exists') {
      if (expected is! bool) invalid('\$exists requires boolean.');
    } else if (op == 'in') {
      if (expected is! List || expected.isEmpty || expected.length > 100)
        invalid('\$in requires 1–100 values.');
      for (final v in expected) {
        validateValue(v);
      }
    } else {
      validateValue(expected);
    }
    if (['lt', 'lte', 'gt', 'gte'].contains(op) && expected is! num)
      invalid('Range comparison requires a number.');
    final String? meta = f['meta'] as String?;
    final identity =
        meta != null && const {'id', 'type', 'source', 'target'}.contains(meta);
    // The constant side never changes, so normalize or canonicalize it once
    // instead of once per record. NFC normalization allocates per call and the
    // same identities would otherwise be re-normalized for every candidate.
    bool Function(dynamic) matcher(dynamic wanted) {
      if (wanted is Map && wanted[r'$ref'] is String) {
        final reference = normalizeNfc(wanted[r'$ref'] as String);
        return (actual) => actual is Map && actual[r'$ref'] == reference;
      }
      if (identity && wanted is String) {
        final text = normalizeNfc(wanted);
        return (actual) => actual is String && actual == text;
      }
      final text = canonical(wanted);
      return (actual) => canonical(actual) == text;
    }

    // Identity metadata is normalized text, so `$in` over identities becomes a
    // set lookup instead of comparing every value for every record.
    final Set<String>? identities = op == 'in' &&
            identity &&
            (expected as List).every((v) => v is String)
        ? {for (final v in expected) normalizeNfc(v as String)}
        : null;
    final equality = op == 'in' ? null : matcher(expected);
    final contained = op == 'contains' ? matcher(expected) : null;
    final alternatives = op == 'in' && identities == null
        ? [for (final v in expected) matcher(v)]
        : const <bool Function(dynamic)>[];

    return (record) {
      tick();
      final value = fieldValue(record, f);
      if (op == 'exists') return !identical(value, missing) == expected;
      if (identical(value, missing)) return false;
      return switch (op) {
        'eq' => equality!(value),
        'ne' => !equality!(value),
        'in' => identities != null
            ? value is String && identities.contains(value)
            : alternatives.any((alternative) => alternative(value)),
        'contains' => value is List &&
            value.any((element) => contained!(element)),
        'lt' => value is num && value < (expected as num),
        'lte' => value is num && value <= (expected as num),
        'gt' => value is num && value > (expected as num),
        'gte' => value is num && value >= (expected as num),
        _ => false,
      };
    };
  }

  /// `$search` keeps records whose identity, category, member list, edge
  /// endpoints or property *values* contain the needle. Property names stay
  /// out: matching a declared field name would return every record that
  /// declares it, which is noise for someone looking for content.
  /// It filters; it never ranks. Sort stays explicit and independent.
  Predicate searchTest(String needle) {
    final folded = normalizeNfc(needle).toLowerCase();
    return (record) {
      tick();
      final text = [
        record['id'],
        record['type'],
        record['source'],
        record['target'],
        textOfValues(record['props']),
        textOfValues(record['members']),
      ].join('\n');
      return text.toLowerCase().contains(folded);
    };
  }

  /// Flattens property values into searchable text, keeping every value
  /// (including reference identities) and dropping mapping keys.
  String textOfValues(Object? value, [int depth = 0]) {
    if (value == null) return '';
    if (value is String) return value;
    if (value is num || value is bool) return '$value';
    if (depth > 8) return '';
    if (value is List)
      return value.map((item) => textOfValues(item, depth + 1)).join('\n');
    if (value is Map)
      return value.values
          .map((item) => textOfValues(item, depth + 1))
          .join('\n');
    return '';
  }

  Iterable<Json> collection(String recordKind, dynamic type) sync* {
    if (type != null && (recordKind != 'object' || type is! String))
      invalid('type applies to objects only and must be text.');
    final keys = type == null
        ? store.byKind[recordKind]
        : store.byType[normalizeNfc(type as String)];
    for (final key in keys ?? <String>{}) {
      tick();
      yield store.record(key)!;
    }
  }

  List<Json> columns(dynamic raw, String recordKind) {
    if (raw == null)
      return [
        for (final name
            in recordKind == 'edge'
                ? ['source', 'target']
                : recordKind == 'group'
                ? ['id']
                : ['id', 'type'])
          {'meta': name},
      ];
    if (raw is! List || raw.isEmpty || raw.length > 32)
      invalid('select requires 1–32 fields.');
    return raw.map((v) => field(v, recordKind)).toList();
  }

  Json get(Json input) {
    final targets = input['targets'];
    if (targets is! List || targets.isEmpty || targets.length > 100)
      invalid('targets requires 1–100 identities.');
    final rows = <Json>[];
    for (final raw in targets) {
      tick();
      final target = object(raw);
      String key;
      if (target.length == 1 && target['id'] is String) {
        key = entityKey(normalizeNfc(target['id'] as String));
      } else if (target.length == 2 &&
          target['source'] is String &&
          target['target'] is String) {
        key = edgeKey(
          normalizeNfc(target['source'] as String),
          normalizeNfc(target['target'] as String),
        );
      } else {
        invalid('Expected id or source/target.');
      }
      final record = store.record(key);
      if (record == null) {
        rows.add({'identity': target, 'found': false});
        continue;
      }
      if (input.containsKey('select')) {
        final fields = columns(input['select'], record['kind'] as String);
        rows.add({
          'identity': target,
          'found': true,
          'columns': fields,
          'values': fields.map((f) => fieldValue(record, f)).toList(),
          if (input['sources'] == true) 'origins': record['origins'],
        });
      } else {
        rows.add({
          'identity': target,
          'found': true,
          'record': {
            for (final e in record.entries)
              if (e.key != 'key' &&
                  (input['sources'] == true ||
                      ![
                        'origins',
                        'sources',
                        'referenceOrigins',
                      ].contains(e.key)))
                e.key: e.value,
          },
        });
      }
    }
    return {'items': rows};
  }

  int compareText(String a, String b) {
    tick();
    final x = a.runes.iterator, y = b.runes.iterator;
    while (x.moveNext()) {
      if (!y.moveNext()) return 1;
      if (x.current != y.current) return x.current.compareTo(y.current);
    }
    return y.moveNext() ? -1 : 0;
  }

  int compareValue(dynamic a, dynamic b) {
    int rank(dynamic v) => identical(v, missing)
        ? 8
        : switch (valueKind(v)) {
            'number' => 0,
            'text' => 1,
            'boolean' => 2,
            'reference' => 3,
            'list' => 4,
            'map' => 5,
            _ => 7,
          };
    tick();
    final c = rank(a).compareTo(rank(b));
    if (c != 0) return c;
    if (a is num && b is num) return a.compareTo(b);
    if (a is String && b is String) return compareText(a, b);
    return compareText(canonical(a), canonical(b));
  }

  Json query(Json input) {
    final q = object(input['query']);
    keys(q, ['from', 'type', 'where', 'select', 'sort', 'aggregate']);
    final recordKind = kind(q['from']);
    if (q.containsKey('type') &&
        (recordKind != 'object' || q['type'] is! String))
      invalid('Invalid type selector.');
    final test = filter(q['where'], recordKind),
        cols = columns(q['select'], recordKind);
    final order = <(Json, int)>[];
    if (q.containsKey('sort')) {
      final sort = object(q['sort']);
      if (sort.length > 4) invalid('At most four sort fields.');
      for (final e in sort.entries) {
        if (e.value is! int || (e.value != 1 && e.value != -1))
          invalid('Sort direction must be 1 or -1.');
        order.add((field(e.key, recordKind), e.value as int));
      }
    }
    final limit = bounded(input['limit'], 50, 200);
    final hash = sha256
        .convert(
          utf8.encode(
            canonical({
              'query': q,
              'sources': input['sources'] == true,
              'project': input['project'],
            }),
          ),
        )
        .toString();
    final offset = decodeCursor(input['cursor'], hash),
        matches = collection(recordKind, q['type']).where(test);
    if (q.containsKey('aggregate')) {
      if (q.containsKey('select') || q.containsKey('sort'))
        invalid('Aggregate cannot use select/sort.');
      final spec = object(q['aggregate']);
      keys(spec, ['op', 'groupBy']);
      if (spec['op'] != 'count') invalid('Unsupported aggregate.');
      if (!spec.containsKey('groupBy'))
        return {
          'count': matches.length,
          'coverage': 'complete',
          'truncated': false,
        };
      final f = field(spec['groupBy'], recordKind), groups = <String, Json>{};
      for (final record in matches) {
        final value = fieldValue(record, f);
        if (!identical(value, missing) &&
            ['map', 'list'].contains(valueKind(value)))
          throw ModelError(
            'UNSUPPORTED_GROUP_VALUE',
            'Group by scalar fields only.',
          );
        final group = groups.putIfAbsent(
          canonical(value),
          () => {'value': value, 'count': 0},
        );
        group['count'] = (group['count'] as int) + 1;
      }
      final names = groups.keys.toList()..sort(compareText);
      return page(
        names.map((key) => groups[key]!),
        offset,
        limit,
        hash,
        'groups',
      );
    }
    final sorted = matches.toList()
      ..sort((a, b) {
        tick();
        for (final (f, direction) in order) {
          final c = compareValue(fieldValue(a, f), fieldValue(b, f));
          if (c != 0) return c * direction;
        }
        for (final name
            in recordKind == 'edge' ? ['source', 'target'] : ['id']) {
          final c = compareText(a[name] as String, b[name] as String);
          if (c != 0) return c;
        }
        return 0;
      });
    final rows = sorted.map(
      (r) => <String, dynamic>{
        'values': cols.map((f) => fieldValue(r, f)).toList(),
        if (input['sources'] == true) 'origins': r['origins'],
      },
    );
    final result = page(rows, offset, limit, hash, 'items');
    final items = result.remove('items') as List;
    return {
      ...result,
      'columns': cols,
      'rows': items.map((v) => v['values']).toList(),
      if (input['sources'] == true)
        'origins': items.map((v) => v['origins']).toList(),
    };
  }

  Json page(
    Iterable<dynamic> all,
    int offset,
    int limit,
    String hash,
    String key,
  ) {
    final rows = <dynamic>[];
    var more = false, bytes = 2048;
    for (final item in all.skip(offset)) {
      tick();
      final size = utf8.encode(jsonEncode(item)).length;
      if (rows.length == limit || bytes + size > maxBytes - 4096) {
        if (rows.isEmpty)
          throw ModelError(
            'FIELD_TOO_LARGE',
            'Projected row exceeds response budget.',
          );
        more = true;
        break;
      }
      rows.add(item);
      bytes += size;
    }
    return {
      key: rows,
      'truncated': more,
      'coverage': more ? 'page' : 'complete',
      'nextCursor': more ? cursor(offset + rows.length, hash) : null,
    };
  }

  Json describe(Json input) {
    final section = input['section'] ?? 'types', rows = <String, Json>{};
    final recordKind = kind(input['from'] ?? 'objects');
    ModelSchema? schema;
    if (input.containsKey('where') && section != 'schema') {
      invalid('where applies to the schema section only.');
    }
    if (section == 'types') {
      for (final e in store.byType.entries) {
        tick();
        rows[e.key] = {'type': e.key, 'count': e.value.length};
      }
    } else if (section == 'properties') {
      void visit(List<String> path, dynamic value) {
        tick();
        final key = canonical([path, valueKind(value)]);
        final row = rows.putIfAbsent(
          key,
          () => {'property': path, 'valueKind': valueKind(value), 'count': 0},
        );
        row['count'] = (row['count'] as int) + 1;
        if (valueKind(value) == 'map')
          for (final e in (value[r'$map'] as Map).entries) {
            visit([...path, e.key as String], e.value);
          }
      }

      for (final record in collection(recordKind, input['type'])) {
        for (final e in (record['props'] as Map).entries) {
          visit([e.key as String], e.value);
        }
      }
    } else if (section == 'schema') {
      final test = filter(input['where'], recordKind);
      schema = ModelSchema(store, tick)
        ..scan(collection(recordKind, input['type']).where(test));
    } else {
      invalid('Unknown describe section.');
    }
    final hash = sha256
        .convert(
          utf8.encode(
            canonical({
              'section': section,
              'from': input['from'],
              'type': input['type'],
              'where': input['where'],
              'project': input['project'],
            }),
          ),
        )
        .toString();
    final offset = decodeCursor(input['cursor'], hash),
        names = (schema?.fields.keys ?? rows.keys).toList()..sort(compareText);
    final result = page(
      names.map((k) => schema == null ? rows[k]! : schema.field(k)),
      offset,
      bounded(input['limit'], 50, 200),
      hash,
      'items',
    );
    if (schema != null) {
      result.addAll({
        'schemaKind': 'observed',
        'totalRecords': schema.totalRecords,
        'fieldCount': schema.fields.length,
      });
    }
    return result;
  }

  Json neighbors(Json input) {
    final ids = input['ids'];
    if (ids is! List ||
        ids.isEmpty ||
        ids.length > 100 ||
        ids.any((v) => v is! String))
      invalid('ids requires 1–100 object IDs.');
    final depth = bounded(input['depth'], 1, 3),
        nodeLimit = bounded(input['nodeLimit'], 100, 200),
        edgeLimit = bounded(input['edgeLimit'], 200, 500),
        groupLimit = bounded(input['groupLimit'], 20, 50),
        memberLimit = bounded(input['membershipLimit'], 200, 500);
    final direction = input['direction'] ?? 'both';
    if (!['in', 'out', 'both'].contains(direction))
      invalid('Invalid direction.');
    final edgeTest = filter(input['edgeWhere'], 'edge'),
        groupTest = filter(input['groupWhere'], 'group');
    final nodes = <String, Json>{},
        edges = <String, Json>{},
        groups = <String, Json>{};
    final memberships = <Json>[], visited = <String>{};
    var truncated = false;
    bool addNode(String id) {
      if (nodes.containsKey(id)) return true;
      final record = store.record(entityKey(id));
      if (record == null || record['kind'] != 'object') return false;
      if (nodes.length >= nodeLimit) {
        truncated = true;
        return false;
      }
      nodes[id] = {'id': id, 'type': record['type']};
      return true;
    }

    var frontier = ids.cast<String>().map(normalizeNfc).toSet();
    for (final id in frontier) {
      addNode(id);
    }
    for (var level = 0; level < depth; level++) {
      final next = <String>{};
      for (final id in frontier) {
        tick();
        if (!nodes.containsKey(id) || !visited.add(id)) continue;
        final edgeKeys = <String>{
          if (direction != 'in') ...?store.outgoing[id],
          if (direction != 'out') ...?store.incoming[id],
        };
        for (final key in edgeKeys) {
          final r = store.record(key)!;
          if (edges.containsKey(key) || !edgeTest(r)) continue;
          if (edges.length >= edgeLimit) {
            truncated = true;
            break;
          }
          final other =
              (r['source'] == id ? r['target'] : r['source']) as String;
          if (!addNode(other)) continue;
          edges[key] = {
            'source': r['source'],
            'target': r['target'],
            'props': r['props'],
          };
          next.add(other);
        }
        if (input['includeGroups'] != false)
          for (final key in store.memberships[id] ?? <String>{}) {
            tick();
            final r = store.record(key)!, gid = r['id'] as String;
            if (groups.containsKey(gid) || !groupTest(r)) continue;
            if (groups.length >= groupLimit) {
              truncated = true;
              break;
            }
            final all = r['members'] as List;
            var complete = true;
            for (final member in all.cast<String>()) {
              tick();
              if (memberships.length >= memberLimit || !addNode(member)) {
                complete = false;
                truncated = true;
                continue;
              }
              memberships.add({'group': gid, 'member': member});
              next.add(member);
            }
            groups[gid] = {
              'id': gid,
              'props': r['props'],
              'memberCount': all.length,
              'membersComplete': complete,
            };
          }
      }
      frontier = next;
    }
    return {
      'nodes': nodes.values.toList(),
      'edges': edges.values.toList(),
      'groups': groups.values.toList(),
      'memberships': memberships,
      'depth': depth,
      'truncated': truncated,
      'coverage': truncated ? 'partial' : 'complete',
      'stopReason': truncated ? 'budget' : null,
    };
  }
}
