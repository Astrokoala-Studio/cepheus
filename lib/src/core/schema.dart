import 'dart:convert';

import 'parser.dart';
import 'store.dart';

/// Observed data statistics. Reads and presentation planning treat them as
/// descriptive; write paths enforce the observed value kinds through
/// [ModelContract].
class ModelSchema {
  ModelSchema(this.store, this.tick);
  final ModelStore store;
  final void Function() tick;
  final fields = <String, _FieldProfile>{};
  int totalRecords = 0;

  void scan(Iterable<Json> records) {
    void visit(List<String> path, dynamic value) {
      tick();
      final key = canonical(path);
      if (!fields.containsKey(key) && fields.length >= 4096) {
        throw ModelError(
          'QUERY_BUDGET_EXCEEDED',
          'Schema exceeds 4096 field paths. Narrow the selection.',
        );
      }
      (fields[key] ??= _FieldProfile(path)).add(value, store, tick);
      if (value is Map && value.containsKey(r'$map')) {
        for (final entry in (value[r'$map'] as Map).entries) {
          visit([...path, entry.key as String], entry.value);
        }
      }
    }

    for (final record in records) {
      tick();
      totalRecords++;
      for (final entry in (record['props'] as Map).entries) {
        visit([entry.key as String], entry.value);
      }
    }
  }

  Json field(String key) => fields[key]!.toJson(totalRecords);

  Json column(List<String> path) {
    final observed = fields[canonical(path)];
    final count = observed == null
        ? 0
        : observed.present - observed.nulls - observed.empty;
    return {
      'property': path,
      'presentCount': observed?.present ?? 0,
      'valueCount': count,
      'coverageRate': totalRecords == 0 ? 0.0 : count / totalRecords
    };
  }

  /// Compact columns ranked by non-null, nonempty coverage over the whole scope.
  /// Mapping containers give way to their observable leaf properties.
  List<Json> coveredFields({int limit = 4}) {
    int filled(_FieldProfile field) =>
        field.present - field.nulls - field.empty;
    final candidates = fields.values
        .where((field) =>
            filled(field) > 0 &&
            !field.kinds.keys.every((kind) => kind == 'map' || kind == 'null'))
        .toList()
      ..sort((a, b) {
        tick();
        final coverage = filled(b).compareTo(filled(a));
        if (coverage != 0) return coverage;
        final depth = a.path.length.compareTo(b.path.length);
        return depth != 0
            ? depth
            : canonical(a.path).compareTo(canonical(b.path));
      });
    return [
      for (final field in candidates.take(limit))
        {
          'property': field.path,
          'presentCount': field.present,
          'valueCount': filled(field),
          'coverageRate': filled(field) / totalRecords,
        }
    ];
  }
}

class _FieldProfile {
  _FieldProfile(this.path);
  final List<String> path;
  int present = 0, nulls = 0, empty = 0;
  final kinds = <String, int>{}, itemKinds = <String, int>{};
  final emptyKinds = <String, int>{};
  final shapes = <String>{};
  int lists = 0,
      emptyLists = 0,
      referenceLists = 0,
      mixedReferenceLists = 0,
      items = 0;
  int singleReferences = 0, listsWithReferences = 0, references = 0;
  final targets = <String, Json>{};
  final examples = <String>{};
  bool targetsTruncated = false, examplesTruncated = false;
  final numbers = _Numbers(), lengths = _Numbers();
  final typical = _TypicalValues();

  void increment(Map<String, int> counts, String key) =>
      counts.update(key, (v) => v + 1, ifAbsent: () => 1);

  void reference(String id, ModelStore store) {
    references++;
    if (!examples.contains(id)) {
      if (examples.length < 3 && id.length <= 160) {
        examples.add(id);
      } else {
        examplesTruncated = true;
      }
    }
    final target = store.record(entityKey(id))!;
    final kind = target['kind'] as String, type = target['type'] as String;
    final key = canonical([kind, type]);
    if (!targets.containsKey(key) && targets.length >= 32) {
      targetsTruncated = true;
      return;
    }
    final group = targets.putIfAbsent(
      key,
      () => {'kind': kind, 'type': type, 'occurrences': 0},
    );
    group['occurrences'] = (group['occurrences'] as int) + 1;
  }

