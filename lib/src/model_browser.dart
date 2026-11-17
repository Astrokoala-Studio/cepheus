import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';

import 'core/parser.dart';
import 'core/query.dart';
import 'core/schema.dart';
import 'core/store.dart';
import 'core/unicode.dart';
import 'presentation.dart';
import 'project_host.dart';
import 'browser_relations.dart';

/// Read-only, paged browser over the same published model used by CLI/MCP.
class ModelBrowser {
  ModelBrowser(this.host);
  final ProjectHost host;

  Json read(Map<String, String> input) {
    final project = input['project'];
    final runtime = host.runtime(project);
    final status = host.status(project: project);
    final store = runtime.store, query = ModelQuery(runtime.store);
    // Reuse readiness validation, including last-good publication semantics.
    query.run('model_describe', {'section': 'types', 'limit': 1});
    final watch = Stopwatch()..start();
    void tick() {
      if (watch.elapsedMilliseconds > 2000) {
        throw ModelError(
            'QUERY_BUDGET_EXCEEDED', 'Narrow the browser selection.');
      }
    }

    final mode = input['mode'] ?? 'items';
    if (!['items', 'schema', 'record', 'relation-options'].contains(mode)) {
      throw ModelError('INVALID_QUERY', 'Unknown browser mode.');
    }
    if ((input['q']?.length ?? 0) > 200) {
      throw ModelError('INVALID_QUERY', 'Search exceeds 200 characters.');
    }
    final rules = BrowserRelations.parse(input['relations'], query);
    final ruleIds = rules.map((rule) => rule['id'] as String).toSet();
    final requestedColumns = _columns(input['columns'], query, ruleIds);
    final sort = _sort(input['sort'], query, ruleIds);
    Json? selected;
    if (input['id'] != null) selected = store.record(entityKey(input['id']!));
    if (input['key'] != null) selected = store.record(input['key']!);
    final envelope = <String, dynamic>{
      'project': host.projectName(project),
      'session': status['session'],
      'revision': status['revision'],
      'stale': status['stale'],
      'diagnosticCount': status['diagnosticCount'],
    };
    if (mode == 'relation-options')
      return {
        ...envelope,
        ...BrowserRelations.options(
            store, query, tick, input['type'] ?? '', input['targetType'])
      };
    if (mode == 'record') {
      if (selected == null)
        throw ModelError('RECORD_NOT_FOUND', 'Item no longer exists.');
      return {
        ...envelope,
        'record': _record(store, selected, host.projectDirectory(project), tick)
      };
    }
    final kind = input['kind'] ?? 'all', type = input['type'] ?? '';
    if (!['all', 'object', 'edge', 'group'].contains(kind)) {
      throw ModelError('INVALID_QUERY', 'Invalid browser collection.');
    }
    final files = <String, int>{};
    final kinds = <String, int>{};
    final types = <String, int>{};
    for (final record in store.records) {
      tick();
      kinds.update(record['kind'] as String, (n) => n + 1, ifAbsent: () => 1);
      if (record['kind'] == 'object')
        types.update(record['type'] as String, (n) => n + 1, ifAbsent: () => 1);
      for (final path in (record['sources'] as List)
          .map((s) => s['path'] as String)
          .toSet()) {
        files.update(path, (n) => n + 1, ifAbsent: () => 1);
      }
    }
    List<String>? field;
    if (input['hasField']?.isNotEmpty == true) {
      final raw = jsonDecode(input['hasField']!);
      field = (query.field({'property': raw}, 'object')['property'] as List)
          .cast<String>();
    }
    final rawNeedle = normalizeNfc((input['q'] ?? '').trim()).toLowerCase();
    final needle = rawNeedle.startsWith('@') && rawNeedle.length > 1
        ? rawNeedle.substring(1)
        : rawNeedle;
    final searchRanks = <String, int>{};
    bool matchesSearch(Json record) {
      final rank = _searchRank(record, needle, tick);
      if (rank == null) return false;
      searchRanks[record['key'] as String] = rank;
      return true;
    }

    Json? related;
    if (input['related']?.isNotEmpty == true) {
      if (input['related']!.length > 4096)
        throw ModelError('INVALID_QUERY', 'Related filter exceeds 4 KiB.');
      related = query.object(jsonDecode(input['related']!));
      query.keys(related, ['property', 'id']);
      if (related['id'] is! String || (related['id'] as String).length > 2000)
        throw ModelError('INVALID_QUERY', 'Related filter needs an object ID.');
      related['property'] =
          query.field({'property': related['property']}, 'object')['property'];
    }
    final scope = store.records.where((record) {
      tick();
      return (kind == 'all' || record['kind'] == kind) &&
          (type.isEmpty ||
              record['kind'] == 'object' && record['type'] == type) &&
          ((input['source'] ?? '').isEmpty ||
              (record['sources'] as List)
                  .any((s) => s['path'] == input['source'])) &&
          (field == null ||
              !identical(
                  query.fieldValue(record, {'property': field}), missing)) &&
          (related == null ||
              BrowserRelations.referenceIds(
                      query.fieldValue(
                          record, {'property': related['property']}),
                      tick)
                  .contains(related['id'])) &&
          (mode != 'items' || needle.isEmpty || matchesSearch(record));
    }).toList();
    final neededRelations = mode == 'schema'
        ? rules
        : rules
            .where((rule) =>
                requestedColumns?.any((column) =>
                        column is Map && column['relation'] == rule['id']) ==
                    true ||
                sort?['field']['relation'] == rule['id'])
            .toList();
    final relations =
        BrowserRelations(store, query, tick, neededRelations, scope);
    var page = int.tryParse(input['page'] ?? '0');
    if (page == null || page < 0 || page > 100000)
      throw ModelError('INVALID_QUERY', 'Invalid page.');
    if (page > 0 &&
        (input['session'] != status['session'] ||
            input['revision'] != '${status['revision']}')) page = 0;
    final sortedTypes = types.keys.toList()..sort();
    final sortedFiles = files.keys.toList()..sort();
    final result = <String, dynamic>{
      ...envelope,
      'columnMode': requestedColumns == null ? 'automatic' : 'custom',
      'sort': sort,
      'overview': {
        'total': store.records.length,
        'kinds': kinds,
        'types': [
          for (final name in sortedTypes) {'name': name, 'count': types[name]}
        ],
        'sources': [
          for (final name in sortedFiles) {'path': name, 'count': files[name]}
        ],
      },
    };
    if (mode == 'schema') {
      final schema = ModelSchema(store, tick)..scan(scope);
      final tableColumns =
          _tableColumns(schema, requestedColumns, kind, type, relations);
      final columnOrder = {
        for (var i = 0; i < tableColumns.length; i++)
          _columnKey(tableColumns[i]): i
      };
      final keys = {
        ...schema.fields.keys,
        ...columnOrder.keys,
        ...relations.profiles.keys
      }.where((key) {
        final path = relations.profiles[key]?['name'] as String? ??
            (jsonDecode(key) as List).join('.');
        return needle.isEmpty || path.toLowerCase().contains(needle);
      }).toList()
        ..sort((a, b) {
          final order =
              (columnOrder[a] ?? 100000).compareTo(columnOrder[b] ?? 100000);
          return order != 0 ? order : a.compareTo(b);
        });
      final size = input['scroll'] == '1' ? 24 : 12;
      if (input['focusField']?.isNotEmpty == true) {
        final focus = canonical(jsonDecode(input['focusField']!));
        final index = keys.indexOf(focus);
        if (index >= 0) page = index ~/ size;
      }
      page = page.clamp(0, keys.isEmpty ? 0 : (keys.length - 1) ~/ size);
      result.addAll({
        'total': keys.length,
        'totalRecords': scope.length,
        'page': page,
        'pageSize': size,
        'tableColumns': tableColumns,
        'fields': [
          for (final key in keys.skip(page * size).take(size))
            relations.profiles.containsKey(key)
                ? relations.profiles[key]
                : schema.fields.containsKey(key)
                    ? schema.field(key)
                    : {
                        'property': jsonDecode(key),
                        'shape': 'unknown',
                        'valueKinds': <String, dynamic>{},
                        'presentCount': 0,
                        'missingCount': scope.length,
                        'nullCount': 0,
                        'emptyCount': 0,
                        'coverageRate': 0.0,
                        'presenceRate': 0.0,
                        'valueCount': 0,
                      }
        ],
      });
    } else {
      scope.sort((a, b) {
        tick();
        if (sort != null) {
          final av = _sortValue(a, sort['field'] as Json, query, relations),
              bv = _sortValue(b, sort['field'] as Json, query, relations);
          int rank(dynamic value) => identical(value, missing)
              ? 2
              : value == null
                  ? 1
                  : 0;
          final unavailable = rank(av).compareTo(rank(bv));
          if (unavailable != 0) return unavailable;
          final comparison =
              query.compareValue(av, bv) * (sort['direction'] as int);
          if (comparison != 0) return comparison;
        }
        if (searchRanks.isNotEmpty) {
          final relevance =
              searchRanks[a['key']]!.compareTo(searchRanks[b['key']]!);
          if (relevance != 0) return relevance;
        }
        return (a['key'] as String).compareTo(b['key'] as String);
      });
      final columns = requestedColumns?.isEmpty == true ||
              requestedColumns == null && type.isEmpty && kind == 'all'
          ? <Json>[]
          : _tableColumns(ModelSchema(store, tick)..scan(scope),
              requestedColumns, kind, type, relations);
      final size = input['scroll'] == '1'
          ? (160 ~/ (columns.length < 4 ? 4 : columns.length)).clamp(2, 40)
          : 8;
      if (input['locateRecord'] == '1' && selected != null) {
        final index =
            scope.indexWhere((record) => record['key'] == selected!['key']);
        if (index >= 0) page = index ~/ size;
      }
      page = page.clamp(0, scope.isEmpty ? 0 : (scope.length - 1) ~/ size);
      final visible = scope.skip(page * size).take(size).toList();
      if (selected == null || !scope.any((r) => r['key'] == selected!['key']))
        selected = visible.firstOrNull;
      result.addAll({
        'total': scope.length,
        'page': page,
        'pageSize': size,
        'columns': columns,
        'items': [
          for (final record in visible)
            {
              ..._summary(record),
              'values': [
                for (final column in columns)
                  column['relation'] != null
                      ? {
                          ..._preview(relations.value(
                              record, column['relation'] as String)),
                          'relation': column['relation'],
                          'matchCount': relations.count(
                              record, column['relation'] as String),
                          'display': column['rule']['display'],
                        }
                      : _preview(query
                          .fieldValue(record, {'property': column['property']}))
              ],
            }
        ],
        'record': selected == null || input['details'] == '0'
            ? null
            : _record(store, selected, host.projectDirectory(project), tick),
      });
    }
    tick();
    if (utf8.encode(jsonEncode(result)).length > 256 * 1024)
      throw ModelError('FIELD_TOO_LARGE',
          'Browser response exceeds 256 KiB. Narrow the selection.');
    return result;
  }

