import 'dart:convert';

import 'core/parser.dart';
import 'core/query.dart';
import 'core/schema.dart';
import 'core/store.dart';

/// Request-owned virtual fields. Rules arrive from browser preferences and never
/// become model contributions or modify the published store.
class BrowserRelations {
  BrowserRelations(
      this.store, this.query, this.tick, this.rules, List<Json> scope) {
    for (final rule in rules) {
      final id = rule['id'] as String, reverse = <String, Set<String>>{};
      for (final key in store.byType[rule['targetType']] ?? <String>{}) {
        tick();
        final record = store.record(key)!;
        final value = query.fieldValue(record, {'property': rule['property']});
        for (final target in referenceIds(value, tick)) {
          (reverse[target] ??= <String>{}).add(record['id'] as String);
        }
      }
      final values = <String, dynamic>{}, counts = <String, int>{};
      for (final record in scope) {
        tick();
        final matches = record['kind'] == 'object'
            ? (reverse[record['id']]?.toList() ?? <String>[])
            : <String>[];
        matches.sort();
        counts[record['key'] as String] = matches.length;
        values[record['key'] as String] = rule['display'] == 'count'
            ? matches.length
            : [
                for (final target in matches) {r'$ref': target}
              ];
      }
      _values[id] = values;
      _counts[id] = counts;
      final schema = ModelSchema(store, tick)
        ..scan([
          for (final record in scope)
            {
              'props': {id: values[record['key']]}
            }
        ]);
      final profile = schema.fields.isEmpty
          ? <String, dynamic>{
              'shape': rule['display'] == 'count' ? 'number' : 'referenceList',
              'valueKinds': <String, dynamic>{},
              'presentCount': 0,
              'missingCount': 0,
              'nullCount': 0,
              'emptyCount': 0,
              'valueCount': 0,
              'coverageRate': 0.0,
              'presenceRate': 0.0,
            }
          : schema.field(canonical([id]));
      profile.remove('property');
      profiles[canonical({'relation': id})] = {
        ...profile,
        'relation': id,
        'name': rule['name'],
        'rule': rule
      };
    }
  }

  final ModelStore store;
  final ModelQuery query;
  final void Function() tick;
  final List<Json> rules;
  final _values = <String, Map<String, dynamic>>{},
      _counts = <String, Map<String, int>>{};
  final profiles = <String, Json>{};

  dynamic value(Json record, String id) => _values[id]?[record['key']];
  int count(Json record, String id) => _counts[id]?[record['key']] ?? 0;
  Json column(String id) {
    final profile = profiles[canonical({'relation': id})]!;
    return {
      for (final key in [
        'relation',
        'name',
        'rule',
        'presentCount',
        'valueCount',
        'coverageRate'
      ])
        key: profile[key]
    };
  }

  static Set<String> referenceIds(dynamic value, void Function() tick) {
    final ids = <String>{};
    void visit(dynamic item) {
      tick();
      if (item is Map && item[r'$ref'] is String)
        ids.add(item[r'$ref'] as String);
      else if (item is List) {
        for (final child in item) {
          visit(child);
        }
      }
    }

    visit(value);
    return ids;
  }

  static List<Json> parse(String? raw, ModelQuery query) {
    if (raw == null || raw.isEmpty) return [];
    if (raw.length > 16384)
      throw ModelError('INVALID_QUERY', 'Relation rules exceed 16 KiB.');
    final decoded = jsonDecode(raw);
    if (decoded is! List || decoded.length > 16)
      throw ModelError('INVALID_QUERY', 'Use up to 16 local relation fields.');
    final ids = <String>{}, result = <Json>[];
    for (final item in decoded) {
      final rule = query.object(item);
      query.keys(rule, ['id', 'name', 'targetType', 'property', 'display']);
      if (rule['id'] is! String ||
          !RegExp(r'^[a-zA-Z0-9_-]{1,80}$').hasMatch(rule['id'] as String) ||
          !ids.add(rule['id'] as String))
        throw ModelError(
            'INVALID_QUERY', 'Relation IDs must be unique identifiers.');
      if (rule['name'] is! String ||
          (rule['name'] as String).trim().isEmpty ||
          (rule['name'] as String).length > 80)
        throw ModelError(
            'INVALID_QUERY', 'Relation fields need a name of 1–80 characters.');
      if (rule['targetType'] is! String ||
          (rule['targetType'] as String).isEmpty ||
          (rule['targetType'] as String).length > 160)
        throw ModelError('INVALID_QUERY', 'Select a target type.');
      if (!['list', 'count'].contains(rule['display']))
        throw ModelError(
            'INVALID_QUERY', 'Relation display must be list or count.');
      final field = query.field({'property': rule['property']}, 'object');
      result.add({...rule, 'property': field['property']});
    }
    return result;
  }

  static Json options(ModelStore store, ModelQuery query, void Function() tick,
      String sourceType, String? requested) {
    final incoming = <String, Set<String>>{};
    for (final sourceKey in store.byType[sourceType] ?? <String>{}) {
      final source = store.record(sourceKey)!;
      for (final key in store.dependents[source['id']] ?? <String>{}) {
        tick();
        final record = store.record(key);
        if (record?['kind'] == 'object')
          (incoming[record!['type'] as String] ??= <String>{}).add(key);
      }
    }
    final types = store.byType.keys.toList()
      ..sort((a, b) {
        final count =
            (incoming[b]?.length ?? 0).compareTo(incoming[a]?.length ?? 0);
        return count != 0 ? count : a.compareTo(b);
      });
    final type = requested ?? types.firstOrNull;
    final schema = ModelSchema(store, tick)
      ..scan([
        for (final key in store.byType[type] ?? <String>{}) store.record(key)!
      ]);
    final fields = <Json>[];
    for (final key in schema.fields.keys) {
      tick();
      final field = schema.field(key);
      if (field['references'] == null) continue;
      final targets = (field['references']['targets'] as List).cast<Json>();
      fields.add({
        'property': field['property'],
        'matchesSource': targets.any((target) =>
            target['kind'] == 'object' && target['type'] == sourceType),
        'targets': targets
      });
    }
    fields.sort((a, b) {
      final match = (b['matchesSource'] == true ? 1 : 0)
          .compareTo(a['matchesSource'] == true ? 1 : 0);
      return match != 0
          ? match
          : canonical(a['property']).compareTo(canonical(b['property']));
    });
    return {
      'types': [
        for (final name in types)
          {'name': name, 'incomingCount': incoming[name]?.length ?? 0}
      ],
      'targetType': type,
      'fields': fields
    };
  }
}
