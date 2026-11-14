import 'parser.dart';
import 'store.dart';

/// Observed data statistics, not a schema registry or validation contract.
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
      if (lists > 0)
        'list': {
          'count': lists,
          'emptyCount': emptyLists,
          'referenceListCount': referenceLists,
          'mixedReferenceListCount': mixedReferenceLists,
          'itemCount': items,
          'itemKinds': itemKinds,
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