  void add(dynamic value, ModelStore store, void Function() tick) {
    present++;
    final kind = valueKind(value);
    increment(kinds, kind);
    if (value == null) {
      nulls++;
      return;
    }
    if ((value is String && value.trim().isEmpty) ||
        (value is List && value.isEmpty) ||
        (kind == 'map' && (value[r'$map'] as Map).isEmpty)) {
      empty++;
      increment(emptyKinds, kind);
    }
    if (value is num && value.isFinite) numbers.add(value);
    if (value is List) {
      lengths.add(value.length);
      // An element contributes once per containing record, even if repeated.
      final seen = <String>{};
      for (final item in value) {
        tick();
        typical.add(item, seen: seen);
      }
      typical.listCount++;
    } else {
      typical.add(value);
      typical.scalarCount++;
    }
    if (kind == 'reference') {
      singleReferences++;
      reference(value[r'$ref'] as String, store);
      shapes.add('reference');
    } else if (value is List) {
      lists++;
      if (value.isEmpty) {
        emptyLists++;
        return; // Empty lists provide no evidence of element shape.
      }
      var refs = 0;
      for (final item in value) {
        tick();
        items++;
        final itemKind = valueKind(item);
        increment(itemKinds, itemKind);
        if (itemKind == 'reference') {
          refs++;
          reference(item[r'$ref'] as String, store);
        }
      }
      if (refs > 0) listsWithReferences++;
      if (refs == value.length) {
        referenceLists++;
        shapes.add('referenceList');
      } else {
        if (refs > 0) mixedReferenceLists++;
        shapes.add('list');
      }
    } else {
      shapes.add(kind);
    }
  }

  Json toJson(int total) {
    final observed = {...shapes};
    if (lists > 0 &&
        !observed.contains('list') &&
        !observed.contains('referenceList')) {
      observed.add('list');
    }
    final filled = present - nulls - empty;
    final targetKeys = targets.keys.toList()..sort();
    return {
      'property': path,
      'shape': observed.isEmpty
          ? 'unknown'
          : observed.length == 1
              ? observed.single
              : 'mixed',
      'valueKinds': kinds,
      'presentCount': present,
      'missingCount': total - present,
      'nullCount': nulls,
      'emptyCount': empty,
      'emptyKinds': emptyKinds,
      'valueCount': filled,
      'presenceRate': present / total,
      'coverageRate': filled / total,
      if (numbers.values.isNotEmpty) 'numeric': numbers.toJson(),
      'typicalValues': typical.toJson(present - nulls),
      if (lists > 0)
        'list': {
          'count': lists,
          'emptyCount': emptyLists,
          'referenceListCount': referenceLists,
          'mixedReferenceListCount': mixedReferenceLists,
          'itemCount': items,
          'itemKinds': itemKinds,
          'length': lengths.toJson(),
        },
      if (references > 0)
        'references': {
          'singleCount': singleReferences,
          'listCount': listsWithReferences,
          'occurrences': references,
          'targets': [for (final key in targetKeys) targets[key]],
          'targetsTruncated': targetsTruncated,
          'examples': examples.toList()..sort(),
          'examplesTruncated': examplesTruncated,
        },
    };
  }
}

/// Conservative write-side contract derived from observed object values.
/// [ModelSchema] stays descriptive; only creating or changing objects consults
/// this guard. A field's observed kinds form a closed set, while a path that was
/// never observed is a new field and may be introduced.
class ModelContract {
  ModelContract(this.store);
  final ModelStore store;
  final _schemas = <String, ModelSchema>{};

  ModelSchema schemaFor(String type) => _schemas.putIfAbsent(type, () {
        final schema = ModelSchema(store, () {});
        schema.scan([
          for (final key in store.byType[type] ?? const <String>{})
            if (store.record(key) != null) store.record(key)!,
        ]);
        return schema;
      });

  void checkObject(String type, Json props) {
    for (final entry in props.entries) {
      _check(type, [entry.key], entry.value);
    }
  }

  void _check(String type, List<String> path, dynamic value) {
    final schema = schemaFor(type);
    final key = canonical(path);
    if (schema.fields.containsKey(key)) {
      final field = schema.field(key);
      final observed = <String>{
        for (final kind in (field['valueKinds'] as Map).keys)
          if (kind != 'null') kind as String,
      };
      final actual = valueKind(value);
      if (actual != 'null' &&
          observed.isNotEmpty &&
          !observed.contains(actual)) {
        _mismatch(type, path, observed, actual);
      }
      if (value is List && value.isNotEmpty) {
        final list = field['list'] as Map?;
        final itemKinds = <String>{
          for (final kind in ((list?['itemKinds'] as Map?) ?? const {}).keys)
            if (kind != 'null') kind as String,
        };
        for (final item in value) {
          final itemKind = valueKind(item);
          if (itemKind != 'null' &&
              itemKinds.isNotEmpty &&
              !itemKinds.contains(itemKind)) {
            _mismatch(type, path, itemKinds, itemKind);
          }
          if (itemKind == 'reference') _reference(type, path, field, item);
        }
      }
      if (actual == 'reference') _reference(type, path, field, value);
    }
    if (value is Map && !value.containsKey(r'$ref')) {
      final contents = value[r'$map'] as Map? ?? value;
      for (final entry in contents.entries)
        _check(type, [...path, entry.key as String], entry.value);
    }
  }

