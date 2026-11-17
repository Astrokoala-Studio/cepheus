import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import 'core/parser.dart';
import 'core/discovery.dart';
import 'core/query.dart';
import 'core/unicode.dart';
import 'core/ignore.dart';
import 'presentation.dart';
import 'project_host.dart';
import 'geocoding.dart';
import 'view_model_source.dart' show cepProperties;

/// Project-wide type defaults, resolved on demand without publishing model facts.
class InfoCardService {
  InfoCardService(this.host, {PlaceGeocoder? geocoder})
      : geocoder = geocoder ?? PlaceGeocoder();
  final ProjectHost host;
  final PlaceGeocoder geocoder;

  Json scene(String requested, {String? project, String? locale}) {
    final id = normalizeNfc(requested);
    if (id.isEmpty) throw ModelError('INVALID_QUERY', 'Missing reference ID.');
    final runtime = host.runtime(project);
    runtime.run('model_status', {});
    final record = runtime.store.record(entityKey(id));
    if (record == null)
      throw ModelError(
          'RECORD_NOT_FOUND', 'Reference no longer exists.', {'id': id});
    final type = record['type'] as String;
    final definition = _registrations(host.projectDirectory(project))[type];
    final props = record['props'] as Json;
    final declared = definition?['options'] as Json?;
    final options = declared == null
        ? <String, dynamic>{
            'labelField': r'$id',
            'detailFields': [
              for (final entry in props.entries
                  .where((entry) => entry.value is String
                      ? (entry.value as String).length <= 600
                      : jsonEncode(entry.value).length <= 1500)
                  .take(6))
                entry.key,
            ],
          }
        : <String, dynamic>{...declared};
    // The card is read inside someone else's presentation, so labels follow the
    // requesting locale unless the registration deliberately declares one.
    if (options['locale'] == null && locale != null && locale.isNotEmpty) {
      options['locale'] = locale;
    }
    final fields = <String>{r'$id', if (record['kind'] == 'object') r'$type'};
    for (final key in ['labelField', 'summaryField', 'linkField']) {
      if (options[key] is String) fields.add(options[key] as String);
    }
    for (final field in options['detailFields'] as List? ?? []) {
      fields.add(field is String ? field : field['field'] as String);
    }
    final map = options['map'] as Json?;
    if (map != null) {
      fields.addAll(map.entries
          .where((entry) => entry.key.endsWith('Field'))
          .map((entry) => entry.value as String));
      fields.add(
          map['searchField'] as String? ?? options['labelField'] as String);
    }
    final name = host.projectName(project);
    final dataset = ModelQuery(runtime.store).run('model_query', {
      'project': name,
      'limit': 1,
      'query': {
        'from': record['kind'] == 'group' ? 'groups' : 'objects',
        'where': {r'$id': id},
        'select': fields.toList(),
      },
    });
    // Bounded peers from this same publication supply location context. The view
    // never queries the runtime itself and no per-presentation dataset is needed.
    final places = map == null
        ? null
        : ModelQuery(runtime.store).run('model_query', {
            'project': name,
            'limit': 200,
            'query': {
              'from': 'objects',
              'type': type,
              'where': {
                map['latitudeField']: {r'$exists': true},
                map['longitudeField']: {r'$exists': true}
              },
              'select': [
                r'$id',
                options['labelField'],
                ...map.entries
                    .where((entry) => entry.key.endsWith('Field'))
                    .map((entry) => entry.value)
              ],
              'sort': {r'$id': 1},
            },
          });
    final labelIndex = (dataset['columns'] as List).indexWhere((column) =>
        column['meta'] == 'id' && options['labelField'] == r'$id' ||
        column['property'] is List &&
            (column['property'] as List).join('.') == options['labelField']);
    final label = labelIndex >= 0 && (dataset['rows'] as List).isNotEmpty
        ? dataset['rows'][0][labelIndex]
        : null;
    final state = runtime.store.status();
    final module = definition?['module'] as String? ?? 'builtin:card';
    final scene = <String, dynamic>{
      'format': 'cepheus.scene',
      'version': 1,
      'project': name,
      'info': {
        'id': id,
        'type': type,
        'registered': definition != null,
        if (map != null) 'location': _location(dataset, map, options)
      },
      'presentation': {
        'id': 'reference-info',
        'title': label is String && label.isNotEmpty ? label : id,
        'revision': sha256
            .convert(utf8.encode(jsonEncode(definition ?? options)))
            .toString(),
        if (definition != null) 'path': definition['path'],
      },
      'model': {
        for (final key in [
          'session',
          'revision',
          'indexState',
          'stale',
          'diagnosticCount'
        ])
          key: state[key]
      },
      'datasets': {'records': dataset, if (places != null) 'places': places},
      'views': [
        {
          'id': 'info',
          'element': 'cepheus-reference-info',
          'module': module,
          'moduleUrl': module == 'builtin:card'
              ? '/cepheus/views/card.js'
              : projectAssetUrl(
                  name,
                  p.posix.normalize(p.posix.join(
                      p.posix.dirname(definition!['path'] as String), module))),
          'data': {
            'records': 'records',
            if (places != null) 'places': 'places'
          },
          'options': {...options, 'info': true, 'hideMissing': true},
        }
      ],
    };
    final request = scene['info']['location'] as Json?;
    if (request?['status'] == 'pending') {
      final cached = geocoder.cached(request!['name'] as String,
          region: request['region'] as String,
          country: request['country'] as String?);
      if (cached != null) return _applyLocation(scene, cached);
    }
    return scene;
  }