  int? _searchRank(Json record, String needle, void Function() tick) {
    String normalized(String value) => normalizeNfc(value).toLowerCase();
    // An edge's id is its source ID, not an independent named entity.
    final identity = record['kind'] == 'edge'
        ? ''
        : normalized(record['id'] as String? ?? '');
    if (identity == needle) return 0;
    int? best = identity.startsWith(needle)
        ? 2
        : identity.contains(needle)
            ? 3
            : null;
    const nameFields = {
      'name',
      'label',
      'title',
      'alias',
      'aliases',
      'displayname',
      'display_name',
      '名称',
      '名字',
      '姓名',
      '标题',
      '别名',
      '别称'
    };
    void name(dynamic value) {
      tick();
      if (value is List) {
        for (final item in value) name(item);
        return;
      }
      if (value is! String) return;
      final text = normalized(value);
      final rank = text == needle
          ? 1
          : text.startsWith(needle)
              ? 2
              : text.contains(needle)
                  ? 3
                  : null;
      if (rank != null && (best == null || rank < best!)) best = rank;
    }

    for (final entry in (record['props'] as Map).entries) {
      if (nameFields.contains((entry.key as String).toLowerCase()))
        name(entry.value);
    }
    if (best != null) return best;
    if (!jsonEncode([
      record['id'],
      record['type'],
      record['props'],
      record['members'],
      record['source'],
      record['target']
    ]).toLowerCase().contains(needle)) return null;
    var rank = 6;
    void value(dynamic item) {
      tick();
      if (rank == 4) return;
      if (item is Map) {
        if (item[r'$ref'] is String) {
          if ((item[r'$ref'] as String).toLowerCase() == needle) rank = 4;
        } else {
          for (final child in (item[r'$map'] as Map? ?? item).values)
            value(child);
        }
      } else if (item is List) {
        for (final child in item) value(child);
      } else if (item != null && item.toString().toLowerCase() == needle) {
        rank = 5;
      }
    }

    if (record['kind'] == 'edge' &&
            [record['source'], record['target']]
                .any((id) => (id as String).toLowerCase() == needle) ||
        (record['members'] as List? ?? [])
            .any((id) => (id as String).toLowerCase() == needle)) return 4;
    for (final item in (record['props'] as Map).values) {
      value(item);
    }
    return rank;
  }

