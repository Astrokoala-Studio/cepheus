import 'dart:convert';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:cepheus/src/presentation.dart' show projectAssetUrl;
import 'package:path/path.dart' as p;

import 'verify.dart' show check, copyDirectory, expectError;
import 'verify_presentations.dart' show records;

Future<void> main(List<String> args) async {
  final repo = File.fromUri(Platform.script).parent.parent;
  final temporary = await Directory.systemTemp.createTemp('cepheus-cepv-');
  try {
    await copyDirectory(
        Directory(p.join(repo.path, 'examples', 'presentation-patterns')),
        temporary);
    final host = ProjectHost(temporary), service = PresentationService(host);
    final before = host.status();
    File(p.join(temporary.path, 'map.cepv'))
        .writeAsStringSync('''ViewModel Places
  presentation: map
  places:
    type: Place
  latitude: lat
  longitude: lon
  note: precision
  sources: evidence
''');
    final mapDocument = PresentationDocument.load(temporary, 'map.cepv');
    final mapFields =
        mapDocument.viewModel.data['places']['query']['select'] as List;
    check(
        mapFields.contains('lat') &&
            mapFields.contains('lon') &&
            mapFields.contains('precision') &&
            mapFields.contains('evidence') &&
            service.scene('map.cepv')['views'].single['moduleUrl'] ==
                '/cepheus/views/map.js',
        'Map preset infers coordinates and evidence and resolves its bundled view');
    final refunds = PresentationService(
        ProjectHost(Directory(p.join(repo.path, 'examples', '退货退款'))));
    final dossiers = records(refunds.scene('环节档案.cepv')['datasets']['records']);
    check(dossiers.singleWhere((row) => row[r'$id'] == '质检')['角色'] == '质检系统',
        'Card bindings infer record properties without an explicit fields list');
    for (final entry in {'联调排期': 'gantt', '角色工作量分布': 'infographic'}.entries) {
      final scene = refunds.scene('${entry.key}.cepv');
      check(
          scene['views'].single['moduleUrl'] ==
                  '/cepheus/views/${entry.value}.js' &&
              records(scene['datasets']['items'])
                  .every((row) => row['角色'] is String),
          'Analytical views bind the same refund steps and roles');
    }
    final flow = service.scene('flow.cepv', requireFresh: true);
    final timeline = service.scene('timeline.cepv', requireFresh: true);
    check(
        flow['datasets']['nodes']['rows'].length == 5 &&
            timeline['datasets']['items']['rows'].length == 5,
        'Generic flow and timeline load .cepv without model declarations');
    final fields = PresentationDocument.load(temporary, 'flow.cepv')
        .viewModel
        .data['nodes']['query']['select'] as List;
    check(fields.toSet().containsAll([r'$id', 'label', 'summary', 'group']),
        'Projection includes mapped node fields');
    final edgeFields = PresentationDocument.load(temporary, 'flow.cepv')
        .viewModel
        .data['edges']['query']['select'] as List;
    check(
        edgeFields
                .toSet()
                .containsAll([r'$source', r'$target', 'label', 'summary']) &&
            records(flow['datasets']['edges']).any((edge) =>
                edge['label'] == 'Needs revision' && edge['summary'] is String),
        'Flow edge projections preserve relation labels and explanations');
    check(
        timeline['views'].single['options']['detailFields'].single['label'] ==
            'Output',
        'CEP mappings preserve custom detail labels');
    final self = PresentationService(ProjectHost(repo))
        .scene('knowledge/cepheus/工作原理.cepv', requireFresh: true);
    final modelStage = records(self['datasets']['nodes'])
        .singleWhere((row) => row[r'$id'] == '增量模型');
    check(
        (modelStage['相关'] as List).any((ref) => ref[r'$ref'] == 'ModelRuntime'),
        'Flow popup detail mappings infer query fields and retain typed references');
    check(
        host.status()['sourceCount'] == 1 && host.status()['recordCount'] == 10,
        '.cepv documents do not enter model discovery');

    final file = File(p.join(temporary.path, 'selected.cepv'));
    file.writeAsStringSync('''\ufeffViewModel Selected\r
  presentation: timeline\r
  items:\r
    ids:\r
      - @brief\r
      - review\r
    where:\r
      order:\r
        "\$gte": 2\r
    sort: order\r
    limit: 2\r
  label: label\r
  details: [output]\r
''');
    final selected = service.scene('selected.cepv');
    check(records(selected['datasets']['items']).single[r'$id'] == 'review',
        'BOM/CRLF, indented lists, @references, filters and bounded selectors compose');
    final originalRevision = selected['model']['revision'];
    file.writeAsStringSync(
        file.readAsStringSync().replaceFirst('label: label', 'label: summary'));
    final changed = service.scene('selected.cepv');
    check(
        changed['model']['revision'] == originalRevision &&
            changed['presentation']['revision'] !=
                selected['presentation']['revision'] &&
            changed['views'].single['options']['labelField'] == 'summary',
        'Only the ViewModel changes when its bindings are edited');
    check(changed['model']['revision'] == before['revision'],
        'ViewModels never republish model facts');

    file.writeAsStringSync('''ViewModel Explicit
  presentation: timeline
  items:
    query:
      from: objects
      type: Step
      sort:
        order: -1
  label: label
  summary: summary
''');
    check(
        records(service.scene('selected.cepv')['datasets']['items'])
                .first[r'$id'] ==
            'publish',
        'Full runtime queries retain their sort and infer omitted projections');
    file.writeAsStringSync('''ViewModel ExplicitProjection
  presentation: timeline
  items:
    query:
      from: objects
      select: ["\$id"]
  label: label
''');
    check(
        service.scene('selected.cepv')['datasets']['items']['columns'].length ==
            1,
        'An explicit projection remains authoritative');
    file.writeAsStringSync('''ViewModel Empty
  presentation: timeline
  items:
    ids: []
''');
    check(service.scene('selected.cepv')['datasets']['items']['rows'].isEmpty,
        'An empty ID selection does not expand to the whole model');
    file.writeAsStringSync('''ViewModel Table
  presentation: table
  rows:
    type: Step
    fields: [label, output]
    limit: 2
''');
    final table = service.scene('selected.cepv')['datasets']['rows'];
    check(
        table['rows'].length == 2 &&
            table['truncated'] == true &&
            table['columns'].length == 3,
        'Table fields and query coverage survive shorthand compilation');
    file.writeAsStringSync('''ViewModel Connections
  presentation: graph
  nodes:
    type: Step
  edges: {}
''');
    service.scene('selected.cepv');
    file.writeAsStringSync('''ViewModel Alias
  presentation: timeline
  data:
    steps:
      query:
        from: objects
        select: ["\$id", label]
  options:
    itemAliases: [steps]
''');
    check(
        service.scene('selected.cepv')['datasets']['steps']['rows'].length == 5,
        'Advanced data aliases share the existing JSON scene contract');

    for (final body in [
      'Thing Wrong\n  presentation: timeline\n',
      'ViewModel One\n  presentation: timeline\nViewModel Two\n',
      'ViewModel Wrong\n  presentation: unknown\n  items: {}\n',
      'ViewModel Wrong\n  presentation: timeline\n  extra: true\n',
      'ViewModel Wrong\n  presentation: timeline\n  items:\n    ids: [12]\n',
      'ViewModel Wrong\n  presentation: timeline\n  items:\n    sort: 12\n',
      'ViewModel Wrong\n  presentation: timeline\n  items:\n    fields: [12]\n',
      'ViewModel Wrong\n  presentation: timeline\n  items:\n    limit: 201\n',
      'ViewModel Wrong\n  presentation: timeline\n  items:\n    typo: true\n',
      'ViewModel Wrong\n  presentation: timeline\n  items: {}\n  details: wrong\n',
      'ViewModel Wrong\n  presentation: timeline\n  items: {}\n  details:\n    output: 12\n',
      'ViewModel Wrong\n  presentation: timeline\n  items: {}\n  compact: wrong\n',
      'ViewModel Wrong\n  presentation: timeline\n  items: {}\n  label: label\n  options:\n    labelField: summary\n',
      'ViewModel Wrong\n  presentation: timeline\n  items:\n    ids: [brief]\n    query:\n      from: objects\n',
    ]) {
      file.writeAsStringSync(body);
      expectError('INVALID_PRESENTATION', () => service.scene('selected.cepv'));
    }
    file.writeAsStringSync('ViewModel Broken\n   presentation: timeline\n');
    try {
      service.scene('selected.cepv');
      throw StateError('Expected a CEP syntax diagnostic');
    } on ModelError catch (error) {
      check(
          error.details['source']['path'] == 'selected.cepv' &&
              error.details['source']['line'] == 2,
          'CEP syntax diagnostics retain source locations');
    }
    check(host.status()['stale'] == false && host.status()['sourceCount'] == 1,
        'Even invalid .cepv syntax cannot stale the factual model');
    File(p.join(temporary.path, 'mapping.cep'))
        .writeAsStringSync('''Thing Config
  settings:
    mode: active
''');
    file.writeAsStringSync('''ViewModel TypedMap
  presentation: table
  rows:
    query:
      from: objects
      type: Thing
      where:
        settings:
          "\$eq":
            "\$map":
              mode: active
''');
    check(
        service.scene('selected.cepv')['datasets']['rows']['rows'].length == 1,
        'Full queries preserve literal typed-map values when unwrapping CEP syntax');
    expectError('ASSET_SCOPE',
        () => PresentationDocument.load(temporary, '../outside.cepv'));

    final novel = ProjectHost(Directory(p.join(repo.path, 'examples', '三国演义')));
    final novelService = PresentationService(novel);
    final chibi = novelService.scene('赤壁之战.cepv', requireFresh: true);
    final legacy =
        novelService.scene('赤壁之战.viewmodel.json', requireFresh: true);
    final actual = records(chibi['datasets']['items']),
        expected = records(legacy['datasets']['items']);
    check(
        actual.length == 9 && chibi['datasets']['items']['truncated'] == false,
        'Chibi binds nine complete events');
    for (var i = 0; i < actual.length; i++) {
      for (final field in [
        r'$id',
        '名称',
        '经过',
        '起因',
        '结果',
        '影响',
        '回目',
        '参考链接'
      ]) {
        check(jsonEncode(actual[i][field]) == jsonEncode(expected[i][field]),
            'CEPV preserves event order, facts and source links');
      }
    }
    check(
        novel.status()['sourceCount'] == 137 &&
            novel.status()['recordCount'] == 12970,
        'Novel ViewModels leave full corpus counts unchanged');

    final executable =
        args.isEmpty ? Platform.resolvedExecutable : p.absolute(args.single);
    final prefix = args.isEmpty
        ? ['run', p.join(repo.path, 'bin', 'cepheus.dart')]
        : <String>[];
    final cli = await Process.run(
        executable,
        [
          ...prefix,
          'scene',
          '--root',
          temporary.path,
          '--viewmodel',
          'flow.cepv',
          '--require-fresh',
          '--json'
        ],
        workingDirectory: Directory.systemTemp.path,
        stdoutEncoding: utf8,
        stderrEncoding: utf8);
    check(
        cli.exitCode == 0 &&
            jsonDecode(cli.stdout as String)['datasets']['nodes']['rows']
                    .length ==
                5,
        'CLI accepts .cepv outside the checkout working directory');

    final server = PresentationServer(host, port: 0, presentation: 'flow.cepv'),
        client = HttpClient();
    File(p.join(temporary.path, 'defaults.cepv'))
        .writeAsStringSync('InfoCard Step\n  label: label\n');
    File(p.join(temporary.path, 'broken.cepv'))
        .writeAsStringSync('ViewModel Broken\n   presentation: timeline\n');
    try {
      await server.start();
      final request = await client.getUrl(Uri.parse(server.url));
      request.followRedirects = false;
      final response = await request.close();
      final location = Uri.parse(response.headers.value('location')!);
      check(
          location.path == '/present.html' &&
              location.queryParameters['viewmodel'] == 'flow.cepv',
          '.cepv opens the shared runtime presentation shell');
      await response.drain<void>();
      final catalogRequest =
          await client.getUrl(Uri.parse('${server.url}api/presentations'));
      final catalog = jsonDecode(
              await utf8.decoder.bind(await catalogRequest.close()).join())
          as Map<String, dynamic>;
      final paths = [
        for (final item in catalog['presentations'] as List) item['path']
      ];
      check(
          catalog['ok'] == true &&
              paths.contains('flow.cepv') &&
              paths.contains('selected.cepv') &&
              !paths.contains('defaults.cepv'),
          'The home catalog lists ViewModels and skips InfoCard registrations');
      final flowEntry = (catalog['presentations'] as List)
          .firstWhere((item) => item['path'] == 'flow.cepv');
      check(
          flowEntry['presentation'] == 'flow' &&
              flowEntry['valid'] == true &&
              flowEntry['title'] is String,
          'Catalog metadata comes from the ViewModel declaration');
      final broken = (catalog['presentations'] as List)
          .firstWhere((item) => item['path'] == 'broken.cepv');
      check(broken['valid'] == false && broken['error']['code'] is String,
          'A broken ViewModel stays listed with its reason');
      final home = PresentationServer(host, port: 0);
      try {
        await home.start();
        final page = await (await client.getUrl(Uri.parse(home.url))).close();
        final pageText = await utf8.decoder.bind(page).join();
        check(
            page.statusCode == 200 &&
                pageText.contains('model-browser') &&
                pageText.contains('/cepheus/browser.js'),
            'Home serves the model browser');
        final map = await (await client
                .getUrl(Uri.parse(home.url).resolve('/graph.html')))
            .close();
        final mapText = await utf8.decoder.bind(map).join();
        check(map.statusCode == 200 && mapText.contains('/cepheus/graph.js'),
            'The relationship map stays available beside the home');
      } finally {
        await home.close();
      }
      final asset = await (await client.getUrl(
              Uri.parse(server.url).resolve(projectAssetUrl('.', 'flow.cepv'))))
          .close();
      check(
          asset.statusCode == 200 &&
              asset.headers.contentType?.mimeType == 'text/plain' &&
              (await utf8.decoder.bind(asset).join()).startsWith('ViewModel '),
          'Scoped .cepv source assets have UTF-8 text MIME type');
    } finally {
      client.close(force: true);
      await server.close();
    }
    stdout.writeln(
        'CEPV verification: OK (CEP parsing, inferred queries, bounds, updates, diagnostics, model isolation, novel parity, CLI and HTTP)');
  } finally {
    check(
        p.isWithin(Directory.systemTemp.absolute.path, temporary.absolute.path),
        'Scoped cleanup');
    await temporary.delete(recursive: true);
  }
}
