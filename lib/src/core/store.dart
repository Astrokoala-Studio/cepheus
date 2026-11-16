import 'dart:convert';
import 'dart:math';
import 'package:crypto/crypto.dart';
import 'parser.dart';

/// Source-owned in-memory model. No files, database, or asynchronous mutation.
/// A candidate overlay is validated before touching the published records.
class ModelStore {
  ModelStore({
    this.maxRecords = 100000,
    this.maxSourceBytes = 32 * 1024 * 1024,
  });
  final int maxRecords, maxSourceBytes;
  final String session =
      '${DateTime.now().microsecondsSinceEpoch}-${Random.secure().nextInt(1 << 32)}';
  int revision = 0, generation = 0, publishedGeneration = 0;
  String? checkedAt;
  final _sources = <String, _Source>{}, _pending = <String, _Source>{};
  final _contributions = <String, Map<String, List<Json>>>{};
  final _records = <String, Json>{};
  final _refs = <String, Map<String, bool>>{};
  final dependents = <String, Set<String>>{};
  final byKind = <String, Set<String>>{}, byType = <String, Set<String>>{};
  final outgoing = <String, Set<String>>{}, incoming = <String, Set<String>>{};
  final memberships = <String, Set<String>>{};
  List<Json> _diagnostics = [];
  int _diagnosticCount = 0;
  Json _stats = {};
  Iterable<Json> get records => _records.values;
  Json? record(String key) => _records[key];

  /// Isolated candidate validation, sharing immutable declarations and records.
  ModelStore fork() {
    if (status()['stale'] == true)
      throw ModelError('MODEL_NOT_CURRENT', 'Model has unpublished changes.');
    final copy =
        ModelStore(maxRecords: maxRecords, maxSourceBytes: maxSourceBytes);
    copy._sources.addAll(_sources);
    copy._contributions.addAll(_contributions);
    copy._records.addAll(_records);
    copy._refs.addAll(_refs);
    final indexes = [
      dependents,
      byKind,
      byType,
      outgoing,
      incoming,
      memberships
    ];
    final targets = [
      copy.dependents,
      copy.byKind,
      copy.byType,
      copy.outgoing,
      copy.incoming,
      copy.memberships
    ];
    for (var index = 0; index < indexes.length; index++) {
      targets[index].addAll(
          indexes[index].map((key, value) => MapEntry(key, {...value})));
    }
    copy.revision = revision;
    copy.generation = generation;
    copy.publishedGeneration = publishedGeneration;
    copy.checkedAt = checkedAt;
    return copy;
  }

  Json status() => {
        'session': session,
        'revision': revision == 0 ? null : revision,
        'indexState': _diagnostics.isNotEmpty
            ? 'error'
            : revision == 0
                ? 'notReady'
                : 'ready',
        'stale': _pending.isNotEmpty || _diagnostics.isNotEmpty,
        'observedGeneration': generation,
        'publishedGeneration': publishedGeneration,
        'checkedAt': checkedAt,
        'diagnostics': _diagnostics,
        'diagnosticCount': _diagnosticCount,
        'diagnosticsLimited': _diagnosticCount > _diagnostics.length,
        'stats': _stats,
        'recordCount': _records.length,
        'sourceCount': _sources.length,
      };
  Map<String, String> knownSources() => {
        for (final entry in {..._sources, ..._pending}.entries)
          if (entry.value.hash != null) entry.key: entry.value.hash!,
      };
  String? knownHash(String path) => (_pending[path] ?? _sources[path])?.hash;

