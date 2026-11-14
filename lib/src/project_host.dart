import 'dart:io';

import 'package:path/path.dart' as p;

import 'core/parser.dart';
import 'core/runtime.dart';

/// Owns the project root and one incremental runtime per selected project.
///
/// A standalone Cepheus host can expose several projects below one root:
/// `--root ~/knowledge --project 三国`. Absolute project paths are accepted only
/// when they stay inside the authorized root.
class ProjectHost {
  ProjectHost(this.root, {String? defaultProject})
    : defaultProject = defaultProject ?? p.basename(root.path);

  final Directory root;
  final String defaultProject;
  final Map<String, ModelRuntime> _runtimes = {};

  Directory projectDirectory([String? project]) {
    final requested = (project ?? defaultProject).trim();
    if (requested.isEmpty) return root.absolute;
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
    return Directory(candidate);
  }

  String projectName([String? project]) {
    final directory = projectDirectory(project).absolute.path;
    final rootPath = root.absolute.path;
    if (p.equals(rootPath, directory)) return defaultProject;
    return p.relative(directory, from: rootPath);
  }

  ModelRuntime runtime([String? project]) {
    final directory = projectDirectory(project);
    final key = directory.absolute.path;
    return _runtimes.putIfAbsent(
      key,
      () => ModelRuntime(key),
    );
  }

  Json run(String method, Json input, {String? project}) {
    final name = projectName(input['project'] as String? ?? project);
    final body = {...input, 'project': name};
    return runtime(project).run(method, body);
  }

  Json status({String? project, int limit = 50}) =>
      run('model_status', {'project': project, 'limit': limit}, project: project);

  Json describe(
    String section, {
    String? project,
    String? type,
    String from = 'objects',
    Json? where,
    int limit = 200,
  }) => run('model_describe', {
    'project': project,
    'section': section,
    'from': from,
    if (type != null) 'type': type,
    if (where != null) 'where': where,
    'limit': limit,
  }, project: project);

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
  }) => run('model_neighbors', {
    'project': project,
    'ids': ids,
    'depth': depth,
    'nodeLimit': nodeLimit,
    'edgeLimit': edgeLimit,
  }, project: project);
}
