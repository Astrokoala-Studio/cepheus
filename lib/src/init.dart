import 'dart:io';

import 'package:path/path.dart' as p;

import 'bundled_assets.dart';
import 'core/parser.dart';
import 'version.dart';

/// Scaffold facts and the same portable skill used by `guide` and `skill`.
Json runInit(Directory root, {String? project, bool force = false}) {
  final directory = _projectDirectory(root, project);
  final files = <String, String>{
    '.cepignore': _ignoreTemplate,
    'cepheus/示例.cep': _starterTemplate,
    ..._skillFiles(directory),
  };
  final created = <String>[], skipped = <String>[];
  for (final entry in files.entries) {
    final file = File(p.join(directory.path, entry.key));
    if (file.existsSync() && !force) {
      skipped.add(entry.key);
      continue;
    }
    file.parent.createSync(recursive: true);
    file.writeAsStringSync(entry.value);
    created.add(entry.key);
  }
  return {
    ..._location(root, directory),
    'created': created,
    'skipped': skipped,
    'next': 'cepheus status --root "${directory.path}" --project .',
  };
}

/// Update the complete skill, preserving facts, ViewModels and layout state.
Json runUpgrade(Directory root, {String? project}) {
  final directory = _projectDirectory(root, project);
  if (!directory.existsSync()) {
    throw ModelError('PROJECT_NOT_FOUND', 'Project does not exist.');
  }
  final created = <String>[], updated = <String>[], unchanged = <String>[];
  for (final entry in _skillFiles(directory).entries) {
    final file = File(p.join(directory.path, entry.key));
    if (file.existsSync()) {
      if (file.readAsStringSync() == entry.value) {
        unchanged.add(entry.key);
        continue;
      }
      updated.add(entry.key);
    } else {
      created.add(entry.key);
    }
    file.parent.createSync(recursive: true);
    file.writeAsStringSync(entry.value);
  }
  return {
    ..._location(root, directory),
    'skill': '${_skillPath(directory)}/SKILL.md',
    'state': updated.isNotEmpty
        ? 'updated'
        : created.isNotEmpty
            ? 'created'
            : 'unchanged',
    'created': created,
    'updated': updated,
    'unchanged': unchanged,
    'version': cepheusVersion,
  };
}

Map<String, String> _skillFiles(Directory directory) => {
      for (final entry in bundledSkillAssets.entries)
        '${_skillPath(directory)}/${entry.key}': entry.value,
    };

String _skillPath(Directory directory) => p
    .join(
        Directory(p.join(directory.path, '.agents')).existsSync()
            ? '.agents'
            : 'agents',
        'skills',
        'cepheus')
    .split(p.separator)
    .join('/');

Directory _projectDirectory(Directory root, String? project) {
  final base = p.normalize(p.absolute(root.path));
  final name = project?.trim();
  final target =
      p.normalize(p.join(base, name == null || name.isEmpty ? '.' : name));
  if (name != null && p.isAbsolute(name) ||
      !p.equals(base, target) && !p.isWithin(base, target)) {
    throw ModelError('PROJECT_SCOPE', 'Project must stay inside the root.');
  }
  return Directory(target);
}

Json _location(Directory root, Directory directory) => {
      'root': p.normalize(p.absolute(root.path)),
      'directory': directory.path,
      'project': p
          .relative(directory.path, from: p.absolute(root.path))
          .split(p.separator)
          .join('/'),
    };

const _ignoreTemplate = '''# Gitignore syntax, relative to this file.
drafts/
archive/
*.bak.cep
~*
.obsidian/
''';

const _starterTemplate =
    '''# Facts live in cepheus/; presentation ViewModels use .cepv.
人物 张三
  语言: 汉语
  简介: 示例人物，可以修改或删除。

人物 李四
  认识: @张三
  身份: 同学
''';