  Json apply(Map<String, String?> changes, {List<Json> readErrors = const []}) {
    var parsed = 0, staged = 0;
    final sizes = <String, int>{
      for (final e in {..._sources, ..._pending}.entries) e.key: e.value.bytes,
    };
    for (final e in changes.entries) {
      sizes[e.key] = e.value == null ? 0 : utf8.encode(e.value!).length;
    }
    checkedAt = DateTime.now().toUtc().toIso8601String();
    if (sizes.values.fold<int>(0, (a, b) => a + b) > maxSourceBytes) {
      generation++;
      _setDiagnostics([
        {
          'code': 'MODEL_BUDGET_EXCEEDED',
          'message': 'Project source bytes exceed $maxSourceBytes.',
        },
      ]);
      _stats = {'parsedFiles': 0, 'revalidatedRecords': 0, 'writtenRecords': 0};
      return status();
    }
    for (final entry in changes.entries) {
      final source = entry.value;
      final hash = source == null
          ? null
          : sha256.convert(utf8.encode(source)).toString();
      if (knownHash(entry.key) == hash) continue;
      staged++;
      List<Json> declarations = [];
      Json? error;
      if (source != null) {
        parsed++;
        try {
          if (sizes[entry.key]! > 1024 * 1024)
            throw ModelError('SOURCE_TOO_LARGE', 'Source exceeds 1 MiB.', {
              'path': entry.key,
            });
          declarations = ModelParser(entry.key, source, hash!).parse();
        } on ModelError catch (e) {
          error = e.toJson();
        }
      }
      // Returning exactly to a published source withdraws its pending error.
      if (_sources[entry.key]?.hash == hash) {
        _pending.remove(entry.key);
      } else {
        _pending[entry.key] = _Source(
          hash,
          sizes[entry.key]!,
          declarations,
          error,
        );
      }
    }
    if (staged > 0 || canonical(readErrors) != canonical(_lastReadErrors))
      generation++;
    _lastReadErrors = readErrors;
    final diagnostics = <Json>[
      ...readErrors,
      for (final source in _pending.values)
        if (source.error != null) source.error!,
    ];
    _stats = {
      'parsedFiles': parsed,
      'revalidatedRecords': 0,
      'writtenRecords': 0,
    };
    if (diagnostics.isNotEmpty || _pending.isEmpty) {
      _setDiagnostics(diagnostics);
      if (diagnostics.isEmpty) {
        if (revision == 0) revision = 1;
        publishedGeneration = generation;
      }
      return status();
    }
    // Build per-identity overlays; unrelated contributions and records are shared.
    final candidate = <String, Map<String, List<Json>>>{};
    for (final entry in _pending.entries) {
      final keys = <String>{
        for (final d in _sources[entry.key]?.declarations ?? <Json>[])
          d['key'] as String,
        for (final d in entry.value.declarations) d['key'] as String,
      };
      for (final key in keys) {
        (candidate[key] ??= {...?_contributions[key]}).remove(entry.key);
      }
      for (final d in entry.value.declarations) {
        (candidate[d['key']]![entry.key] ??= []).add(d);
      }
    }
    final updates = <String, Json?>{},
        references = <String, Map<String, bool>>{};
    for (final entry in candidate.entries) {
      _stats['revalidatedRecords'] = (_stats['revalidatedRecords'] as int) + 1;
      final paths = entry.value.keys.toList()..sort();
      try {
        final merged = merge([for (final path in paths) ...entry.value[path]!]);
        updates[entry.key] = merged == null ? null : freeze(merged) as Json;
        references[entry.key] = merged == null ? {} : referencesOf(merged);
      } on ModelError catch (e) {
        diagnostics.add(e.toJson());
      }
    }
    final count = _records.length +
        updates.entries.fold<int>(
          0,
          (n, e) =>
              n +
              (e.value == null
                  ? (_records.containsKey(e.key) ? -1 : 0)
                  : (_records.containsKey(e.key) ? 0 : 1)),
        );
    if (count > maxRecords)
      diagnostics.add({
        'code': 'MODEL_BUDGET_EXCEEDED',
        'message': 'Model exceeds $maxRecords records.',
      });
    final owners = <String>{...candidate.keys};
    for (final key in candidate.keys.where((k) => k.startsWith('entity:'))) {
      // Content changes cannot invalidate another record's target existence/kind.
      if (updates.containsKey(key) &&
          _records[key]?['kind'] == updates[key]?['kind']) continue;
      owners.addAll(dependents[key.substring(7)] ?? {});
    }
    for (final owner in owners) {
      for (final ref in (references[owner] ?? _refs[owner] ?? {}).entries) {
        final key = entityKey(ref.key);
        final target = updates.containsKey(key) ? updates[key] : _records[key];
        if (target == null || (ref.value && target['kind'] != 'object')) {
          diagnostics.add({
            'code': target == null ? 'E_UNRESOLVED_REF' : 'E_TARGET_KIND',
            'message': 'Invalid target @${ref.key}',
            'record': owner,
            'sources': (updates[owner] ?? _records[owner])?['referenceOrigins']
                    ?[ref.key] ??
                (updates[owner] ?? _records[owner])?['sources'] ??
                [],
            'expected': ref.value
                ? 'An existing object ID'
                : 'An existing object or group ID',
            'hint': target == null
                ? 'Define this ID in a project .cep file, or correct the reference spelling.'
                : 'Relationship endpoints and group members must refer to objects, not groups.',
          });
        }
      }
    }
    if (diagnostics.isNotEmpty) {
      _setDiagnostics(diagnostics);
      return status();
    }
    // No awaits or user callbacks from here to revision publication.
    for (final entry in updates.entries) {
      final before = _records[entry.key], after = entry.value;
      if (canonical(before) == canonical(after)) continue;
      if (before != null) _index(entry.key, before, false);
      if (after == null) {
        _records.remove(entry.key);
      } else {
        _records[entry.key] = after;
        _index(entry.key, after, true);
      }
      _stats['writtenRecords'] = (_stats['writtenRecords'] as int) + 1;
    }
    for (final entry in candidate.entries) {
      if (entry.value.isEmpty) {
        _contributions.remove(entry.key);
      } else {
        _contributions[entry.key] = entry.value;
      }
    }
    for (final entry in _pending.entries) {
      if (entry.value.hash == null) {
        _sources.remove(entry.key);
      } else {
        _sources[entry.key] = entry.value;
      }
    }
    _pending.clear();
    _setDiagnostics([]);
    revision++;
    publishedGeneration = generation;
    return status();
  }