  Json _location(Json dataset, Json map, Json options) {
    final row = _record(dataset);
    String text(dynamic value) => value is String ? value : '';
    final search = text(row[map['searchField'] ?? options['labelField']]);
    return {
      'status': validCoordinates(
              row[map['latitudeField']], row[map['longitudeField']])
          ? 'model'
          : search.isEmpty
              ? 'not_found'
              : 'pending',
      'name': search,
      'region': text(row[map['regionField']]),
      if (map['country'] != null) 'country': map['country']
    };
  }

  Json _record(Json dataset) {
    final rows = dataset['rows'] as List;
    if (rows.isEmpty) return {};
    final columns = dataset['columns'] as List, result = <String, dynamic>{};
    for (var index = 0; index < columns.length; index++) {
      final column = columns[index] as Json;
      final key = column['meta'] != null
          ? '\$${column['meta']}'
          : (column['property'] as List).join('.');
      result[key] = rows[0][index];
    }
    return result;
  }

  /// Async enrichment is requested only after the textual card has rendered.
  /// Keep external results separate from model facts and refresh after awaits.
  Future<Json> locationScene(String id,
      {String? project, String? locale}) async {
    final initial = scene(id, project: project, locale: locale);
    final request = initial['info']['location'] as Json?;
    if (request == null || request['status'] != 'pending') return initial;
    final result = await geocoder.search(request['name'] as String,
        region: request['region'] as String,
        country: request['country'] as String?);
    final current = scene(id, project: project, locale: locale);
    if (jsonEncode(current['info']['location']) != jsonEncode(request))
      return current;
    return _applyLocation(current, result);
  }

  Json _applyLocation(Json current, Json result) {
    current['info']
        ['location'] = {...current['info']['location'] as Json, ...result};
    if (result['status'] != 'matched') return current;
    final view = (current['views'] as List).single as Json;
    final options = view['options'] as Json, map = options['map'] as Json;
    final point = result['match'] as Json;
    final latitude = map['latitudeField'] as String,
        longitude = map['longitudeField'] as String;
    final note = map['noteField'] as String? ?? r'$locationNote';
    final sources = map['sourceField'] as String? ?? r'$locationSources';
    map['noteField'] = note;
    map['sourceField'] = sources;
    final values = <String, dynamic>{
      r'$id': current['info']['id'],
      latitude: point['latitude'],
      longitude: point['longitude'],
      note: point['description'],
      sources: [point['source']]
    };
    (current['datasets'] as Json)['location'] = {
      'session': current['model']['session'],
      'revision': current['model']['revision'],
      'derived': true,
      'origin': 'geocoder',
      'truncated': false,
      'columns': [
        for (final key in values.keys)
          key.startsWith(r'$')
              ? {'meta': key.substring(1)}
              : {'property': key.split('.')}
      ],
      'rows': [values.values.toList()],
    };
    (view['data'] as Json)['location'] = 'location';
    return current;
  }

  Map<String, Json>? _cachedRegistrations;
  String? _cachedRegistrationKey;

