import 'dart:io';
import 'dart:async';

import 'package:path/path.dart' as p;

import 'core/parser.dart';
import 'core/runtime.dart';

/// Owns the project root and one incremental runtime per selected project.
///
/// A standalone Cepheus host can expose several projects below one root:
/// `--root ~/knowledge --project 三国`. Absolute project paths are accepted only
/// when they stay inside the authorized root.
class ProjectHost {
  ProjectHost(Directory root, {String? defaultProject})
      : root = Directory(p.normalize(root.absolute.path)),
        defaultProject = defaultProject ?? '.';

  final Directory root;
  final String defaultProject;
  final Map<String, ModelRuntime> _runtimes = {};
  final _watchClients = <Object>{};

  /// A resident service holds a lease. Sharing a host between services keeps
  /// watchers alive until the last service releases its lease.
  Future<Future<void> Function()> watch() async {
    final token = Object();
    _watchClients.add(token);
    try {
      runtime();
      await Future.wait(
          _runtimes.values.map((runtime) => runtime.startWatching()));
    } catch (_) {
      _watchClients.remove(token);
      if (_watchClients.isEmpty) await _stopWatching();
      rethrow;
    }
    return () async {
      if (!_watchClients.remove(token) || _watchClients.isNotEmpty) return;
      await _stopWatching();
    };
  }

  Future<void> _stopWatching() =>
      Future.wait(_runtimes.values.map((runtime) => runtime.stopWatching()));
  Future<void> close() async {
    _watchClients.clear();
    await _stopWatching();
  }

  Directory projectDirectory([String? project]) {
    final requested = (project ?? defaultProject).trim();
    if (requested.isEmpty) return root;
    final candidate = p.isAbsolute(requested)
        ? p.normalize(requested)
        : p.normalize(p.join(root.path, requested));
    final rootPath = p.normalize(root.absolute.path);
    if (!p.equals(rootPath, candidate) && !p.isWithin(rootPath, candidate)) {
      throw ModelError(
        'PROJECT_SCOPE',
        'Project must stay inside the authorized root.',
        {'root': rootPath, 'project': candidate},
      );
    }
    final directory = Directory(candidate);
    if (!directory.existsSync()) {
      throw ModelError(
          'PROJECT_NOT_FOUND', 'Project directory does not exist.', {
        'project': candidate,
      });
    }
    final physicalRoot = root.resolveSymbolicLinksSync();
    final physicalProject = directory.resolveSymbolicLinksSync();
    if (!p.equals(physicalRoot, physicalProject) &&
        !p.isWithin(physicalRoot, physicalProject)) {
      throw ModelError(
          'PROJECT_SCOPE', 'Project link escaped the authorized root.');
    }
    return Directory(physicalProject);
  }

  String projectName([String? project]) {
    final directory = projectDirectory(project).absolute.path;
    final rootPath = root.resolveSymbolicLinksSync();
    if (p.equals(rootPath, directory)) return p.basename(rootPath);
    return p.relative(directory, from: rootPath);
  }

  ModelRuntime runtime([String? project]) {
    final directory = projectDirectory(project);
    final key = directory.absolute.path;
    return _runtimes.putIfAbsent(
      key,
      () {
        final runtime = ModelRuntime(key);
        if (_watchClients.isNotEmpty) unawaited(runtime.startWatching());
        return runtime;
      },
    );
  }

  Json run(String method, Json input, {String? project}) {
    final requested = input['project'];
    if (requested != null && requested is! String) {
      throw ModelError('INVALID_PROJECT', 'Project must be a path string.');
    }
    final selected = requested as String? ?? project;
    final name = projectName(selected);
    final body = {...input, 'project': name};
    return runtime(selected).run(method, body);
  }

  Json status({String? project, int limit = 50}) =>
      run('model_status', {'project': project, 'limit': limit},
          project: project);

  Json describe(
    String section, {
    String? project,
    String? type,
    String from = 'objects',
    Json? where,
    int limit = 200,
  }) =>
      run(
          'model_describe',
          {
            'project': project,
            'section': section,
            'from': from,
            if (type != null) 'type': type,
            if (where != null) 'where': where,
            'limit': limit,
          },
          project: project);

  Json query(Json query, {String? project, int limit = 200}) => run(
        'model_query',
        {'project': project, 'query': query, 'limit': limit},
        project: project,
      );

  Json neighbors(
    List<String> ids, {
    String? project,
    int depth = 1,
    int nodeLimit = 200,
    int edgeLimit = 500,
  }) =>
      run(
          'model_neighbors',
          {
            'project': project,
            'ids': ids,
            'depth': depth,
            'nodeLimit': nodeLimit,
            'edgeLimit': edgeLimit,
          },
          project: project);
}