  void _reference(String type, List<String> path, Json field, Map value) {
    final id = value[r'$ref'];
    if (id is! String) return;
    final target = store.record(entityKey(id));
    if (target == null) return;
    final references = field['references'] as Map?;
    if (references == null || references['targetsTruncated'] == true) return;
    final targets = references['targets'] as List? ?? const [];
    if (targets.isEmpty) return;
    final targetKind = target['kind'] as String;
    final targetType = target['type'] as String? ?? targetKind;
    if (!targets.any(
        (item) => item['kind'] == targetKind && item['type'] == targetType)) {
      throw ModelError(
          'FIELD_TYPE_MISMATCH',
          'Field ${path.join('.')} on type $type refers to a different category.',
          {
            'type': type,
            'property': path,
            'expectedTargets': targets,
            'actualTarget': {'kind': targetKind, 'type': targetType},
          });
    }
  }

  Never _mismatch(
      String type, List<String> path, Set<String> expected, String actual) {
    final sorted = expected.toList()..sort();
    throw ModelError(
        'FIELD_TYPE_MISMATCH',
        'Field ${path.join('.')} on type $type already uses ${sorted.join(' / ')}.',
        {
          'type': type,
          'property': path,
          'expected': sorted,
          'actual': actual,
        });
  }
}

class _Numbers {
  final values = <num>[];
  void add(num value) => values.add(value);
  Json toJson() {
    final sorted = values.toList()..sort();
    final count = sorted.length, middle = count ~/ 2;
    // Normalize and compensate the sum, so finite inputs cannot overflow while
    // averaging and small rounding errors do not accumulate across many rows.
    final scale = sorted.first.abs() > sorted.last.abs()
        ? sorted.first.abs().toDouble()
        : sorted.last.abs().toDouble();
    var mean = 0.0, correction = 0.0;
    for (final value in sorted) {
      final scaled = (scale == 0 ? 0.0 : value / scale / count) - correction;
      final next = mean + scaled;
      correction = (next - mean) - scaled;
      mean = next;
    }
    return {
      'count': count,
      'mean': mean.clamp(-1.0, 1.0) * scale,
      'median': count.isOdd
          ? sorted[middle]
          : sorted[middle - 1] / 2 + sorted[middle] / 2,
      'min': sorted.first,
      'max': sorted.last,
    };
  }
}

/// Bounded exact frequencies. If cardinality/size exceeds the bound, return
/// examples explicitly rather than claiming to have found the most common values.
class _TypicalValues {
  final entries = <String, Json>{};
  int listCount = 0, scalarCount = 0;
  bool complete = true;
  void add(dynamic value, {Set<String>? seen}) {
    if (value == null ||
        value is String && value.trim().isEmpty ||
        value is Map &&
            value[r'$map'] is Map &&
            (value[r'$map'] as Map).isEmpty) return;
    final key = canonical(value);
    if (seen != null && !seen.add(key)) return;
    if (entries.containsKey(key)) {
      entries[key]!['count'] = (entries[key]!['count'] as int) + 1;
    } else if (entries.length < 256 && utf8.encode(key).length <= 512) {
      entries[key] = {'value': value, 'count': 1};
    } else {
      complete = false;
    }
  }

  Json toJson(int denominator) {
    final sorted = entries.entries.toList()
      ..sort((a, b) {
        final byCount =
            (b.value['count'] as int).compareTo(a.value['count'] as int);
        return byCount != 0 ? byCount : a.key.compareTo(b.key);
      });
    return {
      'basis': listCount == 0
          ? 'values'
          : scalarCount == 0
              ? 'listItems'
              : 'mixed',
      'mode': complete && sorted.isNotEmpty && sorted.first.value['count'] > 1
          ? 'frequent'
          : 'examples',
      'complete': complete,
      if (complete) 'distinctCount': entries.length,
      'denominator': denominator,
      'values': [
        for (final entry in sorted.take(3))
          {...entry.value, 'rate': entry.value['count'] / denominator},
      ],
    };
  }
}