  List<dynamic>? _columns(String? raw, ModelQuery query, Set<String> ruleIds) {
    if (raw == null || raw.isEmpty) return null;
    if (raw.length > 8192)
      throw ModelError('INVALID_QUERY', 'Column selection exceeds 8 KiB.');
    final value = jsonDecode(raw);
    if (value is! List || value.length > 64)
      throw ModelError('INVALID_QUERY', 'Select up to 64 column paths.');
    final result = <dynamic>[], seen = <String>{};
    for (final path in value) {
      dynamic normalized;
      if (path is Map &&
          path.length == 1 &&
          path['relation'] is String &&
          ruleIds.contains(path['relation']))
        normalized = {'relation': path['relation']};
      else
        normalized =
            (query.field({'property': path}, 'object')['property'] as List)
                .cast<String>();
      if (!seen.add(canonical(normalized)))
        throw ModelError('INVALID_QUERY', 'Duplicate column path.');
      result.add(normalized);
    }
    return result;
  }

  Json? _sort(String? raw, ModelQuery query, Set<String> ruleIds) {
    if (raw == null || raw.isEmpty) return null;
    if (raw.length > 4096)
      throw ModelError('INVALID_QUERY', 'Sort specification exceeds 4 KiB.');
    final value = query.object(jsonDecode(raw));
    query.keys(value, ['field', 'direction']);
    if (value['direction'] is! int ||
        value['direction'] != 1 && value['direction'] != -1)
      throw ModelError('INVALID_QUERY', 'Sort direction must be 1 or -1.');
    final field = query.object(value['field']);
    if (field.length == 1 &&
        field['relation'] is String &&
        ruleIds.contains(field['relation']))
      return {'field': field, 'direction': value['direction']};
    if (field.length == 1 &&
        ['identity', 'type', 'summary'].contains(field['meta'])) {
      return {'field': field, 'direction': value['direction']};
    }
    return {
      'field': query.field(field, 'object'),
      'direction': value['direction']
    };
  }

