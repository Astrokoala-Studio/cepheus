import 'dart:convert';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:path/path.dart' as p;

import 'verify.dart' show check, copyDirectory;

Future<void> main() async {
  final repo = File.fromUri(Platform.script).parent.parent;
  final full = ProjectHost(Directory(p.join(repo.path, 'examples', '三国演义')));
  final scene =
      PresentationService(full).scene('关系星图.html', requireFresh: true);
  check(scene['views'].single['moduleUrl'] == '/cepheus/views/star-map.js',
      'Built-in star-map module resolves');
  final datasets = scene['datasets'] as Map;
  final people = <String>{};
  for (final entry in datasets.entries) {
    final dataset = entry.value as Map;
    check(dataset['truncated'] == false,
        'The example does not silently truncate ${entry.key}');
    check(
        dataset['revision'] == scene['model']['revision'] &&
            dataset['session'] == scene['model']['session'],
        'All view inputs use one runtime publication');
    if ((entry.key as String).startsWith('people')) {
      for (final row in dataset['rows']) {
        people.add(row[0] as String);
      }
    }
  }
  check(people.length == 320 && people.containsAll(['刘备', '曹操', '孙权', '诸葛亮']),
      'Full novel presentation selects every enriched profile');
  check(
      datasets['battles']['rows'].length == 76 &&
          datasets['factions']['rows'].length == 35 &&
          datasets['groups']['rows'].length == 4,
      'Battle, faction and group selections are complete');

  final temporary = await Directory.systemTemp.createTemp('cepheus-star-map-');
  try {
    await copyDirectory(
        Directory(p.join(repo.path, 'examples', '三国')), temporary);
    final document = {
      'format': 'cepheus.presentation',
      'version': 1,
      'id': 'star-map-test',
      'title': 'Star map test',
      'data': {
        'nodes': {
          'query': {
            'from': 'objects',
            'select': [r'$id', r'$type', '星图测试']
          }
        },
        'edges': {
          'query': {
            'from': 'relations',
            'select': [r'$source', r'$target']
          }
        },
      },
      'views': [
        {
          'id': 'map',
          'element': 'map',
          'module': 'builtin:star-map',
          'data': {'nodes': 'nodes', 'edges': 'edges'}
        }
      ],
    };
    File(p.join(temporary.path, 'star.html')).writeAsStringSync(
        '<main id="map"></main><script type="application/cepheus+json">${jsonEncode(document)}</script>');
    final host = ProjectHost(temporary), service = PresentationService(host);
    final before = service.scene('star.html');
    File(p.join(temporary.path, 'change.cep'))
        .writeAsStringSync('人物 刘备\n  星图测试: changed\n');
    final after = service.scene('star.html');
    check(after['model']['revision'] != before['model']['revision'],
        'Source edits publish a new star-map scene');
    check(
        (after['datasets']['nodes']['rows'] as List)
            .any((row) => row[0] == '刘备' && row[2] == 'changed'),
        'Star-map data comes from the current runtime model');
    final server = PresentationServer(host, port: 0);
    final client = HttpClient();
    try {
      await server.start();
      final request = await client
          .getUrl(Uri.parse('${server.url}cepheus/views/star-map.js'));
      final response = await request.close();
      check(
          response.statusCode == 200 &&
              response.headers.contentType?.mimeType == 'text/javascript',
          'Embedded view is delivered as a browser module');
      await response.drain<void>();
    } finally {
      client.close(force: true);
      await server.close();
    }
    stdout.writeln(
        'Star map verification: OK (320 profiles, 76 battles, 35 factions, groups, coherent scenes, live source updates, embedded module)');
  } finally {
    check(
        p.isWithin(Directory.systemTemp.absolute.path, temporary.absolute.path),
        'Temporary cleanup scope');
    await temporary.delete(recursive: true);
  }
}
