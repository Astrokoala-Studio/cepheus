import 'dart:convert';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:path/path.dart' as p;

import 'verify.dart' show check, Rpc;

Future<void> main(List<String> args) async {
  final examples = <dynamic>[
    {},
    [],
    null,
    true,
    42,
    '42',
    '',
    {
      'text': '汉中 🐉',
      'ref': {r'$ref': '曹操'},
      'literal': '@曹操',
      'missing': {r'$missing': true}
    },
    {
      r'$map': {'x': 1},
      'rows': [
        ['a,b', 'a[b]', 'a"b', 'a\\b', null],
        [
          [1, 2],
          {},
          []
        ]
      ],
      'guide': 'First\n# content\n'
    },
    {
      'multiline': 'a\nb',
      'indentedBlank': 'a\n  \nb\n',
      'onlySpaces': ' \n',
      'trailing': 'a\n\n',
      'spaces': ' leading ',
      'numeric': '2026-11-15',
      'url': 'https://example.org'
    },
  ];
  for (final example in examples) {
    check(
        canonical(decodeDocument(encodeDocument(example))) ==
            canonical(example),
        'CEP round trip: ${jsonEncode(example)}');
    check(canonical(decodeDocument(jsonEncode(example))) == canonical(example),
        'JSON automatic input detection');
  }
  check(
      decodeDocument('from: objects\nwhere:\n    名称: 曹操')['where']['名称'] ==
          '曹操',
      'Bare mappings preserve four-space indentation');
  check(
      decodeDocument('from: objects\nwhere:\n\t名称: 曹操')['where']['名称'] == '曹操',
      'Bare mappings preserve tab indentation');
  final change =
      decodeDocument('Update 曹操\n  set:\n    阵营: @魏\n  unset: [旧字段]\n');
  check(change['target'] == '曹操' && change['set']['阵营'][r'$ref'] == '魏',
      'Update headers supply identity and typed values');
  try {
    decodeDocument('{broken json');
    throw StateError('Expected JSON error');
  } on FormatException {/* No alternate-format fallback. */}
  final repo = File.fromUri(Platform.script).parent.parent;
  final temporary = await Directory.systemTemp.createTemp('cepheus-wire-');
  final executable =
      args.isEmpty ? Platform.resolvedExecutable : p.absolute(args.single);
  final prefix = args.isEmpty
      ? ['run', p.join(repo.path, 'bin', 'cepheus.dart')]
      : <String>[];
  Future<ProcessResult> cli(List<String> input) =>
      Process.run(executable, [...prefix, ...input],
          workingDirectory: temporary.path,
          stdoutEncoding: utf8,
          stderrEncoding: utf8);
  try {
    File(p.join(temporary.path, 'facts.cep'))
        .writeAsStringSync('Person Ada\n  label: Ada\n');
    final status = await cli(['status', '--root', temporary.path]);
    check(
        status.exitCode == 0 &&
            (status.stdout as String).startsWith('Result Response\n') &&
            decodeDocument(status.stdout)['recordCount'] == 1,
        'CLI defaults to CEP');
    final json =
        await cli(['status', '--root', temporary.path, '--format', 'json']);
    check(json.exitCode == 0 && jsonDecode(json.stdout)['recordCount'] == 1,
        'CLI explicit JSON output');
    for (final query in [
      'from: objects\ntype: Person',
      '{"from":"objects","type":"Person"}'
    ]) {
      final result =
          await cli(['query', '--root', temporary.path, '--query', query]);
      check(
          result.exitCode == 0 &&
              decodeDocument(result.stdout)['rows'].length == 1,
          'CEP and JSON queries detect automatically');
    }
    final pipe = await Process.start(executable,
        [...prefix, 'query', '--root', temporary.path, '--query', '@-'],
        workingDirectory: temporary.path);
    final pipeText = pipe.stdout.transform(utf8.decoder).join(),
        pipeErrors = pipe.stderr.transform(utf8.decoder).join();
    pipe.stdin.write('from: objects\ntype: Person\n');
    await pipe.stdin.close();
    check(
        await pipe.exitCode == 0 &&
            decodeDocument(await pipeText)['rows'].length == 1,
        'CEP stdin input detection: ${await pipeErrors}');
    final file = File(p.join(temporary.path, 'request.txt'))
      ..writeAsStringSync('Update Ada\n  set:\n    label: Updated\n');
    final preview = await cli([
      'update',
      '--root',
      temporary.path,
      '--input',
      '@${file.path}',
      '--dry-run'
    ]);
    check(preview.exitCode == 0, 'CLI update preview: ${preview.stderr}');
    final hash = decodeDocument(preview.stdout)['sourceHash'];
    file.writeAsStringSync(
        'Update Ada\n  expectedSourceHash: "$hash"\n  set:\n    label: Updated\n');
    final committed = await cli(
        ['update', '--root', temporary.path, '--input', '@${file.path}']);
    check(
        committed.exitCode == 0 && decodeDocument(committed.stdout)['changed'],
        'CLI CEP update writes its source');
    final rpc = Rpc(await Process.start(
        executable, [...prefix, 'mcp', '--root', temporary.path],
        workingDirectory: temporary.path));
    try {
      await rpc.call('initialize');
      final listed = (await rpc.call('tools/list'))['result']['tools'] as List;
      check(
          listed.length == 9 &&
              listed.every((tool) =>
                  tool['inputSchema']['properties']['format']['default'] ==
                  'cep'),
          'MCP declares CEP defaults, create and update');
      final result = (await rpc.call('tools/call', {
        'name': 'cepheus_query',
        'arguments': {'input': 'query:\n  from: objects\n  type: Person'}
      }))['result'];
      check(
          result['isError'] == false &&
              (result['content'][0]['text'] as String)
                  .startsWith('Result Response\n') &&
              decodeDocument(result['content'][0]['text'])['rows'][0][0] ==
                  'Ada',
          'MCP auto-detects CEP input and returns CEP text');
      final rawJson = (await rpc.call('tools/call', {
        'name': 'cepheus_query',
        'arguments': {'input': '{"query":{"from":"objects"}}', 'format': 'json'}
      }))['result'];
      check(
          rawJson['isError'] == false &&
              jsonDecode(rawJson['content'][0]['text'])['rows'].length == 1,
          'MCP JSON text input and explicit JSON output');
      final dry = (await rpc.call('tools/call', {
        'name': 'cepheus_update',
        'arguments': {
          'input': 'Update Ada\n  preview: true\n  set:\n    label: MCP'
        }
      }))['result'];
      check(!dry['isError'], 'MCP update preview: $dry');
      final sourceHash =
          decodeDocument(dry['content'][0]['text'])['sourceHash'];
      final done = (await rpc.call('tools/call', {
        'name': 'cepheus_update',
        'arguments': {
          'input':
              'Update Ada\n  expectedSourceHash: "$sourceHash"\n  set:\n    label: MCP'
        }
      }))['result'];
      check(
          !done['isError'] &&
              decodeDocument(done['content'][0]['text'])['changed'],
          'MCP update commits CEP payload');
      final stale = (await rpc.call('tools/call', {
        'name': 'cepheus_update',
        'arguments': {
          'target': 'Ada',
          'set': {'label': 'stale'},
          'expectedSourceHash': sourceHash
        }
      }))['result'];
      check(
          stale['isError'] &&
              decodeDocument(stale['content'][0]['text'])['code'] ==
                  'SOURCE_CHANGED',
          'MCP failures retain the requested/default format');
      final invalid = (await rpc.call('tools/call', {
        'name': 'cepheus_query',
        'arguments': {'input': '{invalid'}
      }))['result'];
      check(
          invalid['isError'] &&
              decodeDocument(invalid['content'][0]['text'])['code'] ==
                  'INVALID_INPUT',
          'Malformed JSON errors do not fall back to CEP');
      final reads = await rpc.tool('cepheus_query', {
        'query': {
          'from': 'objects',
          'select': [r'$id', 'label']
        }
      });
      check(reads['rows'][0][1] == 'MCP',
          'JSON compatibility path sees the committed data');
      final made = await rpc.tool('cepheus_create', {
        'type': 'Person',
        'id': 'Cara',
        'set': {'label': 'Cara'}
      });
      check(
          made['ok'] == true &&
              made['changed'] == true &&
              made['stale'] == false,
          'MCP create appends an object and publishes');
    } finally {
      await rpc.close();
    }
    final createRequest = File(p.join(temporary.path, 'create.txt'))
      ..writeAsStringSync('Create Person\n  id: Bob\n  set:\n    label: Bob\n');
    final created = await cli([
      'create',
      '--root',
      temporary.path,
      '--input',
      '@${createRequest.path}'
    ]);
    check(
        created.exitCode == 0 &&
            decodeDocument(created.stdout)['id'] == 'Bob' &&
            decodeDocument(created.stdout)['changed'] == true,
        'CLI create writes a CEP declaration');
    final lock = File(p.join(temporary.path, '.cepheus-update.lock'))
        .openSync(mode: FileMode.append);
    lock.lockSync(FileLock.exclusive);
    try {
      final contender = await Process.start(
          executable,
          [
            ...prefix,
            'update',
            '--root',
            temporary.path,
            '--input',
            'Update Ada\n  preview: true\n  set:\n    label: Locked'
          ],
          workingDirectory: temporary.path);
      final out = contender.stdout.transform(utf8.decoder).join(),
          errors = contender.stderr.transform(utf8.decoder).join();
      final code = await contender.exitCode.timeout(const Duration(seconds: 20),
          onTimeout: () {
        contender.kill();
        throw StateError('Update lock must not block indefinitely');
      });
      await out;
      check(code == 1 && decodeDocument(await errors)['code'] == 'UPDATE_BUSY',
          'Independent writers respect the project lock');
    } finally {
      lock.unlockSync();
      lock.closeSync();
    }
    stdout.writeln(
        'Wire verification: OK (lossless CEP values, automatic input detection, default CEP, optional JSON, CLI, MCP and write-through updates and creates)');
  } finally {
    check(
        p.isWithin(Directory.systemTemp.resolveSymbolicLinksSync(),
            temporary.resolveSymbolicLinksSync()),
        'Scoped cleanup');
    await temporary.delete(recursive: true);
  }
}
