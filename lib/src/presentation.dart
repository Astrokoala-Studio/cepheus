import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import 'core/parser.dart';
import 'core/query.dart';
import 'core/store.dart';
import 'kanban.dart';
import 'project_host.dart';
import 'view_model_source.dart';

const _maxDocumentBytes = 1024 * 1024;

/// Resolves project-owned documents and assets, including their physical scope.
File projectFile(Directory project, String relative) {
  final root = project.resolveSymbolicLinksSync();
  final candidate = p.normalize(p.join(root, relative));
  if (p.isAbsolute(relative) || !p.isWithin(root, candidate)) {
    throw ModelError('ASSET_SCOPE', 'Asset must stay inside its project.');
  }
  final file = File(candidate);
  if (!file.existsSync()) {
    throw ModelError('ASSET_NOT_FOUND', 'Project asset does not exist.', {
      'path': relative,
    });
  }
  final physical = file.resolveSymbolicLinksSync();
  if (!p.isWithin(root, physical)) {
    throw ModelError('ASSET_SCOPE', 'Asset link escaped its project.');
  }
  return File(physical);
}

String projectAssetUrl(String project, String path) {
  final token = base64Url.encode(utf8.encode(project)).replaceAll('=', '');
  return '/p/$token/${path.split('/').map(Uri.encodeComponent).join('/')}';
}

String presentationUrl(String project, String path) =>
    (path.endsWith('.json') || path.endsWith('.cepv'))
        ? Uri(path: '/present.html', queryParameters: {
            'project': project,
            'viewmodel': path,
          }).toString()
        : projectAssetUrl(project, path);

/// A presentation composes runtime models, an inline view model and view mounts.
class PresentationDocument {
  PresentationDocument._(this.path, this.spec, this.revision, this.viewModel,
      {this.localSource, this.localKeys = const [], this.localIds = const []});
  final String path, revision;
  final Json spec;
  final PresentationViewModel viewModel;

  /// Declarations that live in this `.cepv` only; they never publish.
  final String? localSource;
  final List<String> localKeys, localIds;

  // Saving spatial state must not remount the view or reset its viewport.
  String get definitionRevision {
    if (!path.endsWith('.cepv') && !path.endsWith('.json')) return revision;
    final definition = jsonDecode(jsonEncode(spec)) as Json;
    for (final view in definition['views'] as List) {
      (view['options'] as Map?)?.remove('layout');
    }
    return sha256.convert(utf8.encode(canonical(definition))).toString();
  }

