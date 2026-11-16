import 'dart:convert';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import 'verify.dart' show check, expectError;

void write(Directory root, String name, String source) =>
    File(p.join(root.path, name)).writeAsStringSync(source);

Future<void> main() async {
  final root = Directory.systemTemp.createTempSync('cepheus-update-');
  try {
    final source = File(p.join(root.path, 'facts.cep'));
    const initial = '''# untouched header
人物 甲
  名称: 原名
  空值: null
  简介: |
    原文第一行
    # literal text
  配置:
    # retain this comment
    城市: 旧地
  删除: 旧值
  关系
    @乙
      身份: 同伴

人物 乙
''';
    final original = '\ufeff${initial.replaceAll('\n', '\r\n')}';
    source.writeAsBytesSync(utf8.encode(original));
    final host = ProjectHost(root);
    var state = host.status();
    check(!state['stale'] && state['recordCount'] == 3,
        'Baseline UTF-8 BOM/CRLF model');
    check(host.status()['stats']['parsedFiles'] == 0,
        'BOM sources hash consistently without reparsing');
    final revision = state['revision'];
    final input = <String, dynamic>{
      'target': '甲',
      'set': {
        '名称': '新名',
        '新值': [
          1,
          true,
          null,
          {'城市': '成都'}
        ],
        '配置': {'城市': '新地', '标记': 0},
        '简介': '新说明\n# literal line\n',
        '字典': {
          r'$map': {r'$ref': 'literal text'}
        },
      },
      'unset': ['删除']
    };
    final preview = host.run('model_update', {...input, 'preview': true});
    check(
        preview['changed'] &&
            host.status()['revision'] == revision &&
            base64Encode(source.readAsBytesSync()) ==
                base64Encode(utf8.encode(original)),
        'Preview validates without changing source or publication');
    check(
        preview['sourceHash'] ==
            sha256.convert(source.readAsBytesSync()).toString(),
        'Preview returns the actual byte hash');
    final updated = host.run('model_update',
        {...input, 'expectedSourceHash': preview['sourceHash']});
    final text = source.readAsStringSync();
    check(
        updated['changed'] &&
            !updated['stale'] &&
            updated['revision'] != revision,
        'Commit publishes a fresh revision');
    check(
        source.readAsBytesSync().take(3).join(',') == '239,187,191' &&
            !text.replaceAll('\r\n', '').contains('\n'),
        'BOM and CRLF survive the write');
    check(
        text.contains('# untouched header') &&
            text.contains('# retain this comment') &&
            text.contains('  关系\r\n    @乙\r\n      身份: 同伴\r\n\r\n人物 乙\r\n'),
        'Unrelated bytes, relationship blocks and comments survive');
    final props = host.runtime().store.record('entity:甲')!['props'] as Json;
    check(
        props['名称'] == '新名' &&
            !props.containsKey('删除') &&
            props.containsKey('空值') &&
            props['空值'] == null &&
            props['简介'] == '新说明\n# literal line\n' &&
            props['配置'][r'$map']['城市'] == '新地' &&
            props['字典'][r'$map'][r'$ref'] == 'literal text',
        'Add, replace, unset, null, maps, lists and literal map keys retain semantics');
    var bytes = source.readAsBytesSync(),
        hash = sha256.convert(bytes).toString();
    final goodRevision = host.status()['revision'];
    final noChange = host.run('model_update', {
      'target': '甲',
      'set': {'名称': '新名'},
      'expectedSourceHash': hash
    });
    check(
        !noChange['changed'] &&
            noChange['revision'] == goodRevision &&
            base64Encode(source.readAsBytesSync()) == base64Encode(bytes),
        'No-op updates preserve bytes and revision');
    expectError(
        'INVALID_UPDATE',
        () => host.run('model_update', {
              'target': '甲',
              'set': {'名称': 'x'}
            }));
    expectError(
        'SOURCE_CHANGED',
        () => host.run('model_update',
            {...input, 'expectedSourceHash': preview['sourceHash']}));
    expectError(
        'UPDATE_INVALID',
        () => host.run('model_update', {
              'target': '甲',
              'set': {
                '伙伴': {r'$ref': '不存在'}
              },
              'expectedSourceHash': hash
            }));
    check(
        host.status()['revision'] == goodRevision &&
            host.status()['stale'] == false &&
            base64Encode(source.readAsBytesSync()) == base64Encode(bytes),
        'Failed candidate cannot alter the live store or file');
    write(root, 'extra.cep', '人物 甲\n  其他: 补充\n');
    expectError(
        'UPDATE_AMBIGUOUS_SOURCE',
        () => host.run('model_update', {
              'target': '甲',
              'set': {'名称': 'changed'},
              'preview': true
            }));
    final edge = host.run('model_update', {
      'target': {'source': '甲', 'target': '乙'},
      'set': {'身份': '盟友', '强度': 2},
      'preview': true
    });
    host.run('model_update', {
      'target': {'source': '甲', 'target': '乙'},
      'set': {'身份': '盟友', '强度': 2},
      'expectedSourceHash': edge['sourceHash']
    });
    check(source.readAsStringSync().contains('      强度: 2\r\n      身份: 盟友'),
        'Relation properties use the source edge and its indentation');
    final explicit = host.run('model_update', {
      'target': '甲',
      'source': 'facts.cep',
      'set': {'名称': '更新'},
      'preview': true
    });
    host.run('model_update', {
      'target': '甲',
      'source': 'facts.cep',
      'set': {'名称': '更新'},
      'expectedSourceHash': explicit['sourceHash']
    });
    write(root, 'extra.cep', '人物 甲\n  名称: 更新\n');
    expectError(
        'UPDATE_INVALID',
        () => host.run('model_update', {
              'target': '甲',
              'source': 'facts.cep',
              'set': {'名称': '冲突'},
              'preview': true
            }));
    expectError(
        'UPDATE_MULTIPLE_SOURCES',
        () => host.run('model_update', {
              'target': '甲',
              'source': 'facts.cep',
              'unset': ['名称'],
              'preview': true
            }));
    expectError(
        'UPDATE_SOURCE',
        () => host.run('model_update', {
              'target': '甲',
              'source': '../outside.cep',
              'set': {'名称': '逃逸'},
              'preview': true
            }));
    File(p.join(root.path, 'extra.cep')).deleteSync();
    write(root, 'groups.cep', '关系 同盟\n  [@甲, @乙]\n');
    final group = host.run('model_update', {
      'target': '同盟',
      'set': {'说明': '共同目标'},
      'preview': true
    });
    host.run('model_update', {
      'target': '同盟',
      'set': {'说明': '共同目标'},
      'expectedSourceHash': group['sourceHash']
    });
    expectError(
        'UPDATE_INVALID',
        () => host.run('model_update', {
              'target': '同盟',
              'unset': ['成员'],
              'preview': true
            }));
    write(root, 'duplicate.cep', 'Thing Same\n    a: 1\nThing Same\n    b: 2');
    expectError(
        'UPDATE_AMBIGUOUS_DECLARATION',
        () => host.run('model_update', {
              'target': 'Same',
              'set': {'b': 3},
              'preview': true
            }));
    final duplicate = host.run('model_update', {
      'target': 'Same',
      'declarationLine': 3,
      'set': {'b': 3, 'c': 4},
      'preview': true
    });
    host.run('model_update', {
      'target': 'Same',
      'declarationLine': 3,
      'set': {'b': 3, 'c': 4},
      'expectedSourceHash': duplicate['sourceHash']
    });
    check(
        File(p.join(root.path, 'duplicate.cep')).readAsStringSync() ==
            'Thing Same\n    a: 1\nThing Same\n    c: 4\n    b: 3',
        'Repeated definitions, four-space indentation and missing final newline');
    write(root, 'tabs.cep', 'Thing Tabbed\n\ta: 1\n\tb: 2\n');
    final tab = host.run('model_update', {
      'target': 'Tabbed',
      'set': {'a': 5, 'c': 6},
      'unset': ['b'],
      'preview': true
    });
    host.run('model_update', {
      'target': 'Tabbed',
      'set': {'a': 5, 'c': 6},
      'unset': ['b'],
      'expectedSourceHash': tab['sourceHash']
    });
    check(
        File(p.join(root.path, 'tabs.cep')).readAsStringSync() ==
            'Thing Tabbed\n\tc: 6\n\ta: 5\n',
        'Tabs and overlapping insertion/deletion offsets');
    final worker = ModelWorker();
    try {
      final preview =
          await worker.call(root.path, 'workspace', 'model_update', {
        'target': 'Tabbed',
        'set': {'a': 7},
        'preview': true
      });
      check(preview['source'] == 'workspace/tabs.cep',
          'Worker retains its namespaced source identity');
      await worker.call(root.path, 'workspace', 'model_update', {
        'target': 'Tabbed',
        'set': {'a': 7},
        'expectedSourceHash': preview['sourceHash']
      });
      check(
          File(p.join(root.path, 'tabs.cep'))
              .readAsStringSync()
              .contains('a: 7'),
          'Worker writes within its selected project');
    } finally {
      await worker.close();
    }
    if (Platform.isWindows) {
      final tabs = File(p.join(root.path, 'tabs.cep')),
          before = tabs.readAsBytesSync();
      final guarded = host.run('model_update', {
        'target': 'Tabbed',
        'set': {'a': 9},
        'preview': true
      });
      check(Process.runSync('attrib', ['+R', tabs.path]).exitCode == 0,
          'Mark source read-only');
      try {
        expectError(
            'UPDATE_IO',
            () => host.run('model_update', {
                  'target': 'Tabbed',
                  'set': {'a': 9},
                  'expectedSourceHash': guarded['sourceHash']
                }));
        check(
            base64Encode(tabs.readAsBytesSync()) == base64Encode(before) &&
                !host.status()['stale'],
            'A failed Windows replacement preserves the original file and live publication');
      } finally {
        Process.runSync('attrib', ['-R', tabs.path]);
      }
    }
    write(root, 'broken.cep', 'invalid source : :');
    expectError(
        'MODEL_NOT_CURRENT',
        () => host.run('model_update', {
              'target': '甲',
              'set': {'x': 1},
              'preview': true
            }));
    stdout.writeln(
        'Update verification: OK (source ownership, dry runs, hashes, isolated validation, BOM/CRLF, comments, maps/references, edges, groups, duplicate definitions and indentation)');
  } finally {
    check(
        p.isWithin(Directory.systemTemp.resolveSymbolicLinksSync(),
            root.resolveSymbolicLinksSync()),
        'Scoped cleanup');
    root.deleteSync(recursive: true);
  }
}
