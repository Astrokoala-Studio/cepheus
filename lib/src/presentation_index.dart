import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import 'core/discovery.dart';
import 'core/ignore.dart';
import 'core/parser.dart';
import 'presentation.dart';
import 'project_host.dart';
import 'view_model_source.dart';

/// Discovers the project ViewModels behind the home presentation launcher.
///
/// The walk follows model discovery: `.cepignore` rules apply and a `cepheus/`
/// knowledge directory limits automatic discovery to its subtree. A broken
/// ViewModel stays listed with its reason instead of disappearing, so the home
/// page can point at the file that needs fixing. `InfoCard` registrations are
/// not presentable and never become entries.
class PresentationIndex {
  PresentationIndex(this.host);
  final ProjectHost host;
  final Map<String, Json> _cache = {};

  static const _maxFiles = 500;
  static const _maxDocumentBytes = 1024 * 1024;
  static const _budget = Duration(seconds: 3);
  static const _presets = [
    'flow',
    'kanban',
    'timeline',
    'gantt',
    'infographic',
    'table',
    'graph',
    'star-map',
    'map',
    'card',
  ];

  Json list({String? project}) {
    final directory = host.projectDirectory(project);
    final root = directory.path;
    final ignore = CepIgnore(root);
    final knowledge = knowledgeDirectory(directory);
    final queue = <(Directory, List<CepIgnoreRule>)>[];
    if (p.equals(knowledge.path, root)) {
      queue.add((directory, const []));
    } else {
      final rules = ignore.load(directory);
      if (!ignore.excludes(knowledge, rules, directory: true)) {
        queue.add((knowledge, rules));
      }
    }
    final entries = <Json>[];
    final clock = Stopwatch()..start();
    var files = 0, truncated = false;
    while (queue.isNotEmpty) {
      if (clock.elapsed > _budget) {
        truncated = true;
        break;
      }
      final (folder, inherited) = queue.removeLast();
      // Links are never followed: a project cannot widen its own discovery.
      if (FileSystemEntity.typeSync(folder.path, followLinks: false) ==
          FileSystemEntityType.link) continue;
      List<FileSystemEntity> listing;
      try {
        listing = folder.listSync(followLinks: false);
      } on FileSystemException {
        continue;
      }
      final rules = ignore.load(folder, inherited);
      for (final entry in listing) {
        if (entry is Directory) {
          if (!ignore.excludes(entry, rules, directory: true)) {
            queue.add((entry, rules));
          }
          continue;
        }
        if (entry is! File || !entry.path.toLowerCase().endsWith('.cepv')) {
          continue;
        }
        if (ignore.excludes(entry, rules, directory: false)) continue;
        if (++files > _maxFiles) {
          truncated = true;
          break;
        }
        final relative =
            p.relative(entry.path, from: root).split(p.separator).join('/');
        final described = _describe(directory, relative);
        if (described != null) entries.add(described);
      }
      if (truncated) break;
    }
    entries.sort(_compare);
    return {
      'project': host.projectName(project),
      'projectPath': project ?? host.defaultProject,
      'count': entries.length,
      'truncated': truncated,
      'presentations': entries,
    };
  }

  int _compare(Json left, Json right) {
    final rank = _presets.indexOf(left['presentation'] as String? ?? '');
    final other = _presets.indexOf(right['presentation'] as String? ?? '');
    final byPreset = (rank < 0 ? _presets.length : rank)
        .compareTo(other < 0 ? _presets.length : other);
    if (byPreset != 0) return byPreset;
    final byTitle = (left['title'] as String)
        .toLowerCase()
        .compareTo((right['title'] as String).toLowerCase());
    return byTitle != 0
        ? byTitle
        : (left['path'] as String).compareTo(right['path'] as String);
  }

  /// Metadata comes from the ViewModel declaration, validity from the same
  /// document loader the presentation shell uses.
  Json? _describe(Directory project, String relative) {
    final File file;
    try {
      file = projectFile(project, relative);
    } on ModelError {
      return null;
    }
    final FileStat stat;
    try {
      stat = file.statSync();
    } on FileSystemException {
      return null;
    }
    final key = '${project.path}|$relative|'
        '${stat.modified.millisecondsSinceEpoch}|${stat.size}';
    final cached = _cache[key];
    if (cached != null) return cached;
    final modified = stat.modified.millisecondsSinceEpoch;
    if (stat.size > _maxDocumentBytes) {
      return _remember(
          key,
          _invalid(relative, modified, 'INVALID_PRESENTATION',
              'Document exceeds 1 MiB.'));
    }
    try {
      final source = decodeModelSource(file.readAsBytesSync());
      final hash = sha256.convert(utf8.encode(source)).toString();
      final declarations = ModelParser(relative, source, hash).parse();
      final models = [
        for (final item in declarations)
          if (item['kind'] == 'object' && item['type'] == 'ViewModel') item
      ];
      // An InfoCard-only `.cepv` registers defaults; it is not a presentation.
      if (models.isEmpty) return null;
      final declaration = models.first;
      final props = cepProperties(declaration);
      String? text(String name) {
        final value = props[name];
        return value is String && value.trim().isNotEmpty ? value : null;
      }

      Json? error;
      try {
        PresentationDocument.load(project, relative);
      } on ModelError catch (failure) {
        error = {'code': failure.code, 'message': failure.message};
      } on FileSystemException {
        error = {
          'code': 'SOURCE_READ_FAILED',
          'message': 'Cannot read the presentation.'
        };
      }
      return _remember(key, {
        'path': relative,
        'title': text('title') ?? declaration['id'] as String,
        'presentation': text('presentation'),
        if (text('purpose') != null) 'purpose': text('purpose'),
        if (text('audience') != null) 'audience': text('audience'),
        'valid': error == null,
        if (error != null) 'error': error,
        if (props['layout'] != null) 'layout': true,
        'modified': modified,
      });
    } on FormatException {
      return _remember(
          key,
          _invalid(relative, modified, 'SOURCE_ENCODING',
              'ViewModel source must be UTF-8.'));
    } on FileSystemException {
      return _remember(
          key,
          _invalid(relative, modified, 'SOURCE_READ_FAILED',
              'Cannot read the ViewModel.'));
    } on ModelError catch (failure) {
      return _remember(
          key, _invalid(relative, modified, failure.code, failure.message));
    }
  }

  Json _invalid(String path, int modified, String code, String message) => {
        'path': path,
        'title': p.posix.basenameWithoutExtension(path),
        'presentation': null,
        'valid': false,
        'error': {'code': code, 'message': message},
        'modified': modified,
      };

  Json _remember(String key, Json entry) {
    if (_cache.length >= 1024) _cache.clear();
    return _cache[key] = entry;
  }
}
