import 'dart:io';

import 'package:path/path.dart' as p;

import 'parser.dart';

/// Keep existing project layouts, preferring the dedicated knowledge directory.
Directory knowledgeDirectory(Directory project) {
  final directory = Directory(p.join(project.path, 'cepheus'));
  final kind = FileSystemEntity.typeSync(directory.path, followLinks: false);
  if (kind == FileSystemEntityType.link) {
    throw ModelError('SOURCE_SCOPE', 'Knowledge directory must not be a link.');
  }
  return kind == FileSystemEntityType.directory ? directory : project;
}
