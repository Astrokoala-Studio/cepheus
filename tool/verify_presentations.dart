import 'dart:convert';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:cepheus/src/presentation.dart' show projectAssetUrl;
import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import 'verify.dart' show check, copyDirectory, expectError;

List<Map<String, dynamic>> records(Map dataset) {
  final keys = [
    for (final column in dataset['columns'])
      column['meta'] == null
          ? (column['property'] as List).join('.')
          : '\$${column['meta']}'
  ];
  return [
    for (final row in dataset['rows'])
      {for (var i = 0; i < keys.length; i++) keys[i]: row[i]}
  ];
}

Future<void> main() async {
  final repo = File.fromUri(Platform.script).parent.parent;
  final novel = ProjectHost(Directory(p.join(repo.path, 'examples', '三国演义')));
  final scene =
      PresentationService(novel).scene('曹操平定河北.cepv', requireFresh: true);
  final events = records(scene['datasets']['items']);
  check(
      events.length == 7, 'Seven scoped events, with one compact presentation');
  check(
      jsonEncode(events.map((item) => item[r'$id']).toList()) ==
          jsonEncode(
              ['官渡之战', '仓亭之战', '袁氏兄弟争位', '曹操攻冀州', '南皮破袁谭', '白狼山之战', '公孙康献首']),
      'Narrative order stays separate from calendar dates');
  for (final dataset in (scene['datasets'] as Map).values) {
    check(
        dataset['truncated'] == false &&
            dataset['session'] == scene['model']['session'] &&
            dataset['revision'] == scene['model']['revision'],
        'Bounded datasets share one fresh runtime publication');
  }
  for (final event in events) {
    final quote = event['讲解摘录'];
    if (quote is! String) continue;
    check(
        (event['回目'] as List).any((ref) => (novel
                .runtime()
                .store
                .record('entity:${ref[r'$ref']}')!['props']['正文'] as String)
            .contains(quote)),
        'Exact quotation appears in a cited chapter: ${event[r'$id']}');
  }
  final view = scene['views'].single;
  check(
      view['moduleUrl'] == '/cepheus/views/timeline.js' &&
          view['element'] == 'cepheus-view' &&
          view['options']['compact'] == true,
      'One ViewModel binds a reusable presentation to the runtime-owned mount');

  final temporary = await Directory.systemTemp.createTemp('cepheus-patterns-');
  try {
    await copyDirectory(
        Directory(p.join(repo.path, 'examples', 'presentation-patterns')),
        temporary);
    final host = ProjectHost(temporary), service = PresentationService(host);
    final before = service.scene('flow.viewmodel.json', requireFresh: true);
    final timeline =
        service.scene('timeline.viewmodel.json', requireFresh: true);
    check(
        before['datasets']['nodes']['rows'].length == 5 &&
            timeline['datasets']['items']['rows'].length == 5,
        'The same views support an unrelated model with English field names');
    final source = File(p.join(temporary.path, 'workflow.cep'));
    source.writeAsStringSync(source.readAsStringSync().replaceFirst(
        'label: Define the question', 'label: A revised question'));
    final after = service.scene('flow.viewmodel.json', requireFresh: true);
    check(
        after['model']['revision'] != before['model']['revision'] &&
            records(after['datasets']['nodes'])
                .any((item) => item['label'] == 'A revised question'),
        'Editing model facts publishes new view-model outputs');

    final vmFile = File(p.join(temporary.path, 'flow.viewmodel.json'));
    final original = vmFile.readAsStringSync();
    final vm = jsonDecode(original) as Map<String, dynamic>;
    (vm['options'] as Map)['labelField'] = 'summary';
    vmFile.writeAsStringSync(jsonEncode(vm));
    final changed = service.scene('flow.viewmodel.json');
    check(
        changed['presentation']['revision'] !=
                after['presentation']['revision'] &&
            changed['model']['revision'] == after['model']['revision'] &&
            changed['views'].single['options']['labelField'] == 'summary',
        'Changing only a ViewModel changes bindings without recompiling model facts');
    for (final invalid in [
      {...vm, 'presentation': 'unknown'},
      {...vm, 'data': {}},
      {...vm, 'unexpected': true},
      {
        ...vm,
        'options': {'compact': 'yes'}
      },
      {
        ...vm,
        'options': {
          'nodeAliases': ['not-bound']
        }
      },
    ]) {
      vmFile.writeAsStringSync(jsonEncode(invalid));
      expectError(
          'INVALID_PRESENTATION', () => service.scene('flow.viewmodel.json'));
    }
    vmFile.writeAsStringSync(original);
    expectError(
        'ASSET_SCOPE',
        () =>
            PresentationDocument.load(temporary, '../outside.viewmodel.json'));
    final minimal = File(p.join(temporary.path, 'minimal.viewmodel.json'));
    minimal.writeAsStringSync(jsonEncode({
      'format': 'cepheus.viewmodel',
      'version': 1,
      'presentation': 'table',
      'data': {
        'rows': {
          'query': {
            'from': 'objects',
            'type': 'Step',
            'select': [r'$id', 'label']
          }
        }
      },
    }));
    check(
        service
                .scene('minimal.viewmodel.json')['datasets']['rows']['rows']
                .length ==
            5,
        'A minimal ViewModel needs neither HTML nor options nor title');

    final manifest = jsonDecode(
        File(p.join(repo.path, 'web', 'views', 'compiled', 'build.json'))
            .readAsStringSync()) as Map;
    check(
        !manifest['packages'].containsKey('react') &&
            manifest['packages'].containsKey('@xyflow/svelte') &&
            manifest['packages'].containsKey('flowbite-svelte'),
        'Bundles contain the selected frameworks');
    final server = PresentationServer(host,
            port: 0, presentation: 'flow.viewmodel.json'),
        client = HttpClient();
    try {
      await server.start();
      final rootRequest = await client.getUrl(Uri.parse(server.url));
      rootRequest.followRedirects = false;
      final rootResponse = await rootRequest.close();
      final location = Uri.parse(rootResponse.headers.value('location')!);
      check(
          rootResponse.statusCode == 302 &&
              location.path == '/present.html' &&
              location.queryParameters['viewmodel'] == 'flow.viewmodel.json',
          'Primary ViewModel opens the runtime-owned shell');
      await rootResponse.drain<void>();
      final shell = await (await client
              .getUrl(Uri.parse(server.url).resolve(location.toString())))
          .close();
      check(
          shell.statusCode == 200 &&
              shell.headers.value('x-frame-options') == null,
          'Only the runtime presentation shell permits cross-origin embedding');
      check(
          (await utf8.decoder.bind(shell).join()).contains('id="cepheus-view"'),
          'Runtime owns the mount so authors write only a ViewModel');
      final scoped = await (await client.getUrl(Uri.parse(server.url)
              .resolve(projectAssetUrl('.', 'flow.viewmodel.json'))))
          .close();
      check(
          scoped.statusCode == 200 &&
              scoped.headers.contentType?.mimeType == 'application/json' &&
              scoped.headers.value('x-frame-options') == 'SAMEORIGIN',
          'Project assets retain their existing policy and JSON MIME type');
      await scoped.drain<void>();
      for (final asset in [
        'present.html',
        'present.js',
        'client.js',
        'views/flow.js',
        'views/timeline.js',
        'views/kanban.js',
        for (final name in (manifest['files'] as Map).keys)
          'views/compiled/$name'
      ]) {
        final response = await (await client
                .getUrl(Uri.parse('${server.url}cepheus/$asset')))
            .close();
        check(
            response.statusCode == 200, 'Embedded asset is available: $asset');
        final bytes = await response
            .fold<List<int>>([], (all, chunk) => all..addAll(chunk));
        check(
            sha256.convert(bytes).toString() ==
                sha256
                    .convert(utf8.encode(File(p.join(repo.path, 'web', asset))
                        .readAsStringSync()
                        .replaceAll('\r\n', '\n')))
                    .toString(),
            'Served asset matches its checked-in output: $asset');
        if (asset.endsWith('.js'))
          check(response.headers.contentType?.mimeType == 'text/javascript',
              'Browser module MIME type');
      }
    } finally {
      client.close(force: true);
      await server.close();
    }
    stdout.writeln(
        'Presentation verification: OK (single-file ViewModels, compact presets, scoped embedding, live model/binding updates, Hebei scope and quotations, bundled libraries)');
  } finally {
    check(
        p.isWithin(Directory.systemTemp.absolute.path, temporary.absolute.path),
        'Scoped temporary cleanup');
    await temporary.delete(recursive: true);
  }
}
