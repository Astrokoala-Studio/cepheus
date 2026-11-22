import 'dart:convert';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:path/path.dart' as p;

import 'verify.dart' show check, expectError;

void write(Directory root, String name, String source) =>
    File(p.join(root.path, name)).writeAsStringSync(source);

String read(Directory root, String name) =>
    File(p.join(root.path, name)).readAsStringSync();

Future<void> main() async {
  final temporary = Directory.systemTemp.createTempSync('cepheus-create-');
  try {
    final project = Directory(p.join(temporary.path, 'project'))..createSync();
    const facts = '''人物 甲
  名称: 甲
  年龄: 30
  标签: [a, b]
  阵营: @蜀汉
  备注: null
  配置:
    城市: 成都

阵营 蜀汉
  名称: 蜀汉
''';
    write(project, 'facts.cep', facts);
    final host = ProjectHost(project);
    final state = host.status();
    check(
        !state['stale'] && state['recordCount'] == 2, 'Create baseline model');
    final revision = state['revision'];
    final file = File(p.join(project.path, 'facts.cep'));
    final before = file.readAsBytesSync();

    final preview = host.run('model_create', {
      'type': '人物',
      'id': '乙',
      'preview': true,
      'set': {'名称': '乙', '年龄': 31, '布尔字段': true}
    });
    check(
        preview['preview'] == true &&
            preview['declarationLine'] is int &&
            host.status()['revision'] == revision &&
            base64Encode(file.readAsBytesSync()) == base64Encode(before),
        'Create preview validates without writing');
    check(preview['declaration'].contains('人物 乙'),
        'Preview exposes the declaration');

    final created = host.run('model_create', {
      'type': '人物',
      'id': '乙',
      'set': {'名称': '乙', '年龄': 31, '布尔字段': true}
    });
    check(
        created['ok'] == true &&
            created['changed'] == true &&
            created['stale'] == false &&
            created['revision'] != revision,
        'Create publishes a new revision');
    final text = read(project, 'facts.cep');
    check(text.contains('人物 乙\n  名称: 乙\n  年龄: 31\n  布尔字段: true\n'),
        'Create appends the declaration with the file indentation');
    final props = host.runtime().store.record('entity:乙')!['props'] as Json;
    check(props['名称'] == '乙' && props['年龄'] == 31 && props['布尔字段'] == true,
        'Created properties enter the model');

    expectError(
        'FIELD_TYPE_MISMATCH',
        () => host.run('model_create', {
              'type': '人物',
              'id': '丙',
              'set': {'名称': 42}
            }));
    expectError(
        'FIELD_TYPE_MISMATCH',
        () => host.run('model_create', {
              'type': '人物',
              'id': '丙',
              'set': {
                '标签': [1]
              }
            }));
    expectError(
        'FIELD_TYPE_MISMATCH',
        () => host.run('model_create', {
              'type': '人物',
              'id': '丙',
              'set': {
                '阵营': {r'$ref': '甲'}
              }
            }));
    expectError(
        'FIELD_TYPE_MISMATCH',
        () => host.run('model_create', {
              'type': '人物',
              'id': '丙',
              'set': {
                '配置': {'城市': 42}
              }
            }));
    expectError('TYPE_NOT_FOUND',
        () => host.run('model_create', {'type': '妖兽', 'id': '甲', 'set': {}}));
    expectError('RECORD_EXISTS',
        () => host.run('model_create', {'type': '人物', 'id': '甲', 'set': {}}));

    final newField = host.run('model_create', {
      'type': '人物',
      'id': '丙',
      'set': {
        '新字段': 42,
        '配置': {'城市': '渝', '新区': true}
      }
    });
    check(
        newField['stale'] == false, 'New field and new nested key are allowed');
    expectError(
        'FIELD_TYPE_MISMATCH',
        () => host.run('model_create', {
              'type': '人物',
              'id': '丁',
              'set': {'新字段': '文本'}
            }));

    host.run('model_create', {
      'type': '人物',
      'id': '戊',
      'set': {'备注': null}
    });
    host.run('model_create', {
      'type': '人物',
      'id': '己',
      'set': {'备注': '文本'}
    });
    expectError(
        'FIELD_TYPE_MISMATCH',
        () => host.run('model_create', {
              'type': '人物',
              'id': '庚',
              'set': {'备注': 42}
            }));

    final goodRevision = host.status()['revision'];
    final goodBytes = file.readAsBytesSync();
    expectError(
        'FIELD_TYPE_MISMATCH',
        () => host.run('model_update', {
              'target': '甲',
              'preview': true,
              'set': {'年龄': 'x'}
            }));
    check(
        host.status()['revision'] == goodRevision &&
            base64Encode(file.readAsBytesSync()) == base64Encode(goodBytes),
        'Rejected update leaves file and model untouched');
    final updatePreview = host.run('model_update', {
      'target': '甲',
      'preview': true,
      'set': {'年龄': 40, '新属性': true}
    });
    check(updatePreview['changed'] == true,
        'Update may keep types and add a new field');
    final updated = host.run('model_update', {
      'target': '甲',
      'set': {'年龄': 40, '新属性': true},
      'expectedSourceHash': updatePreview['sourceHash']
    });
    check(
        updated['changed'] == true &&
            host.status()['revision'] != goodRevision &&
            (host.runtime().store.record('entity:甲')!['props'] as Json)['年龄'] ==
                40,
        'Type-compatible update commits');

    final splitRoot = Directory(p.join(temporary.path, 'split'))..createSync();
    write(splitRoot, 'a.cep', '人物 甲\n  名称: 甲\n\n人物 乙\n  名称: 乙\n');
    write(splitRoot, 'b.cep', '人物 丙\n  名称: 丙\n');
    final splitHost = ProjectHost(splitRoot);
    check(splitHost.status()['recordCount'] == 3, 'Split baseline');
    final auto = splitHost.run('model_create', {
      'type': '人物',
      'id': '丁',
      'set': {'名称': '丁'}
    });
    check(
        auto['source'] == 'a.cep' &&
            read(splitRoot, 'a.cep').contains('人物 丁') &&
            !read(splitRoot, 'b.cep').contains('人物 丁'),
        'Default source is the file declaring most records of the category');
    final override = splitHost.run('model_create', {
      'type': '人物',
      'id': '戊',
      'source': 'b.cep',
      'set': {'名称': '戊'}
    });
    check(
        override['source'] == 'b.cep' &&
            read(splitRoot, 'b.cep').contains('人物 戊'),
        'Explicit source override appends to that file');
    expectError(
        'CREATE_SOURCE',
        () => splitHost.run('model_create', {
              'type': '人物',
              'id': '己',
              'source': 'ignored.cep',
              'set': {'名称': '己'}
            }));

    final hashRoot = Directory(p.join(temporary.path, 'hash'))..createSync();
    write(hashRoot, 'facts.cep', '人物 甲\n  名称: 甲\n');
    final hashHost = ProjectHost(hashRoot);
    final hashPreview = hashHost.run('model_create', {
      'type': '人物',
      'id': '乙',
      'preview': true,
      'set': {'名称': '乙'}
    });
    write(hashRoot, 'facts.cep',
        '${read(hashRoot, 'facts.cep')}\n# external edit\n');
    expectError(
        'SOURCE_CHANGED',
        () => hashHost.run('model_create', {
              'type': '人物',
              'id': '乙',
              'expectedSourceHash': hashPreview['sourceHash'],
              'set': {'名称': '乙'}
            }));

    final crlfRoot = Directory(p.join(temporary.path, 'crlf'))..createSync();
    File(p.join(crlfRoot.path, 'facts.cep'))
        .writeAsBytesSync(utf8.encode('\ufeff人物 甲\r\n\t名称: 甲\r\n'));
    final crlfHost = ProjectHost(crlfRoot);
    final crlfCreate = crlfHost.run('model_create', {
      'type': '人物',
      'id': '乙',
      'set': {'名称': '乙'}
    });
    final crlfText = read(crlfRoot, 'facts.cep');
    check(
        crlfCreate['declaration'].contains('\t名称: 乙') &&
            File(p.join(crlfRoot.path, 'facts.cep'))
                    .readAsBytesSync()
                    .take(3)
                    .join(',') ==
                '239,187,191' &&
            crlfText.contains('\t名称: 乙\r\n') &&
            !crlfText.replaceAll('\r\n', '').contains('\n'),
        'Create preserves BOM, CRLF and tab indentation');
    final empty =
        crlfHost.run('model_create', {'type': '人物', 'id': '丙', 'set': {}});
    check(
        empty['changed'] == true &&
            read(crlfRoot, 'facts.cep').contains('人物 丙\r\n'),
        'Create without fields appends a bare declaration');

    final request = decodeDocument('Create 人物\n  id: 辛\n  set:\n    名称: 辛\n');
    check(
        request['type'] == '人物' &&
            request['id'] == '辛' &&
            request['set']['名称'] == '辛',
        'Create CEP header supplies the category');
    check(
        decodeDocument('{"type":"人物","id":"壬","set":{"名称":"壬"}}')['type'] ==
            '人物',
        'Create JSON request keeps its category');

    final server = PresentationServer(host, port: 0);
    await server.start();
    final client = HttpClient();
    try {
      final uri = Uri.parse('${server.url}api/create');
      final request = await client.postUrl(uri);
      request.headers.contentType =
          ContentType('text', 'cep', charset: 'utf-8');
      request.headers.set('origin', '${uri.scheme}://${uri.authority}');
      request.write('Create 人物\n  id: 癸\n  set:\n    名称: 癸\n');
      final response = await request.close();
      final body = await utf8.decodeStream(response);
      check(response.statusCode == 200, 'HTTP create status');
      final result = (jsonDecode(body) as Json)['result'] as Json;
      check(
          result['ok'] == true &&
              result['id'] == '癸' &&
              read(project, 'facts.cep').contains('人物 癸'),
          'HTTP create writes a declaration');
    } finally {
      client.close(force: true);
      await server.close();
    }

    print('Create verification: OK (existing types, schema contract, new '
        'fields, null evidence, source selection, preview, source hashes, '
        'update type lock, CEP/JSON input, HTTP endpoint)');
  } finally {
    temporary.deleteSync(recursive: true);
  }
}
