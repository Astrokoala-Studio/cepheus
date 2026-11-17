import 'dart:convert';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:cepheus/src/model_browser.dart';
import 'package:path/path.dart' as p;

import 'verify.dart' show check;

Future<void> main() async {
  final root = await Directory.systemTemp.createTemp('cepheus-relevance-');
  try {
    File(p.join(root.path, 'facts.cep')).writeAsStringSync('''阵营 孙吴
  名称: 孙吴
  别名: [东吴, 江东政权]
  priority: 10
人物 孙权
  阵营: @孙吴
  priority: 20
  关系
    @孙吴
      说明: 隶属
事物 Mirror
  name: 孙吴
  priority: 99
事物 孙吴后继
  priority: 1
书籍 论孙吴史
  priority: 2
事物 Opaque
  归属: 孙吴
事物 UnicodeEntity
  name: Café
关系 同盟
  [@孙吴, @孙权]
''');
    File(p.join(root.path, 'mentions.cep')).writeAsStringSync([
      for (var n = 0; n < 105; n++)
        '回目 Chapter${n.toString().padLeft(3, '0')}\n  正文: 这里提到孙吴与东吴。\n'
    ].join('\n'));
    final host = ProjectHost(root), browser = ModelBrowser(host);
    final status = host.status();
    check(status['indexState'] == 'ready', 'Search fixture compiles');
    final first = browser.read({'q': '孙吴', 'scroll': '1'});
    final items = (first['items'] as List).cast<Json>();
    check(
        items.first['id'] == '孙吴' &&
            items.first['type'] == '阵营' &&
            first['record']['id'] == '孙吴',
        'An exact entity ID wins across all types and becomes the default inspector item');
    check(
        items[1]['id'] == 'Mirror' &&
            items[2]['id'] == '孙吴后继' &&
            items[3]['id'] == '论孙吴史',
        'Exact display names precede prefix and substring matches');
    final reference = items
        .indexWhere((item) => item['id'] == '孙权' && item['kind'] == 'object');
    final scalar = items.indexWhere((item) => item['id'] == 'Opaque');
    final mention = items.indexWhere((item) => item['type'] == '回目');
    check(reference > 3 && reference < scalar && scalar < mention,
        'Direct references and exact property values precede body mentions');
    check(browser.read({'q': '东吴'})['items'][0]['id'] == '孙吴',
        'Exact list aliases precede prose mentions');
    check(browser.read({'q': '@孙吴'})['items'][0]['id'] == '孙吴',
        'Reference notation finds its named entity');
    check(browser.read({'q': '孙权'})['items'][0]['kind'] == 'object',
        'Edges do not impersonate the identity of their source object');
    check(
        browser.read({'q': 'CAFÉ'})['items'][0]['id'] == 'UnicodeEntity' &&
            browser.read({'q': 'cafe\u0301'})['items'][0]['id'] ==
                'UnicodeEntity',
        'Name matching is case-insensitive and canonically normalized');
    check(
        browser.read({'q': '孙吴', 'kind': 'object', 'type': '人物'})['items'][0]
                ['id'] ==
            '孙权',
        'Relevance respects type filters');
    final manual = browser.read({
      'q': '孙吴',
      'sort': jsonEncode({
        'field': {
          'property': ['priority']
        },
        'direction': -1
      })
    });
    check(manual['items'][0]['id'] == 'Mirror',
        'An explicit table sort remains authoritative');
    final keys = <String>{};
    var response = first;
    while (true) {
      for (final item in response['items'] as List)
        check(keys.add(item['key'] as String),
            'Ranked pages do not duplicate records');
      if ((response['page'] + 1) * response['pageSize'] >= response['total'])
        break;
      response = browser.read({
        'q': '孙吴',
        'scroll': '1',
        'page': '${response['page'] + 1}',
        'session': first['session'],
        'revision': '${first['revision']}'
      });
    }
    check(keys.length == first['total'],
        'Relevance is applied to the full population before paging');
    final repo = File.fromUri(Platform.script).parent.parent;
    final novel = ModelBrowser(
        ProjectHost(Directory(p.join(repo.path, 'examples', '三国演义'))));
    final actual = novel.read({'q': '孙吴', 'scroll': '1'});
    check(
        actual['items'][0]['id'] == '孙吴' && actual['items'][0]['type'] == '阵营',
        'The real novel ranks the Sun Wu faction first');
    check(actual['total'] > actual['pageSize'],
        'The real regression spans multiple result pages');
    stdout.writeln(
        'Search relevance: OK (identity, labels, aliases, prefixes, references, body text, Unicode, scopes, explicit sorting, full pagination and real novel)');
  } finally {
    check(p.isWithin(Directory.systemTemp.absolute.path, root.absolute.path),
        'Temporary cleanup scope');
    await root.delete(recursive: true);
  }
}