  List<Json> _lastReadErrors = [];
  void _setDiagnostics(List<Json> diagnostics) {
    _diagnosticCount = diagnostics.length;
    _diagnostics = diagnostics.take(200).map(boundedDiagnostic).toList();
  }

  void _index(String key, Json record, bool add) {
    void update(Map<String, Set<String>> index, String name) {
      if (add) {
        (index[name] ??= {}).add(key);
      } else {
        index[name]?.remove(key);
        if (index[name]?.isEmpty == true) index.remove(name);
      }
    }

    update(byKind, record['kind'] as String);
    if (record['kind'] == 'object') update(byType, record['type'] as String);
    if (record['kind'] == 'edge') {
      update(outgoing, record['source'] as String);
      update(incoming, record['target'] as String);
    }
    if (record['kind'] == 'group') {
      for (final id in record['members'] as List) {
        update(memberships, id as String);
      }
    }
    final refs = add ? referencesOf(record) : _refs[key] ?? {};
    for (final target in refs.keys) {
      update(dependents, target);
    }
    if (add) {
      _refs[key] = refs;
    } else {
      _refs.remove(key);
    }
  }

  Map<String, bool> referencesOf(Json record) {
    final refs = <String, bool>{};
    void visit(dynamic value) {
      if (value is List) {
        for (final item in value) {
          visit(item);
        }
      }
      if (value is Map) {
        if (value.containsKey(r'$ref'))
          refs.putIfAbsent(value[r'$ref'] as String, () => false);
        else {
          for (final item in (value[r'$map'] as Map).values) {
            visit(item);
          }
        }
      }
    }

    for (final value in (record['props'] as Map).values) {
      visit(value);
    }
    if (record['kind'] == 'edge') {
      refs[record['source'] as String] = true;
      refs[record['target'] as String] = true;
    }
    if (record['kind'] == 'group') {
      for (final id in record['members'] as List) {
        refs[id as String] = true;
      }
    }
    return refs;
  }