  static PresentationDocument load(Directory project, String path) {
    final isViewModel = path.endsWith('.json') || path.endsWith('.cepv');
    if (!path.endsWith('.html') && !isViewModel) {
      throw ModelError('INVALID_PRESENTATION',
          'Use a .cepv ViewModel, ViewModel JSON, or an HTML composition.');
    }
    final file = projectFile(project, path);
    if (file.lengthSync() > _maxDocumentBytes) {
      throw ModelError('INVALID_PRESENTATION', 'Document exceeds 1 MiB.');
    }
    final html = decodeModelSource(file.readAsBytesSync());
    final hash = sha256.convert(utf8.encode(html)).toString();
    final scripts = RegExp(
      r'<!--[\s\S]*?-->|<script\b([^>]*)>([\s\S]*?)</script\s*>',
      caseSensitive: false,
    ).allMatches(html).where((match) {
      if (match[1] == null)
        return false; // A script example inside an HTML comment.
      final type = RegExp(
        r'''(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)')''',
        caseSensitive: false,
      ).firstMatch(match[1]!);
      return (type?[1] ?? type?[2]) == 'application/cepheus+json';
    }).toList();
    if (path.endsWith('.html') && scripts.length != 1) {
      throw ModelError(
        'INVALID_PRESENTATION',
        'HTML needs exactly one <script type="application/cepheus+json"> spec.',
        {'path': path},
      );
    }
    Object? decoded;
    CompiledViewModel? compiled;
    try {
      if (path.endsWith('.cepv')) {
        compiled = compileViewModelFile(path, html, hash);
        decoded = compiled.spec;
      } else {
        decoded = jsonDecode(
            (path.endsWith('.json') ? html : scripts.single[2]!)
                .replaceFirst(RegExp('^\ufeff'), ''));
      }
    } on FormatException {
      throw ModelError('INVALID_PRESENTATION',
          'ViewModel or embedded spec is not valid JSON.', {
        'path': path,
      });
    }
    final raw = _object(decoded, 'spec');
    final spec = isViewModel ? _fromViewModel(raw, path) : raw;
    _keys(spec, [
      'format',
      'version',
      'id',
      'title',
      'audience',
      'purpose',
      'data',
      'views'
    ]);
    if (spec['format'] != 'cepheus.presentation' || spec['version'] != 1) {
      _invalid('Expected format cepheus.presentation, version 1.');
    }
    for (final key in ['id', 'title']) {
      if (spec[key] is! String || (spec[key] as String).trim().isEmpty) {
        _invalid('$key must be nonempty text.');
      }
    }
    for (final key in ['audience', 'purpose']) {
      if (spec.containsKey(key) && spec[key] is! String) {
        _invalid('$key must be text.');
      }
    }
    final data = _object(spec['data'], 'data');
    if (data.length > 16) _invalid('At most 16 datasets per presentation.');
    for (final entry in data.entries) {
      _name(entry.key);
      final dataset = _object(entry.value, 'dataset');
      _keys(dataset, ['query', 'limit']);
      _object(dataset['query'], 'query');
      if (dataset.containsKey('limit') &&
          (dataset['limit'] is! int ||
              dataset['limit'] < 1 ||
              dataset['limit'] > 200)) {
        _invalid('Dataset limit must be an integer from 1 to 200.');
      }
    }
    final views = spec['views'];
    if (views is! List || views.length > 32)
      _invalid('views must be a list of at most 32 mounts.');
    final ids = <String>{}, elements = <String>{};
    for (final raw in views) {
      final view = _object(raw, 'view');
      _keys(view, ['id', 'module', 'element', 'data', 'options']);
      for (final key in ['id', 'element']) {
        if (view[key] is! String) _invalid('View $key must be text.');
        _name(view[key] as String);
      }
      if (!ids.add(view['id']) || !elements.add(view['element'])) {
        _invalid('View IDs and mount elements must be unique.');
      }
      final module = view['module'];
      if (module is! String) _invalid('View module must be text.');
      if (module.startsWith('builtin:')) {
        if (![
          'builtin:graph',
          'builtin:star-map',
          'builtin:flow',
          'builtin:timeline',
          'builtin:kanban',
          'builtin:table',
          'builtin:map',
          'builtin:card'
        ].contains(module)) {
          _invalid('Unknown built-in view: $module');
        }
      } else {
        if (!module.endsWith('.js'))
          _invalid('Custom view modules must be JavaScript files.');
        projectFile(project, _modulePath(path, module));
      }
      final bindings = _object(view['data'], 'view data bindings');
      for (final binding in bindings.entries) {
        _name(binding.key);
        if (binding.value is! String || !data.containsKey(binding.value)) {
          _invalid('View binding must name a declared dataset.');
        }
      }
      if (view.containsKey('options')) {
        final options = _object(view['options'], 'view options');
        if (module == 'builtin:kanban') {
          validateKanbanOptions(options, path: path);
        }
      }
    }
    return PresentationDocument._(
        path, spec, hash, PresentationViewModel._(data),
        localSource: compiled?.localSource,
        localKeys: compiled?.localKeys ?? const [],
        localIds: compiled?.localIds ?? const []);
  }

  static String _modulePath(String path, String module) =>
      p.posix.normalize(p.posix.join(p.posix.dirname(path), module));