  dynamic _sortValue(
      Json record, Json field, ModelQuery query, BrowserRelations relations) {
    if (field['relation'] is String)
      return relations.count(record, field['relation'] as String);
    if (field['meta'] == 'identity')
      return record['kind'] == 'edge'
          ? '${record['source']} → ${record['target']}'
          : record['id'];
    if (field['meta'] == 'type')
      return record['kind'] == 'object' ? record['type'] : record['kind'];
    if (field['meta'] == 'summary')
      return (record['props'] as Map)['简介'] ??
          (record['props'] as Map)['summary'] ??
          (record['props'] as Map)['description'] ??
          '';
    return query.fieldValue(record, field);
  }

  String _columnKey(Json column) => canonical(column['relation'] != null
      ? {'relation': column['relation']}
      : column['property']);

  List<Json> _tableColumns(ModelSchema schema, List<dynamic>? requested,
          String kind, String type, BrowserRelations relations) =>
      requested == null
          ? (type.isNotEmpty || kind != 'all'
              ? schema.coveredFields()
              : <Json>[])
          : [
              for (final path in requested)
                path is Map
                    ? relations.column(path['relation'] as String)
                    : schema.column((path as List).cast<String>())
            ];

  /// Table previews are bounded independently of full inspector values.
  Json _preview(dynamic value, [int depth = 0]) {
    if (identical(value, missing))
      return {'value': missing, 'truncated': false};
    if (value is String) {
      final runes = value.runes.take(181).toList();
      return {
        'value': String.fromCharCodes(runes.take(180)),
        'truncated': runes.length > 180
      };
    }
    if (value is List) {
      if (depth >= 2) return {'value': [], 'truncated': value.isNotEmpty};
      final previews = [
        for (final item in value.take(3)) _preview(item, depth + 1)
      ];
      return {
        'value': [for (final item in previews) item['value']],
        'truncated': value.length > 3 ||
            previews.any((item) => item['truncated'] == true)
      };
    }
    if (value is Map && value[r'$map'] is Map) {
      final map = value[r'$map'] as Map;
      if (depth >= 2)
        return {
          'value': {r'$map': {}},
          'truncated': map.isNotEmpty
        };
      final entries = map.entries.take(2).toList();
      final previews = [
        for (final entry in entries) _preview(entry.value, depth + 1)
      ];
      return {
        'value': {
          r'$map': {
            for (var i = 0; i < entries.length; i++)
              entries[i].key: previews[i]['value']
          }
        },
        'truncated':
            map.length > 2 || previews.any((item) => item['truncated'] == true)
      };
    }
    return {'value': value, 'truncated': false};
  }