  Map<String, Json> _registrations(Directory project) {
    final result = <String, Json>{},
        queue = <(Directory, List<CepIgnoreRule>)>[];
    final ignore = CepIgnore(project.path);
    final source = knowledgeDirectory(project);
    if (p.equals(source.path, project.path)) {
      queue.add((project, const []));
    } else {
      final rules = ignore.load(project);
      if (!ignore.excludes(source, rules, directory: true))
        queue.add((source, rules));
    }
    final watch = Stopwatch()..start();
    final signature = StringBuffer(p.normalize(project.path));
    final candidates = <(String, File, int, DateTime)>[];
    var entries = 0, bytes = 0;
    while (queue.isNotEmpty) {
      final (directory, inheritedRules) = queue.removeLast();
      final rules = ignore.load(directory, inheritedRules);
      for (final entry in directory.listSync(followLinks: false)) {
        if (++entries > 100000 || watch.elapsedMilliseconds > 2000) {
          throw ModelError('INFO_CARD_BUDGET_EXCEEDED',
              'Info card discovery exceeded its budget.');
        }
        if (entry is Directory) {
          if (!ignore.excludes(entry, rules, directory: true))
            queue.add((entry, rules));
          continue;
        }
        if (entry is! File || !entry.path.endsWith('.cepv')) continue;
        if (ignore.excludes(entry, rules, directory: false)) continue;
        final path = p
            .relative(entry.path, from: project.path)
            .split(p.separator)
            .join('/');
        final file = projectFile(project, path);
        final stat = file.statSync();
        bytes += stat.size;
        if (stat.size > 1024 * 1024 || bytes > 32 * 1024 * 1024) {
          throw ModelError('INFO_CARD_BUDGET_EXCEEDED',
              'Info card sources exceed their size budget.');
        }
        signature.write(
            '\n$path:${stat.size}:${stat.modified.microsecondsSinceEpoch}');
        candidates.add((path, file, stat.size, stat.modified));
      }
    }
    // Parsing is the cost; discovery and stats stay exact on every request, so
    // an unchanged set of `.cepv` files reuses the previous registrations.
    final key = signature.toString();
    final cached = _cachedRegistrations;
    if (cached != null && _cachedRegistrationKey == key) return cached;
    for (final (path, file, _, _) in candidates) {
      final source = file.readAsStringSync();
      if (!RegExp(r'^\ufeff?InfoCard[ \t]', multiLine: true).hasMatch(source))
        continue;
      final hash = sha256.convert(utf8.encode(source)).toString();
      for (final declaration in ModelParser(path, source, hash).parse()) {
        if (declaration['type'] != 'InfoCard' ||
            declaration['kind'] != 'object') {
          throw ModelError(
              'INVALID_INFO_CARD',
              'Keep InfoCard declarations in a separate .cepv file.',
              {'source': declaration['origin']});
        }
        final type = declaration['id'] as String;
        if (result.containsKey(type)) {
          throw ModelError(
              'INVALID_INFO_CARD',
              'Duplicate default info card for $type.',
              {'source': declaration['origin']});
        }
        final config = cepProperties(declaration);
        final options = <String, dynamic>{'labelField': r'$id'};
        for (final key in config.keys) {
          if (![
            'module',
            'label',
            'summary',
            'details',
            'links',
            'locale',
            'map'
          ].contains(key)) {
            throw ModelError(
                'INVALID_INFO_CARD',
                'Unknown info card field: $key.',
                {'source': declaration['origin']});
          }
        }
        for (final entry in {
          'label': 'labelField',
          'summary': 'summaryField',
          'links': 'linkField',
          'locale': 'locale'
        }.entries) {
          if (!config.containsKey(entry.key)) continue;
          if (config[entry.key] is! String ||
              (config[entry.key] as String).isEmpty) {
            throw ModelError(
                'INVALID_INFO_CARD',
                '${entry.key} must be nonempty text.',
                {'source': declaration['origin']});
          }
          options[entry.value] = config[entry.key];
        }
        final details = config['details'] ?? <String>[];
        if (details is List &&
            details.every((field) => field is String && field.isNotEmpty)) {
          options['detailFields'] = details;
        } else if (details is Map<String, dynamic> &&
            details.values
                .every((label) => label is String && label.isNotEmpty)) {
          options['detailFields'] = [
            for (final entry in details.entries)
              {'field': entry.key, 'label': entry.value}
          ];
        } else {
          throw ModelError(
              'INVALID_INFO_CARD',
              'details must be a field list or label mapping.',
              {'source': declaration['origin']});
        }
        final module = config['module'] ?? 'builtin:card';
        if (config.containsKey('map')) {
          final mapping = config['map'];
          if (mapping is! Map<String, dynamic> ||
              !mapping.containsKey('latitude') ||
              !mapping.containsKey('longitude') ||
              mapping.keys.any((key) => ![
                    'latitude',
                    'longitude',
                    'note',
                    'sources',
                    'search',
                    'region',
                    'country',
                    'style'
                  ].contains(key)) ||
              mapping.values
                  .any((field) => field is! String || field.isEmpty)) {
            throw ModelError('INVALID_INFO_CARD',
                'map needs latitude/longitude field names; note/sources are optional.');
          }
          options['map'] = {
            if (mapping['country'] != null) 'country': mapping['country'],
            if (mapping['style'] != null) 'mapStyle': mapping['style'],
            for (final entry in mapping.entries)
              if (!['country', 'style'].contains(entry.key))
                {
                  'latitude': 'latitudeField',
                  'longitude': 'longitudeField',
                  'note': 'noteField',
                  'sources': 'sourceField',
                  'search': 'searchField',
                  'region': 'regionField'
                }[entry.key]!: entry.value,
          };
          if (mapping['country'] != null &&
              !RegExp(r'^[A-Za-z]{2}$')
                  .hasMatch(mapping['country'] as String)) {
            throw ModelError('INVALID_INFO_CARD',
                'map.country must be a two-letter country code.');
          }
          if (mapping['style'] != null &&
              !['liberty', 'positron', 'bright', 'dark', '3d', 'offline']
                  .contains(mapping['style'])) {
            throw ModelError('INVALID_INFO_CARD',
                'map.style must be liberty, positron, bright, dark, 3d or offline.');
          }
        }
        if (module != 'builtin:card') {
          if (module is! String || !module.endsWith('.js'))
            throw ModelError('INVALID_INFO_CARD',
                'Use builtin:card or a project JavaScript view.');
          projectFile(project,
              p.posix.normalize(p.posix.join(p.posix.dirname(path), module)));
        }
        result[type] = {
          'path': path,
          'hash': hash,
          'module': module,
          'options': options
        };
      }
    }
    _cachedRegistrations = result;
    _cachedRegistrationKey = key;
    return result;
  }
}