  static Json _fromViewModel(Json input, String path) {
    _keys(input, [
      'format',
      'version',
      'presentation',
      'title',
      'audience',
      'purpose',
      'data',
      'options',
      'layout'
    ]);
    if (input['format'] != 'cepheus.viewmodel' || input['version'] != 1) {
      _invalid('Expected format cepheus.viewmodel, version 1.');
    }
    final preset = input['presentation'];
    const requiredAliases = {
      'flow': 'nodes',
      'timeline': 'items',
      'kanban': 'items',
      'graph': 'nodes',
      'star-map': 'nodes',
      'table': 'rows',
      'card': 'records',
      'map': 'places',
    };
    if (preset is! String || !requiredAliases.containsKey(preset)) {
      _invalid(
          'Unknown presentation. Choose flow, timeline, kanban, graph, star-map, table, card or map.');
    }
    final data = _object(input['data'], 'data');
    final options = input.containsKey('options')
        ? _object(input['options'], 'options')
        : <String, dynamic>{};
    if (options.containsKey('layout'))
      _invalid('Declare layout at the ViewModel top level.');
    final layout = input.containsKey('layout')
        ? presentationLayout(input['layout'])
        : null;
    if (layout != null && preset != 'flow')
      _invalid('Saved node positions currently apply to flow presentations.');
    final aliasOption =
        ['timeline', 'kanban'].contains(preset) ? 'itemAliases' : 'nodeAliases';
    final aliases = ['flow', 'timeline', 'kanban', 'star-map'].contains(preset)
        ? options[aliasOption] ?? [requiredAliases[preset]]
        : [requiredAliases[preset]];
    if (aliases is! List ||
        aliases.isEmpty ||
        aliases.any((alias) => alias is! String || !data.containsKey(alias))) {
      _invalid(
          'Bind ${requiredAliases[preset]} (or configured aliases) to a runtime query in data.');
    }
    if (options.containsKey('compact') && options['compact'] is! bool)
      _invalid('compact must be a boolean.');
    if (options.containsKey('showTitle') && options['showTitle'] is! bool)
      _invalid('showTitle must be a boolean.');
    final title = input['title'] ?? p.posix.basenameWithoutExtension(path);
    return {
      'format': 'cepheus.presentation',
      'version': 1,
      'id':
          'vm-${sha256.convert(utf8.encode(path)).toString().substring(0, 32)}',
      'title': title,
      for (final key in ['audience', 'purpose'])
        if (input.containsKey(key)) key: input[key],
      'data': data,
      'views': [
        {
          'id': 'main',
          'element': 'cepheus-view',
          'module': 'builtin:$preset',
          'data': {for (final alias in data.keys) alias: alias},
          'options': {
            'compact': true,
            if (preset == 'flow') 'direction': 'auto',
            if (preset == 'flow') 'minimap': false,
            ...options,
            if (layout != null) 'layout': layout
          },
        }
      ],
    };
  }

  static Never _invalid(String message) =>
      throw ModelError('INVALID_PRESENTATION', message);

  static Json _object(dynamic value, String name) {
    if (value is! Map || value.keys.any((key) => key is! String)) {
      _invalid('$name must be an object.');
    }
    return Map<String, dynamic>.from(value);
  }

  static void _keys(Json value, List<String> allowed) {
    if (value.keys.any((key) => !allowed.contains(key)))
      _invalid('Unknown spec field.');
  }

  static void _name(String value) {
    if (!RegExp(r'^[A-Za-z][A-Za-z0-9_-]{0,63}$').hasMatch(value)) {
      _invalid(
          'Dataset, view and mount names need 1–64 ASCII identifier characters.');
    }
  }
}

/// The spec's data section is its view model: selections and projections that
/// prepare runtime model data for views. It has no rendering or filesystem work.
class PresentationViewModel {
  PresentationViewModel._(this.data);
  final Json data;

  Json evaluate(ModelStore model,
      {required String project, bool requireFresh = false}) {
    final watch = Stopwatch()..start();
    final datasets = <String, dynamic>{};
    for (final entry in data.entries) {
      final remaining = const Duration(seconds: 2) - watch.elapsed;
      if (remaining <= Duration.zero) {
        throw ModelError(
            'QUERY_BUDGET_EXCEEDED', 'Scene exceeded its execution budget.');
      }
      final definition = entry.value as Map;
      final result = ModelQuery(model, budget: remaining).run('model_query', {
        'project': project,
        'requireFresh': requireFresh,
        'query': definition['query'],
        'limit': definition['limit'] ?? 200,
      });
      // Views that page, sort or filter re-run this same query against the
      // runtime. Ship the evaluated spec with the data so they never guess it.
      datasets[entry.key] = {
        ...result,
        'query': definition['query'],
        'limit': definition['limit'] ?? 200,
      };
    }
    return datasets;
  }
}