  Json _summary(Json record) {
    final props = record['props'] as Map;
    final summary =
        (props['简介'] ?? props['summary'] ?? props['description'] ?? '')
            .toString();
    return {
      for (final key in [
        'key',
        'kind',
        'id',
        'type',
        'source',
        'target',
        'members'
      ])
        if (record.containsKey(key)) key: record[key],
      'summary': summary.substring(0, summary.length.clamp(0, 240)),
      'sources': (record['sources'] as List).take(3).toList(),
      'sourceCount': (record['sources'] as List).length,
    };
  }

  Json _record(
      ModelStore store, Json record, Directory project, void Function() tick) {
    final references = <Json>[];
    void visit(dynamic value, List<String> path) {
      tick();
      if (value is Map && value[r'$ref'] is String) {
        references.add({'id': value[r'$ref'], 'property': path});
      } else if (value is List) {
        for (final item in value) {
          visit(item, path);
        }
      } else if (value is Map && value[r'$map'] is Map) {
        for (final entry in (value[r'$map'] as Map).entries) {
          visit(entry.value, [...path, entry.key as String]);
        }
      }
    }

    for (final entry in (record['props'] as Map).entries) {
      visit(entry.value, [entry.key as String]);
    }
    for (final id in record['members'] as List? ?? []) {
      references.add({
        'id': id,
        'property': [r'$members']
      });
    }
    if (record['kind'] == 'edge') {
      for (final key in ['source', 'target']) {
        references.add({
          'id': record[key],
          'property': ['\$$key']
        });
      }
    }
    final incoming = <Json>[];
    for (final key in store.dependents[record['id']] ?? <String>{}) {
      tick();
      final other = store.record(key);
      if (other != null) incoming.add(_summary(other));
    }
    final sources = <Json>[];
    for (final origin in (record['sources'] as List).take(3)) {
      final snippet = <String, dynamic>{...origin};
      try {
        final file = projectFile(project, origin['path'] as String);
        if (file.lengthSync() > 1024 * 1024) throw const FormatException();
        final handle = file.openSync();
        late List<int> bytes;
        try {
          bytes = handle.readSync(1024 * 1024 + 1);
        } finally {
          handle.closeSync();
        }
        if (bytes.length > 1024 * 1024) throw const FormatException();
        if (sha256.convert(bytes).toString() != origin['sourceHash'])
          throw const FormatException();
        final lines = const LineSplitter().convert(decodeModelSource(bytes));
        final start = (origin['line'] as int) - 1;
        var end = start + 1;
        while (end < lines.length &&
            (lines[end].trim().isEmpty ||
                lines[end].startsWith(RegExp(r'\s')) ||
                lines[end].trimLeft().startsWith('#'))) {
          end++;
        }
        final excerpt =
            lines.skip(start).take((end - start).clamp(0, 80)).join('\n');
        snippet['text'] = excerpt.substring(0, excerpt.length.clamp(0, 8192));
        snippet['truncated'] = end - start > 80 || excerpt.length > 8192;
      } on Object {
        snippet['unavailable'] = true;
      }
      sources.add(snippet);
    }
    final result = <String, dynamic>{
      ..._summary(record),
      'props': record['props'],
      'origins': record['origins'],
      'definitions': [
        for (final origin in (record['sources'] as List).take(256))
          {
            for (final key in ['path', 'line', 'sourceHash']) key: origin[key]
          }
      ],
      'sources': sources,
      'references': references.take(40).toList(),
      'referenceCount': references.length,
      'incoming': incoming.take(40).toList(),
      'incomingCount': incoming.length,
    };
    if (utf8.encode(jsonEncode(result)).length > 128 * 1024)
      throw ModelError('FIELD_TOO_LARGE',
          'Selected item exceeds the browser detail budget.');
    return result;
  }
}
