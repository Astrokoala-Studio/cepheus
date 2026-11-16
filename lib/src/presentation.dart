import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import 'core/parser.dart';
import 'core/query.dart';
import 'core/store.dart';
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
  PresentationDocument._(this.path, this.spec, this.revision, this.viewModel);
  final String path, revision;
  final Json spec;
  final PresentationViewModel viewModel;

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
    try {
      decoded = path.endsWith('.cepv')
          ? compileViewModelSource(path, html, hash)
          : jsonDecode((path.endsWith('.json') ? html : scripts.single[2]!)
              .replaceFirst(RegExp('^\ufeff'), ''));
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
      if (view.containsKey('options')) _object(view['options'], 'view options');
    }
    return PresentationDocument._(
        path, spec, hash, PresentationViewModel._(data));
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
      'graph': 'nodes',
      'star-map': 'nodes',
      'table': 'rows',
      'card': 'records',
      'map': 'places',
    };
    if (preset is! String || !requiredAliases.containsKey(preset)) {
      _invalid(
          'Unknown presentation. Choose flow, timeline, graph, star-map, table, card or map.');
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
    final aliasOption = preset == 'timeline' ? 'itemAliases' : 'nodeAliases';
    final aliases = ['flow', 'timeline', 'star-map'].contains(preset)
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
      datasets[entry.key] =
          ModelQuery(model, budget: remaining).run('model_query', {
        'project': project,
        'requireFresh': requireFresh,
        'query': definition['query'],
        'limit': definition['limit'] ?? 200,
      });
    }
    return datasets;
  }
}

class PresentationService {
  PresentationService(this.host);
  final ProjectHost host;

  Json scene(String path, {String? project, bool requireFresh = false}) {
    final document =
        PresentationDocument.load(host.projectDirectory(project), path);
    final runtime = host.runtime(project);
    // One runtime publication feeds the view model, which prepares the scene.
    runtime.run('model_status', {});
    final datasets = document.viewModel.evaluate(runtime.store,
        project: host.projectName(project), requireFresh: requireFresh);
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
}
