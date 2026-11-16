import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:cepheus/src/bundled_assets.dart';
import 'package:path/path.dart' as p;

void check(bool value, String message) {
  if (!value) throw StateError(message);
}

Future<void> main() async {
  final declared = RegExp(r'^version:\s*(\S+)\s*$', multiLine: true)
      .firstMatch(File('pubspec.yaml').readAsStringSync())
      ?.group(1);
  check(declared == cepheusVersion, 'Version constant must match pubspec.yaml');
  for (final entry in {
    'web': bundledWebAssets,
    'skills/cepheus': bundledSkillAssets,
  }.entries) {
    final directory = Directory(entry.key);
    final files =
        directory.listSync(recursive: true).whereType<File>().toList();
    check(files.length == entry.value.length, 'Bundled ${entry.key} file set');
    for (final file in files) {
      final key = p
          .relative(file.path, from: directory.path)
          .split(p.separator)
          .join('/');
      check(
          entry.value[key] == file.readAsStringSync().replaceAll('\r\n', '\n'),
          'Stale bundle: ${file.path}; run dart run tool/bundle.dart');
    }
  }
  final root = Directory('examples');
  final host = ProjectHost(root, defaultProject: '三国');

  final status = host.status(project: '三国');
  check(status['indexState'] == 'ready', 'model should be ready');
  check((status['recordCount'] as int) >= 10, 'expected example records');

  final objects = host.query({
    'from': 'objects',
    'type': '人物',
    'select': [r'$id', r'$type'],
  }, project: '三国');
  check((objects['rows'] as List).length == 4, 'expected four characters');

  final schema = host.describe(
    'schema',
    project: '三国',
    type: '人物',
  );
  check((schema['totalRecords'] as int) == 4, 'schema denominator');

  final neighbors = host.neighbors(['刘备'], project: '三国');
  check(neighbors['revision'] != null, 'neighbor result revision');

  stdout.writeln('Cepheus smoke: OK (${status['recordCount']} records)');
}
