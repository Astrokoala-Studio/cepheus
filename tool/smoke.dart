import 'dart:io';

import 'package:cepheus/cepheus.dart';

void check(bool value, String message) {
  if (!value) throw StateError(message);
}

Future<void> main() async {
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