class PresentationService {
  PresentationService(this.host);
  final ProjectHost host;
  final _overlays = <String, ModelStore>{};

  Json scene(String path, {String? project, bool requireFresh = false}) {
    final document =
        PresentationDocument.load(host.projectDirectory(project), path);
    final runtime = host.runtime(project);
    // One runtime publication feeds the view model, which prepares the scene.
    // A caller that demands current files overrides the watcher's publication.
    runtime.run('model_status', {'requireFresh': requireFresh});
    final store = _sceneStore(runtime.store, document);
    final datasets = document.viewModel.evaluate(store,
        project: host.projectName(project), requireFresh: requireFresh);
    _checkRelations(document, datasets, store);
    _checkKanban(document, datasets, store);
    final state = runtime.store.status();
    final scene = <String, dynamic>{
      'format': 'cepheus.scene',
      'version': 1,
      'project': host.projectName(project),
      'presentation': {
        'id': document.spec['id'],
        'title': document.spec['title'],
        'path': path,
        'revision': document.revision,
        'definitionRevision': document.definitionRevision,
        if (document.spec.containsKey('audience'))
          'audience': document.spec['audience'],
        if (document.spec.containsKey('purpose'))
          'purpose': document.spec['purpose'],
      },
      'model': {
        for (final key in [
          'session',
          'revision',
          'indexState',
          'stale',
          'diagnosticCount'
        ])
          key: state[key],
      },
      'datasets': datasets,
      'views': [
        for (final raw in document.spec['views'] as List)
          {
            ...raw as Map,
            'moduleUrl': (raw['module'] as String).startsWith('builtin:')
                ? '/cepheus/views/${(raw['module'] as String).substring(8)}.js'
                : projectAssetUrl(
                    project ?? host.defaultProject,
                    PresentationDocument._modulePath(
                        path, raw['module'] as String)),
          },
      ],
    };
    if (utf8.encode(jsonEncode(scene)).length > _maxDocumentBytes) {
      throw ModelError(
          'SCENE_TOO_LARGE', 'Scene exceeds 1 MiB; narrow its datasets.');
    }
    return scene;
  }

  /// Local declarations extend the model for this scene only and never publish.
  /// They may add identities, never restate one the model already owns: the same
  /// ID meaning two things is worse than having no local layer at all.
  ModelStore _sceneStore(ModelStore base, PresentationDocument document) {
    final source = document.localSource;
    if (source == null) return base;
    for (var index = 0; index < document.localKeys.length; index++) {
      if (base.record(document.localKeys[index]) != null) {
        throw ModelError(
            'INVALID_PRESENTATION',
            'A local declaration reuses the model identity '
                '${index < document.localIds.length ? document.localIds[index] : document.localKeys[index]}; '
                'rename it or promote it to a .cep file.');
      }
    }
    if (base.status()['stale'] == true) {
      throw ModelError('MODEL_NOT_CURRENT',
          'Model changes are unpublished; local declarations wait for a current model.');
    }
    // The scene is polled, so reuse the overlay until either side moves.
    final key = '${document.revision}|${base.session}|${base.revision}';
    final cached = _overlays[key];
    if (cached != null) return cached;
    final overlay = base.fork();
    final status = overlay.apply({'${document.path}#local': source});
    final diagnostics = status['diagnostics'];
    if (diagnostics is List && diagnostics.isNotEmpty) {
      final first = diagnostics.first;
      throw ModelError(
          'INVALID_PRESENTATION',
          first is Map && first['message'] is String
              ? first['message'] as String
              : 'Local declarations are invalid.');
    }
    if (_overlays.length >= 4) _overlays.clear();
    return _overlays[key] = overlay;
  }

