import 'dart:convert';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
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
  final example = Directory(p.join(repo.path, 'examples', 'kanban'));
  final temp = await Directory.systemTemp.createTemp('cepheus-kanban-');
  try {
    await copyDirectory(example, temp);
    final viewmodel = '任务看板.cepv';

    final document = PresentationDocument.load(temp, viewmodel);
    final itemSelect =
        (document.viewModel.data['items']['query']['select'] as List)
            .whereType<String>()
            .toSet();
    check(
        itemSelect.containsAll([
          'status',
          'progress',
          'due',
          'order',
          'label',
          'summary',
          '链接',
          '验收标准'
        ]),
        'Kanban infers item fields from the view: $itemSelect');
    check(
        itemSelect.containsAll(['status', 'progress', 'assignee', 'priority', 'tags']),
        'Kanban infers card metadata and state fields: $itemSelect');
    final statusSelect =
        (document.viewModel.data['statuses']['query']['select'] as List)
            .whereType<String>()
            .toSet();
    check(
        statusSelect.containsAll(
            ['label', 'order', 'wipLimit', 'color', 'description']),
        'Status catalog inference: $statusSelect');

    final service = PresentationService(ProjectHost(temp));
    final scene = service.scene(viewmodel, requireFresh: true);
    final items = records(scene['datasets']['items']);
    final statuses = records(scene['datasets']['statuses']);
    check(items.length == 7, 'Kanban binds all seven tasks');
    check(statuses.length == 3, 'Kanban binds the status catalog');
    check(
        (scene['views'] as List).single['moduleUrl'] ==
            '/cepheus/views/kanban.js',
        'Kanban resolves to the built-in module');
    final options = scene['views'].single['options'] as Map;
    check(
        jsonEncode(options['columns']['todo']['values']) ==
            jsonEncode([0, '待办']),
        'Mixed scalar values survive compilation');
    check(options['statusMap']['待办'] == 'todo' && options['locale'] == 'zh',
        'Status map and locale reach the view');
    check(
        options['assigneeField'] == 'assignee' &&
            options['priorityField'] == 'priority' &&
            options['tagField'] == 'tags',
        'Card metadata bindings reach the view');

    check(items.every((item) => item['label'] != null),
        'Kanban items expose labels');

    // Load-time validation: shape and expression syntax.
    Future<void> loadBad(String name, String content) async {
      File(p.join(temp.path, name)).writeAsStringSync(content);
      expectError(
          'INVALID_PRESENTATION', () => PresentationDocument.load(temp, name));
    }

    final original = File(p.join(temp.path, viewmodel)).readAsStringSync();
    await loadBad(
        'bad-expression.cepv',
        original.replaceFirst('when: "progress > 0 && progress < 100"',
            'when: "progress > 0 &&"'));
    await loadBad(
        'bad-function.cepv',
        original.replaceFirst(
            'when: "progress >= 100"', 'when: "bogus(progress) >= 100"'));
    await loadBad(
        'bad-wip.cepv', original.replaceFirst('wipLimit: 2', 'wipLimit: "2"'));

    File(p.join(temp.path, 'bad-json.json')).writeAsStringSync(jsonEncode({
      'format': 'cepheus.viewmodel',
      'version': 1,
      'presentation': 'kanban',
      'data': {
        'items': {
          'query': {
            'from': 'objects',
            'type': 'Task',
            'select': [r'$id', 'label', 'progress', 'status']
          }
        }
      },
      'options': {
        'columns': ['todo']
      }
    }));
    expectError('INVALID_PRESENTATION',
        () => PresentationDocument.load(temp, 'bad-json.json'));

    // Scene-time validation: references and fields against the bound types.
    Future<void> sceneBad(String name, String content) async {
      File(p.join(temp.path, name)).writeAsStringSync(content);
      expectError('INVALID_PRESENTATION',
          () => service.scene(name, requireFresh: true));
    }

    await sceneBad(
        'bad-map-target.cepv', original.replaceFirst('待办: todo', '待办: ghost'));
    await sceneBad(
        'bad-default.cepv',
        original.replaceFirst(
            '    statusMap:', '    defaultColumn: ghost\n    statusMap:'));
    await sceneBad('bad-field.cepv',
        original.replaceFirst('  status: status', '  status: missing'));
    await sceneBad(
        'bad-rule-field.cepv',
        original.replaceFirst(
            'when: "progress >= 100"', 'when: "progres >= 100"'));
    await sceneBad(
        'bad-alias.cepv',
        original.replaceFirst(
            '    statusMap:', '    statusAliases: [nope]\n    statusMap:'));

    File(p.join(temp.path, 'empty.cepv')).writeAsStringSync('''
ViewModel 空看板
  presentation: kanban
  title: 空看板
  items:
    ids: []
  statuses:
    type: 状态
''');
    final empty = service.scene('empty.cepv', requireFresh: true);
    check((empty['datasets']['items'] as Map)['rows'].isEmpty,
        'An empty board binds an empty dataset');
    check(
        (empty['views'] as List).single['moduleUrl'] ==
            '/cepheus/views/kanban.js',
        'Empty board keeps the kanban module');

    File(p.join(temp.path, 'bound.json')).writeAsStringSync(jsonEncode({
      'format': 'cepheus.viewmodel',
      'version': 1,
      'presentation': 'kanban',
      'title': 'JSON 看板',
      'data': {
        'items': {
          'query': {
            'from': 'objects',
            'type': 'Task',
            'select': [r'$id', 'label', 'progress', 'status']
          }
        }
      },
      'options': {
        'columns': {
          'todo': {
            'label': '待办',
            'values': [0, '待办']
          },
          'doing': {'when': 'progress > 0 && progress < 100'}
        },
        'statusMap': {'待办': 'todo'},
        'locale': 'zh'
      }
    }));
    final bound = service.scene('bound.json', requireFresh: true);
    final boundView = (bound['views'] as List).single;
    check(boundView['moduleUrl'] == '/cepheus/views/kanban.js',
        'JSON ViewModel binds the kanban module');
    check(
        jsonEncode(boundView['options']['columns']['todo']['values']) ==
            jsonEncode([0, '待办']),
        'JSON options preserve mixed values');

    stdout.writeln('Kanban verification passed: '
        '${items.length} items, ${statuses.length} statuses, '
        '${(scene['views'] as List).length} view');
  } finally {
    await temp.delete(recursive: true);
  }
}
