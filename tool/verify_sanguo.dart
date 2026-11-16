import 'dart:convert';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import 'verify.dart' show Rpc;

void check(bool condition, String message) {
  if (!condition) throw StateError(message);
}

Iterable<String> refs(dynamic values) sync* {
  if (values is Map && values[r'$ref'] is String) {
    yield values[r'$ref'] as String;
  } else if (values is List) {
    for (final value in values) {
      yield* refs(value);
    }
  }
}

Future<void> main(List<String> args) async {
  final repo = File.fromUri(Platform.script).parent.parent;
  final directory = Directory(p.join(repo.path, 'examples', '三国演义'));
  final host = ProjectHost(directory);
  final status = host.status();
  check(status['indexState'] == 'ready' && status['diagnosticCount'] == 0,
      'Full novel must compile without conflicts or unresolved references');
  final store = host.runtime().store;
  Json record(String id) {
    final value = store.record('entity:$id');
    check(value != null, 'Missing entity $id');
    return value!;
  }

  final manifest = jsonDecode(
      File(p.join(directory.path, 'source-manifest.json'))
          .readAsStringSync()) as Map;
  final coverage = jsonDecode(
      File(p.join(directory.path, 'coverage.json')).readAsStringSync()) as Map;
  check((manifest['chapters'] as List).length == 120,
      'Source manifest has all 120 chapters');
  final text = <String, String>{};
  var characterCount = 0;
  for (var number = 1; number <= 120; number++) {
    final id = '回目${number.toString().padLeft(3, '0')}';
    final chapter = record(id);
    final props = chapter['props'] as Map;
    check(chapter['type'] == '回目' && props['序号'] == number,
        'Chapter identity/order $number');
    final body = props['正文'] as String;
    check(body.endsWith('\n'), 'Multiline chapter preserves its final newline');
    final normalized = body.substring(0, body.length - 1);
    final source = manifest['chapters'][number - 1] as Map;
    check(
        sha256.convert(utf8.encode(normalized)).toString() == source['sha256'],
        'Chapter $number source-text checksum');
    check(normalized.length >= 2000,
        'Chapter $number has substantive original text');
    check(props['名称'] == source['title'],
        'Chapter title agrees with source index');
    text[id] = normalized;
    characterCount += normalized.runes.length;
  }
  check(characterCount == manifest['totalCharacters'],
      'Full-text character count');
  check(text['回目001']!.contains('话说天下大势'), 'Novel opening retained');
  check(text['回目120']!.contains('后人凭吊空牢骚'), 'Novel ending retained');

  final actualCounts = <String, int>{};
  final narrativeCoverage = <String>{};
  var enriched = 0, indexed = 0, edges = 0;
  for (final value in store.records) {
    if (value['kind'] == 'edge') {
      edges++;
      continue;
    }
    final type = value['type'] as String;
    actualCounts[type] = (actualCounts[type] ?? 0) + 1;
    final props = value['props'] as Map;
    if (type == '人物') {
      if (props['简介'] is String) enriched++;
      final mentions = refs(props['全文姓名命中回目']).toList();
      if (mentions.isNotEmpty) {
        indexed++;
        final names = (props['索引匹配称呼'] as List).cast<String>();
        for (final chapter in mentions) {
          check(names.any(text[chapter]!.contains),
              'Every name-index hit has primary-text evidence: ${value['id']} / $chapter');
        }
      }
    }
    if (type == '战役' || type == '事件') {
      final chapters = refs(props['回目']).toList();
      check(chapters.isNotEmpty, '${value['id']} has chapter provenance');
      narrativeCoverage.addAll(chapters);
      for (final field in ['起因', '经过', '结果', '影响']) {
        check(props[field] is String && (props[field] as String).isNotEmpty,
            '${value['id']} has $field');
      }
      for (final person in refs(props['参与人物'])) {
        check(record(person)['type'] == '人物', 'Participants refer to people');
      }
      for (final faction in refs(props['参与阵营'])) {
        check(
            record(faction)['type'] == '阵营', 'Participants refer to factions');
      }
      for (final place in refs(props['地点'])) {
        check(record(place)['type'] == '地点', 'Locations refer to places');
      }
    }
  }
  check(narrativeCoverage.length == 120,
      'Battles/events cover every chapter of the narrative');
  check(
      indexed == coverage['indexedPeople'] &&
          enriched == coverage['enrichedPeople'],
      'People coverage report agrees with the published model');
  check(indexed >= 1000 && enriched >= 300, 'Substantive character coverage');
  check(edges == coverage['directedRelations'],
      'Derived semantic relation count');
  for (final entry in (coverage['entityCounts'] as Map).entries) {
    check(actualCounts[entry.key] == entry.value,
        'Published count for ${entry.key}');
  }
  check((coverage['profilesWithoutLiteralHits'] as List).isEmpty,
      'Enriched profiles have a name/alias retrieval anchor');
  check(record('许昌')['type'] == '地点' && record('许昌_会稽')['type'] == '人物',
      'Same-name person/place stay separate');
  check(
      record('马忠_吴')['id'] != record('马忠_蜀')['id'] &&
          store.record('entity:马忠') == null,
      'Same-name Wu/Shu officers stay separate');
  for (final unsupported in ['马云禄', '孙尚香', '童渊', '诸葛果', '曹冲']) {
    check(store.record('entity:$unsupported') == null,
        'No unsupported adaptation-only identity: $unsupported');
  }

  final query = ModelQuery(store);
  final battles = query.run('model_query', {
    'query': {
      'from': 'objects',
      'type': '战役',
      'aggregate': {'op': 'count'}
    },
    'requireFresh': true,
  });
  check(battles['count'] == actualCounts['战役'],
      'Runtime aggregate sees all battles');
  final redCliffs = query.run('model_query', {
    'query': {
      'from': 'relations',
      'where': {
        r'$source': '赤壁之战',
        '语义类型': {r'$contains': '参与人物'}
      },
      'select': [r'$target'],
    },
  });
  check((redCliffs['rows'] as List).any((row) => row[0] == '周瑜'),
      'Runtime can query grounded battle/person links');
  final first = query.run('model_query', {
    'query': {
      'from': 'objects',
      'type': '人物',
      'select': [r'$id']
    },
    'limit': 200,
  });
  check(first['truncated'] == true && first['nextCursor'] != null,
      'Large model exposes honest pagination');
  final second = query.run('model_query', {
    'query': {
      'from': 'objects',
      'type': '人物',
      'select': [r'$id']
    },
    'limit': 200,
    'cursor': first['nextCursor'],
  });
  check(first['rows'][0][0] != second['rows'][0][0],
      'Resident cursor advances through the novel');
  final executable =
      args.isEmpty ? Platform.resolvedExecutable : p.absolute(args.single);
  final prefix = args.isEmpty
      ? ['run', p.join(repo.path, 'bin', 'cepheus.dart')]
      : <String>[];
  final rpc = Rpc(await Process.start(
      executable, [...prefix, 'mcp', '--root', directory.path],
      workingDirectory: Directory.systemTemp.path));
  try {
    await rpc.call('initialize');
    final people = await rpc.tool('cepheus_query', {
      'query': {
        'from': 'objects',
        'type': '人物',
        'aggregate': {'op': 'count'}
      },
      'requireFresh': true,
    });
    check(
        people['count'] == indexed, 'MCP harness can query the entire folder');
    final original = await rpc.tool('cepheus_get', {
      'targets': [
        {'id': '回目049'}
      ],
      'select': ['名称', '正文'],
      'requireFresh': true,
    });
    check(original['items'][0]['values'][1] == record('回目049')['props']['正文'],
        'A complete original chapter is readable through MCP');
  } finally {
    await rpc.close();
  }
  stdout.writeln(
      '三国演义 verification: OK (${status['recordCount']} records, $indexed indexed people, $enriched enriched profiles, $edges directed relations, 120 complete chapters)');
}