  Json? merge(List<Json> items) {
    if (items.isEmpty) return null;
    final first = items.first;
    final props = <String, dynamic>{}, origins = <String, dynamic>{};
    final referenceOrigins = <String, dynamic>{};
    final result = <String, dynamic>{
      for (final field in ['key', 'kind', 'id', 'type', 'source', 'target'])
        if (first.containsKey(field)) field: first[field],
      'props': props,
      'origins': origins,
      'referenceOrigins': referenceOrigins,
      'sources': items.map((v) => v['origin']).toList(),
    };
    for (final item in items) {
      if (first['kind'] != item['kind'] || first['type'] != item['type']) {
        throw ModelError(
          'E_TYPE_CONFLICT',
          'Conflicting categories for ${first['id']}.',
          {
            'sources': [first['origin'], item['origin']],
            'expected': first['type'],
            'actual': item['type'],
            'hint':
                'Use the same category for this ID in every file, or rename an unrelated object ID.',
          },
        );
      }
      for (final entry in (item['referenceOrigins'] as Map).entries) {
        (referenceOrigins[entry.key] ??= <dynamic>[]).addAll(
          entry.value as List,
        );
      }
      for (final entry in (item['props'] as Map).entries) {
        final name = entry.key as String;
        var value = entry.value;
        if (first['kind'] == 'group' && name == '成员') {
          if (value is! List ||
              value.length < 2 ||
              value.any(
                (v) => v is! Map || v.length != 1 || v['\$ref'] is! String,
              )) {
            throw ModelError(
              'E_INVALID_MEMBERS',
              'A group needs at least two object references.',
              {
                'source': item['origins']['成员'] ?? item['origin'],
                'expected': '[@刘备, @关羽]',
                'hint': 'Provide at least two distinct object references.',
              },
            );
          }
          final members =
              value.map((v) => (v as Map)['\$ref'] as String).toList()..sort();
          if (members.toSet().length != members.length)
            throw ModelError('E_INVALID_MEMBERS', 'Duplicate group member.', {
              'source': item['origins']['成员'] ?? item['origin'],
              'hint': 'List each member only once.',
            });
          value = members.map((v) => {'\$ref': v}).toList();
        }
        if (props.containsKey(name) &&
            canonical(props[name]) != canonical(value)) {
          throw ModelError(
            'E_PROPERTY_CONFLICT',
            'Conflicting values for ${first['id']}.$name.',
            {
              'sources': [
                ...origins[name] as List,
                (item['origins'] as Map)[name],
              ],
              'hint':
                  'Choose one value and make all contributions agree; maps and lists are not merged automatically.',
            },
          );
        }
        props[name] = value;
        (origins[name] ??= <dynamic>[]).add((item['origins'] as Map)[name]);
      }
    }
    if (first['kind'] == 'group') {
      if (!props.containsKey('成员'))
        throw ModelError('E_INVALID_MEMBERS', 'Missing group members.', {
          'sources': result['sources'],
          'expected': '[@刘备, @关羽]',
          'hint':
              'Add an indented list of at least two distinct object references.',
        });
      result['members'] =
          (props.remove('成员') as List).map((v) => (v as Map)['\$ref']).toList();
    }
    return result;
  }
}

class _Source {
  _Source(this.hash, this.bytes, this.declarations, this.error);
  final String? hash;
  final int bytes;
  final List<Json> declarations;
  final Json? error;
}

dynamic freeze(dynamic value) => value is Map
    ? Map<String, dynamic>.unmodifiable(
        value.map((k, v) => MapEntry(k as String, freeze(v))),
      )
    : value is List
        ? List<dynamic>.unmodifiable(value.map(freeze))
        : value;

String valueKind(dynamic value) => switch (value) {
      null => 'null',
      bool _ => 'boolean',
      num _ => 'number',
      String _ => 'text',
      List _ => 'list',
      Map v when v.containsKey(r'$ref') => 'reference',
      Map _ => 'map',
      _ => throw ArgumentError('Invalid model value'),
    };