  /// A relation field is a fact about the model, so a typo must fail here
  /// instead of silently drawing no edge. Names come from the types actually
  /// selected, so an empty relation stays valid.
  void _checkRelations(
      PresentationDocument document, Json datasets, ModelStore store) {
    const roles = {
      'flow': 'nodes',
      'timeline': 'items',
      'kanban': 'items',
      'graph': 'nodes',
      'star-map': 'nodes',
      'table': 'rows',
      'card': 'records',
      'map': 'places',
    };
    for (final raw in document.spec['views'] as List) {
      final view = raw as Map;
      final options = view['options'];
      if (options is! Map) continue;
      final relations = options['relations'];
      if (relations is! List || relations.isEmpty) continue;
      final module = view['module'] as String;
      final role =
          module.startsWith('builtin:') ? roles[module.substring(8)] : null;
      if (role == null) continue;
      final alias = (view['data'] as Map?)?[role];
      if (alias is! String) continue;
      final observed = _observedFields(store, datasets[alias]);
      if (observed == null) continue;
      for (final field in relations) {
        if (field is! String || observed.contains(field)) continue;
        throw ModelError(
          'INVALID_PRESENTATION',
          'Relation field is not a property of the selected records: $field'
              '${_suggestion(field, observed)}',
          {'path': document.path, 'field': field},
        );
      }
    }
  }

  /// Kanban binds arbitrary item types and may also bind a status catalog.
  /// Column references are checked against the evaluated catalog, while field
  /// references are checked against the item types actually selected.
  void _checkKanban(
      PresentationDocument document, Json datasets, ModelStore store) {
    for (final raw in document.spec['views'] as List) {
      final view = raw as Map;
      if (view['module'] != 'builtin:kanban') continue;
      final options = view['options'] is Map
          ? Map<String, dynamic>.from(view['options'] as Map)
          : <String, dynamic>{};
      final itemAliases = options['itemAliases'] is List
          ? (options['itemAliases'] as List).whereType<String>().toList()
          : ['items'];
      final statusAliases = options['statusAliases'] is List
          ? (options['statusAliases'] as List).whereType<String>().toList()
          : ['statuses'];
      final itemFields = <String>{};
      for (final alias in itemAliases) {
        final observed = _observedFields(store, datasets[alias]);
        if (observed != null) itemFields.addAll(observed);
      }
      final statusIds = <String>{};
      for (final alias in statusAliases) {
        final dataset = datasets[alias];
        if (dataset is! Map) continue;
        final columns = dataset['columns'], rows = dataset['rows'];
        if (columns is! List || rows is! List) continue;
        final idIndex = columns
            .indexWhere((column) => column is Map && column['meta'] == 'id');
        if (idIndex < 0) continue;
        for (final row in rows) {
          if (row is! List || row.length <= idIndex) continue;
          final id = row[idIndex];
          if (id is String && id.isNotEmpty) statusIds.add(id);
        }
      }
      checkKanbanScene(options,
          datasets: datasets.keys.cast<String>().toSet(),
          statusIds: statusIds.toList(),
          itemFields: itemFields.isEmpty ? null : itemFields,
          path: document.path);
    }
  }

  /// Null when the dataset selected no objects, where absence proves nothing.
  Set<String>? _observedFields(ModelStore store, dynamic dataset) {
    if (dataset is! Map) return null;
    final columns = dataset['columns'], rows = dataset['rows'];
    if (columns is! List || rows is! List) return null;
    final idIndex =
        columns.indexWhere((column) => column is Map && column['meta'] == 'id');
    if (idIndex < 0) return null;
    final types = <String>{};
    for (final row in rows) {
      if (row is! List || row.length <= idIndex) continue;
      final record = store.record(entityKey(row[idIndex] as String? ?? ''));
      final type = record?['type'];
      if (type is String) types.add(type);
    }
    if (types.isEmpty) return null;
    final names = <String>{};
    for (final record in store.records) {
      if (record['kind'] != 'object' || !types.contains(record['type']))
        continue;
      final props = record['props'];
      if (props is Map) names.addAll(props.keys.whereType<String>());
    }
    return names;
  }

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
}
