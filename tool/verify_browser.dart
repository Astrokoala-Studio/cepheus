import 'dart:convert';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:cepheus/src/model_browser.dart';
import 'package:path/path.dart' as p;

import 'verify.dart' show check, expectError;

Future<void> main() async {
  final root = await Directory.systemTemp.createTemp('cepheus-browser-');
  final host = ProjectHost(root);
  final server = PresentationServer(host, port: 0);
  final client = HttpClient();
  try {
    final source = File(p.join(root.path, 'records.cep'));
    source.writeAsStringSync('''Item Alpha
  amount: 0
  category: A
  enabled: false
  tags: [red, red, blue]
  owner: @Beta
  detail:
    score: 2
  "external.url": first
  关系
    @Beta
      label: leads to
Item Beta
  amount: 10
  category: A
  enabled: true
  tags: [red]
  detail:
    score: 4
Item Gamma
  amount: 20
  category: B
  enabled: false
  tags: []
Item NullValue
  amount: null
  category: ""
Item Missing
  amountText: "12"
关系 Team
  [@Alpha, @Beta]
  name: Team
''');
    final browser = ModelBrowser(host);
    Json profile(String name, [Json? where]) {
      final response = host.describe('schema', type: 'Item', where: where);
      return (response['items'] as List).cast<Json>().singleWhere((field) =>
          canonical(field['property']) == canonical(name.split('.')));
    }

    final amount = profile('amount');
    check(
        amount['numeric']['count'] == 3 &&
            amount['numeric']['mean'] == 10 &&
            amount['numeric']['median'] == 10,
        'Numeric count/mean/median exclude null and missing, include zero');
    check(amount['numeric']['min'] == 0 && amount['numeric']['max'] == 20,
        'Numeric range');
    check(amount['nullCount'] == 1 && amount['missingCount'] == 1,
        'Null and missing are separate');
    check(profile('amount', {'category': 'A'})['numeric']['mean'] == 5,
        'Statistics use the complete filtered population');
    check(profile('amountText')['numeric'] == null,
        'Numeric-looking text is not coerced');
    final category = profile('category')['typicalValues'];
    check(
        category['mode'] == 'frequent' &&
            category['values'][0]['value'] == 'A' &&
            category['values'][0]['count'] == 2,
        'Exact common text values and counts');
    check(profile('enabled')['typicalValues']['values'][0]['value'] == false,
        'False remains a typed typical value');
    final tags = profile('tags');
    check(
        tags['typicalValues']['basis'] == 'listItems' &&
            tags['typicalValues']['values'][0]['count'] == 2,
        'Duplicate list elements count once per record');
    check(tags['list']['length']['mean'] == 4 / 3,
        'List lengths include empty lists');
    check(profile('detail.score')['numeric']['mean'] == 3,
        'Nested numeric profile');
    final first = browser.read({'type': 'Item', 'kind': 'object'});
    check(first['total'] == 5 && first['overview']['total'] == 7,
        'Objects, groups and directed relations are discoverable');
    check(first['record']['sources'][0]['text'].contains('amount: 0'),
        'Authored source excerpt');
    final columns = (first['columns'] as List).cast<Json>();
    check(
        columns.length == 4 &&
            columns.first['coverageRate'] == 3 / 5 &&
            columns.last['coverageRate'] == 2 / 5,
        'Table columns rank nonempty coverage across the full type');
    check(
        columns.every(
            (column) => canonical(column['property']) != canonical(['detail'])),
        'Mapping containers give way to useful leaf columns');
    final alphaRow =
        (first['items'] as List).singleWhere((item) => item['id'] == 'Alpha');
    final amountIndex = columns.indexWhere(
        (column) => canonical(column['property']) == canonical(['amount']));
    final enabledIndex = columns.indexWhere(
        (column) => canonical(column['property']) == canonical(['enabled']));
    check(
        alphaRow['values'][amountIndex]['value'] == 0 &&
            alphaRow['values'][enabledIndex]['value'] == false,
        'Table projection preserves zero and false');
    final nullRow = (first['items'] as List)
        .singleWhere((item) => item['id'] == 'NullValue');
    final missingRow =
        (first['items'] as List).singleWhere((item) => item['id'] == 'Missing');
    check(
        nullRow['values'][amountIndex]['value'] == null &&
            missingRow['values'][amountIndex]['value'][r'$missing'] == true,
        'Projected cells distinguish null and missing');
    final chosen = [
      ['category'],
      ['amount'],
      ['detail', 'score'],
      ['external.url']
    ];
    final custom =
        browser.read({'type': 'Item', 'columns': jsonEncode(chosen)});
    check(
        custom['columnMode'] == 'custom' &&
            canonical((custom['columns'] as List)
                    .map((column) => column['property'])
                    .toList()) ==
                canonical(chosen),
        'Explicit column choices preserve user order and literal dotted paths');
    final customAlpha =
        (custom['items'] as List).singleWhere((item) => item['id'] == 'Alpha');
    check(
        customAlpha['values'][3]['value'] == 'first' &&
            customAlpha['values'][2]['value'] == 2,
        'Custom columns project nested and literal dotted values correctly');
    final identityOnly = browser.read({'type': 'Item', 'columns': '[]'});
    check(
        identityOnly['columnMode'] == 'custom' &&
            identityOnly['columns'].isEmpty &&
            identityOnly['items'][0]['values'].isEmpty,
        'Explicit empty columns stay empty rather than restoring defaults');
    final customSchema = browser.read({
      'type': 'Item',
      'mode': 'schema',
      'columns': jsonEncode(chosen),
      'q': 'amount'
    });
    check(
        (customSchema['fields'] as List).any((field) =>
                canonical(field['property']) == canonical(['amount'])) &&
            customSchema['tableColumns'].length == 4,
        'Field search preserves selected columns outside the search results');
    final removedColumn = browser
        .read({'type': 'Item', 'mode': 'schema', 'columns': '[["removed"]]'});
    check(
        removedColumn['fields'][0]['property'][0] == 'removed' &&
            removedColumn['fields'][0]['coverageRate'] == 0,
        'Absent selected fields remain visible and removable in schema');
    final ascending = browser.read({
      'type': 'Item',
      'sort': jsonEncode({
        'field': {
          'property': ['amount']
        },
        'direction': 1
      })
    });
    final descending = browser.read({
      'type': 'Item',
      'sort': jsonEncode({
        'field': {
          'property': ['amount']
        },
        'direction': -1
      })
    });
    check(
        canonical((ascending['items'] as List)
                .map((item) => item['id'])
                .toList()) ==
            canonical(['Alpha', 'Beta', 'Gamma', 'NullValue', 'Missing']),
        'Numeric ascending sort preserves zero and puts null/missing last');
    check(
        canonical((descending['items'] as List)
                .map((item) => item['id'])
                .toList()) ==
            canonical(['Gamma', 'Beta', 'Alpha', 'NullValue', 'Missing']),
        'Numeric descending sort also puts null/missing last');
    expectError('INVALID_QUERY',
        () => browser.read({'columns': '[["amount"],["amount"]]'}));
    expectError('INVALID_QUERY', () => browser.read({'columns': '[[]]'}));
    expectError(
        'INVALID_QUERY',
        () => browser.read(
            {'sort': '{"field":{"property":["amount"]},"direction":1.0}'}));
    final searched = browser.read({'q': 'leads to'});
    check(searched['total'] == 1 && searched['items'][0]['kind'] == 'edge',
        'Search includes relation properties');
    final schema = browser
        .read({'mode': 'schema', 'type': 'Item', 'source': 'records.cep'});
    check(
        schema['totalRecords'] == 5 &&
            schema['fields'].any(
                (f) => canonical(f['property']) == canonical(['external.url'])),
        'Schema retains literal dotted property names');
    final exists = browser.read({
      'kind': 'object',
      'type': 'Item',
      'hasField': jsonEncode(['amount'])
    });
    check(exists['total'] == 4,
        'Browse field instances includes null but excludes missing');
    final beta = browser.read({'mode': 'record', 'id': 'Beta'})['record'];
    check(beta['incomingCount'] >= 2,
        'Incoming references from objects, groups and relations');
    expectError('RECORD_NOT_FOUND',
        () => browser.read({'mode': 'record', 'id': 'absent'}));
    final history = source.readAsStringSync();
    source.writeAsStringSync('$history\ninvalid content here\n');
    final stale = browser.read({'mode': 'record', 'id': 'Alpha'});
    check(
        stale['stale'] == true &&
            stale['record']['sources'][0]['unavailable'] == true,
        'Last-good facts never receive newer invalid source text');
    source.writeAsStringSync(history);
    final many = File(p.join(root.path, 'many.cep'));
    many.writeAsStringSync([
      for (var i = 0; i < 280; i++)
        'Many Value$i\n  label: Label$i\n  count: $i\n'
    ].join('\n'));
    final manyProfile = host.describe('schema', type: 'Many');
    final label = (manyProfile['items'] as List)
        .singleWhere((f) => f['property'][0] == 'label');
    check(
        label['typicalValues']['complete'] == false &&
            label['typicalValues']['mode'] == 'examples' &&
            !label['typicalValues'].containsKey('distinctCount'),
        'Bounded high-cardinality examples do not claim global frequencies');
    final count = (manyProfile['items'] as List)
        .singleWhere((f) => f['property'][0] == 'count');
    check(
        (count['numeric']['mean'] - 139.5).abs() < 1e-9 &&
            count['numeric']['median'] == 139.5,
        'Numeric statistics span more than one page');
    final page = browser.read({
      'type': 'Many',
      'page': '1',
      'session': host.runtime().store.session,
      'revision': '${host.runtime().store.revision}'
    });
    check(
        page['page'] == 1 && page['items'].length == 8 && page['total'] == 280,
        'Item pagination');
    check(
        browser.read({
              'type': 'Many',
              'page': '1',
              'session': 'expired',
              'revision': '0'
            })['page'] ==
            0,
        'Changed publications reset pagination');
    final located = browser.read({
      'kind': 'object',
      'type': 'Many',
      'key': 'entity:Value99',
      'locateRecord': '1'
    });
    check(
        (located['items'] as List)
            .any((item) => item['key'] == 'entity:Value99'),
        'Reference navigation locates the selected item page');
    final scroll = browser.read({'type': 'Many', 'scroll': '1'});
    final nextScroll = browser.read({
      'type': 'Many',
      'scroll': '1',
      'page': '1',
      'details': '0',
      'session': scroll['session'],
      'revision': '${scroll['revision']}'
    });
    check(
        scroll['items'].length == 40 &&
            nextScroll['items'].length == 40 &&
            nextScroll['record'] == null,
        'Infinite-scroll chunks are bounded and skip redundant inspector reads');
    final numericSort = jsonEncode({
      'field': {
        'property': ['count']
      },
      'direction': -1
    });
    final sortedFirst =
        browser.read({'type': 'Many', 'scroll': '1', 'sort': numericSort});
    final sortedNext = browser.read({
      'type': 'Many',
      'scroll': '1',
      'sort': numericSort,
      'page': '1',
      'session': sortedFirst['session'],
      'revision': '${sortedFirst['revision']}'
    });
    check(
        sortedFirst['items'][0]['id'] == 'Value279' &&
            sortedNext['items'][0]['id'] == 'Value239',
        'Data sorting covers the entire population across infinite-scroll pages');
    check(
        canonical(scroll['columns']) == canonical(nextScroll['columns']) &&
            (scroll['items'] as List).every((item) =>
                !(nextScroll['items'] as List)
                    .any((other) => other['key'] == item['key'])),
        'Chunks have stable whole-population columns and disjoint identities');
    File(p.join(root.path, 'coverage.cep')).writeAsStringSync([
      for (var i = 0; i < 90; i++)
        'Coverage Row${i.toString().padLeft(3, '0')}\n  always: yes\n${i < 40 ? '  early: yes\n' : '  late: yes\n'}'
    ].join('\n'));
    final coveragePage = browser.read({'type': 'Coverage', 'scroll': '1'});
    final coverageColumns = coveragePage['columns'] as List;
    check(
        coverageColumns[1]['property'][0] == 'late' &&
            coverageColumns[1]['valueCount'] == 50 &&
            coveragePage['items'][0]['values'][1]['value'][r'$missing'] == true,
        'Column ranking uses later chunks even when the first chunk has no values');
    final previewSource = File(p.join(root.path, 'preview.cep'));
    previewSource.writeAsStringSync(
        'Preview Unicode\n  text: "${List.filled(200, '🐉').join()}"\n  list: [1, 2, 3, 4, 5]\n');
    final previews = browser.read({'type': 'Preview', 'scroll': '1'});
    final previewColumns = previews['columns'] as List,
        previewRow = previews['items'][0];
    final textIndex =
        previewColumns.indexWhere((column) => column['property'][0] == 'text');
    final listIndex =
        previewColumns.indexWhere((column) => column['property'][0] == 'list');
    check(
        (previewRow['values'][textIndex]['value'] as String).runes.length ==
                180 &&
            previewRow['values'][textIndex]['truncated'] == true,
        'Long table previews preserve Unicode boundaries and report truncation');
    check(
        previewRow['values'][listIndex]['value'].length == 3 &&
            previewRow['values'][listIndex]['truncated'] == true,
        'List cell previews remain bounded');
    final extreme = ModelStore();
    extreme.apply({
      'extreme.cep':
          'Value A\n  n: 1.7976931348623157e308\nValue B\n  n: 1.7976931348623157e308\nValue C\n  n: 1.7976931348623157e308\n'
    });
    final extremeField = (ModelQuery(extreme)
            .run('model_describe', {'section': 'schema'})['items'] as List)
        .single;
    check((extremeField['numeric']['mean'] as num).isFinite,
        'Finite numbers retain a finite mean at the numeric boundary');
    await server.start();
    Future<(int, String)> get(String path) async {
      final response =
          await (await client.getUrl(Uri.parse(server.url).resolve(path)))
              .close();
      return (response.statusCode, await utf8.decoder.bind(response).join());
    }

    final response = await get('/api/browser?mode=schema&type=Item');
    check(
        response.$1 == 200 &&
            jsonDecode(response.$2)['result']['totalRecords'] == 5,
        'HTTP browser serves runtime schema');
    check((await get('/browser.html')).$2.contains('/cepheus/browser.js'),
        'Bundled browser entry');
    check(
        (await get('/')).$2.contains('/cepheus/browser.js') &&
            (await get('/graph.html')).$2.contains('/cepheus/graph.js'),
        'Home is the model browser and the star map is secondary');
    check(
        (await get('/cepheus/browser.js')).$1 == 200 &&
            (await get('/cepheus/browser.css')).$1 == 200,
        'Bundled browser assets');
    final browserScript = (await get('/cepheus/browser.js')).$2;
    check(
        browserScript.contains('/api/presentations') &&
            browserScript.contains('/present.html'),
        'Browser home lists project ViewModels');
    check((await get('/api/browser?mode=record&id=absent')).$1 == 404,
        'Missing item HTTP status');
    check((await get('/api/browser?project=..')).$1 == 400,
        'Project scope is preserved');
    stdout.writeln(
        'Cepheus browser: OK (numeric, typical values, collections, filters, pagination, sources, HTTP)');
  } finally {
    client.close(force: true);
    await server.close();
    await host.close();
    await root.delete(recursive: true);
  }
}
