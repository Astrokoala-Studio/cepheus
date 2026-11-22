import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:path/path.dart' as p;

import 'bundled_assets.dart';
import 'core/parser.dart';
import 'init.dart';
import 'mcp_server.dart';
import 'presentation.dart';
import 'presentation_server.dart';
import 'project_host.dart';
import 'version.dart';
import 'codec.dart';

String _cliFormat = 'cep';

const _usage = '''
Cepheus — a programming language for knowledge

Usage: cepheus COMMAND [OPTIONS]
  init            Create knowledge directory and portable project skill
  upgrade         Update the complete project skill; preserve facts and ViewModels
  status          Compilation status and diagnostics
  validate        Check model, optionally --viewmodel FILE
  query           --query CEP|JSON|@FILE [--limit N] [--cursor TOKEN]
  get             --targets CEP|JSON|@FILE [--sources]
  update          --input CEP|JSON|@FILE [--dry-run] (write one definition)
  create          --input CEP|JSON|@FILE [--source FILE] [--dry-run] (add one object)
  describe        [--section types|properties|schema] [--type TYPE]
  neighbors       --ids ID1,ID2 [--depth 1..3]
  call            --method model_METHOD --input CEP|JSON|@FILE (full model API)
  scene           --viewmodel FILE (evaluate queries and presentation bindings)
  serve           [--viewmodel FILE] [--port 8787] [--address 127.0.0.1]
  mcp             Serve MCP on stdio; stdout contains protocol messages only
  guide           [--topic model|queries|presentations|views]
  skill           --output DIR [--force] (export a portable skill directory)

Common: --root DIR (default cwd), --project PATH (default root itself)
Output defaults to CEP. Use --format json or --json (compact JSON).
Query/get/describe: --sources, --require-fresh, --at-revision N as applicable.
Use call for all model API parameters, including pagination and graph filters.
--viewmodel FILE accepts .cepv or JSON. --presentation also accepts advanced HTML.
Input format is detected automatically; @- reads stdin. Exit: 0 success, 1 model/IO error, 64 usage.
''';

class CliFailure implements Exception {
  CliFailure(this.message);
  final String message;
}

Map<String, String> parseFlags(List<String> args) {
  final flags = <String, String>{};
  const booleans = ['json', 'sources', 'require-fresh', 'force', 'dry-run'];
  for (var index = 0; index < args.length; index++) {
    final arg = args[index];
    if (!arg.startsWith('--')) throw CliFailure('Unexpected argument: $arg');
    final equals = arg.indexOf('=');
    final key = equals > 0 ? arg.substring(2, equals) : arg.substring(2);
    if (flags.containsKey(key)) throw CliFailure('Repeated option: --$key');
    if (equals > 0) {
      flags[key] = arg.substring(equals + 1);
    } else if (booleans.contains(key)) {
      flags[key] = 'true';
    } else {
      if (++index >= args.length || args[index].startsWith('--'))
        throw CliFailure('Missing value for --$key.');
      flags[key] = args[index];
    }
    if (booleans.contains(key) && !['true', 'false'].contains(flags[key])) {
      throw CliFailure('--$key must be true or false.');
    }
  }
  return flags;
}

String requiredFlag(Map<String, String> flags, String key) {
  final value = flags[key];
  if (value == null || value.isEmpty) throw CliFailure('Missing --$key.');
  return value;
}

int integerFlag(
    Map<String, String> flags, String key, int fallback, int maximum,
    {int minimum = 1}) {
  final value = flags.containsKey(key) ? int.tryParse(flags[key]!) : fallback;
  if (value == null || value < minimum || value > maximum)
    throw CliFailure('--$key must be $minimum..$maximum.');
  return value;
}

Future<dynamic> readJson(String raw) async {
  final text = raw == '@-'
      ? await utf8.decoder.bind(stdin).join()
      : raw.startsWith('@')
          ? await File(raw.substring(1)).readAsString()
          : raw;
  return decodeDocument(text,
      path: raw.startsWith('@') ? raw.substring(1) : '<input>');
}

Json jsonObject(dynamic value) {
  if (value is! Map) throw CliFailure('Expected a request mapping.');
  return Map<String, dynamic>.from(value);
}

void printJson(Object? value, {bool compact = false}) => stdout.writeln(
    compact ? jsonEncode(value) : encodeDocument(value, format: _cliFormat));

String guideText(String topic) {
  final text = bundledSkillAssets['references/$topic.md'];
  if (text == null)
    throw ModelError('UNKNOWN_GUIDE',
        'Guide topic must be model, queries, presentations or views.');
  return text;
}

Future<void> exportSkill(Directory directory, {bool force = false}) async {
  // Preflight every destination before writing any files.
  for (final entry in bundledSkillAssets.entries) {
    final file = File(p.join(directory.path, entry.key));
    if (!force && file.existsSync() && file.readAsStringSync() != entry.value) {
      throw CliFailure(
          'Skill file already exists: ${file.path}. Use --force to replace it.');
    }
  }
  for (final entry in bundledSkillAssets.entries) {
    final file = File(p.join(directory.path, entry.key));
    await file.parent.create(recursive: true);
    await file.writeAsString(entry.value);
  }
}

Future<void> runCli(List<String> args) async {
  if (args.isEmpty || ['help', '--help'].contains(args.first)) {
    stdout.write(_usage);
    return;
  }
  if (['version', '--version'].contains(args.first)) {
    stdout.writeln('cepheus $cepheusVersion');
    return;
  }
  final command = args.first, flags = parseFlags(args.skip(1).toList());
  const commandFlags = <String, List<String>>{
    'init': ['force'],
    'upgrade': [],
    'status': ['limit', 'cursor'],
    'validate': ['presentation', 'viewmodel'],
    'query': [
      'query',
      'limit',
      'cursor',
      'sources',
      'require-fresh',
      'at-revision'
    ],
    'get': ['targets', 'select', 'sources', 'require-fresh', 'at-revision'],
    'describe': [
      'section',
      'type',
      'from',
      'where',
      'limit',
      'cursor',
      'require-fresh',
      'at-revision'
    ],
    'neighbors': ['ids', 'depth', 'direction', 'require-fresh', 'at-revision'],
    'call': ['method', 'input'],
    'update': ['input', 'dry-run'],
    'create': ['input', 'source', 'dry-run'],
    'scene': ['presentation', 'viewmodel', 'require-fresh'],
    'serve': ['port', 'address', 'presentation', 'viewmodel'],
    'mcp': [],
    'guide': ['topic'],
    'skill': ['output', 'force'],
  };
  if (!commandFlags.containsKey(command))
    throw CliFailure('Unknown command: $command');
  for (final key in flags.keys) {
    if (!['root', 'project', 'json', 'format', ...commandFlags[command]!]
        .contains(key)) throw CliFailure('Unknown option for $command: --$key');
  }
  final compact = flags['json'] == 'true';
  if (flags['format'] != null && !['json', 'cep'].contains(flags['format']))
    throw CliFailure('--format must be cep or json.');
  if (compact && flags['format'] == 'cep')
    throw CliFailure('Choose --json or --format cep.');
  _cliFormat = compact ? 'json' : flags['format'] ?? 'cep';
  if (flags.containsKey('viewmodel')) {
    if (flags.containsKey('presentation'))
      throw CliFailure('Choose --viewmodel or --presentation.');
    flags['presentation'] = flags.remove('viewmodel')!;
  }
  if (command == 'guide') {
    final text = guideText(flags['topic'] ?? 'presentations');
    printJson({'topic': flags['topic'] ?? 'presentations', 'text': text},
        compact: compact);
    return;
  }
  if (command == 'skill') {
    final output = Directory(requiredFlag(flags, 'output')).absolute;
    await exportSkill(output, force: flags['force'] == 'true');
    printJson(
        {'ok': true, 'path': output.path, 'files': bundledSkillAssets.length},
        compact: compact);
    return;
  }
  final root = Directory(flags['root'] ?? Directory.current.path);
  if (command == 'init' || command == 'upgrade') {
    printJson(
        command == 'init'
            ? runInit(root,
                project: flags['project'], force: flags['force'] == 'true')
            : runUpgrade(root, project: flags['project']),
        compact: compact);
    return;
  }
  if (!root.existsSync()) throw CliFailure('Root does not exist: ${root.path}');
  final host = ProjectHost(root, defaultProject: flags['project']);
  final project = flags['project'];
  final common = <String, dynamic>{
    if (flags.containsKey('require-fresh'))
      'requireFresh': flags['require-fresh'] == 'true',
    if (flags.containsKey('sources')) 'sources': flags['sources'] == 'true',
    if (flags.containsKey('at-revision'))
      'atRevision': integerFlag(flags, 'at-revision', 1, 9007199254740991),
  };
  void output(Json result) => printJson(result, compact: compact);
  switch (command) {
    case 'status':
      final result = host.run(
          'model_status',
          {
            'limit': integerFlag(flags, 'limit', 50, 200),
            if (flags.containsKey('cursor'))
              'diagnosticCursor': flags['cursor'],
          },
          project: project);
      output(result);
      if (result['indexState'] != 'ready') exitCode = 1;
    case 'validate':
      final status = host.status(project: project);
      if (status['indexState'] != 'ready') {
        output({'ok': false, 'status': status});
        exitCode = 1;
        return;
      }
      final scene = flags['presentation'] == null
          ? null
          : PresentationService(host).scene(flags['presentation']!,
              project: project, requireFresh: true);
      output({
        'ok': true,
        'status': status,
        if (scene != null) 'presentation': scene['presentation']
      });
    case 'query':
      output(host.run(
          'model_query',
          {
            ...common,
            'query': jsonObject(await readJson(requiredFlag(flags, 'query'))),
            'limit': integerFlag(flags, 'limit', 200, 200),
            if (flags.containsKey('cursor')) 'cursor': flags['cursor'],
          },
          project: project));
    case 'get':
      output(host.run(
          'model_get',
          {
            ...common,
            'targets': await readJson(requiredFlag(flags, 'targets')),
            if (flags.containsKey('select'))
              'select': await readJson(flags['select']!),
          },
          project: project));
    case 'describe':
      output(host.run(
          'model_describe',
          {
            ...common,
            'section': flags['section'] ?? 'types',
            'from': flags['from'] ?? 'objects',
            if (flags.containsKey('type')) 'type': flags['type'],
            if (flags.containsKey('where'))
              'where': jsonObject(await readJson(flags['where']!)),
            'limit': integerFlag(flags, 'limit', 200, 200),
            if (flags.containsKey('cursor')) 'cursor': flags['cursor'],
          },
          project: project));
    case 'neighbors':
      output(host.run(
          'model_neighbors',
          {
            ...common,
            'ids': requiredFlag(flags, 'ids')
                .split(',')
                .map((v) => v.trim())
                .toList(),
            'depth': integerFlag(flags, 'depth', 1, 3),
            'direction': flags['direction'] ?? 'both',
          },
          project: project));
    case 'call':
      output(host.run(requiredFlag(flags, 'method'),
          jsonObject(await readJson(requiredFlag(flags, 'input'))),
          project: project));
    case 'update':
      final input = jsonObject(await readJson(requiredFlag(flags, 'input')));
      if (flags.containsKey('dry-run'))
        input['preview'] = flags['dry-run'] == 'true';
      output(host.run('model_update', input, project: project));
    case 'create':
      final input = jsonObject(await readJson(requiredFlag(flags, 'input')));
      if (flags.containsKey('source')) input['source'] = flags['source'];
      if (flags.containsKey('dry-run'))
        input['preview'] = flags['dry-run'] == 'true';
      output(host.run('model_create', input, project: project));
    case 'scene':
      output(PresentationService(host).scene(
          requiredFlag(flags, 'presentation'),
          project: project,
          requireFresh: flags['require-fresh'] == 'true'));
    case 'serve':
      final server = PresentationServer(host,
          port: integerFlag(flags, 'port', 8787, 65535, minimum: 0),
          address: flags['address'] ?? '127.0.0.1',
          presentation: flags['presentation']);
      await server.start();
      stdout.writeln('Cepheus presentation server listening on ${server.url}');
      stdout.writeln(
          'Model browser: ${Uri.parse(server.url).resolve('browser.html').replace(queryParameters: {
            'project': project ?? '.'
          })}');
      final signal =
          ProcessSignal.sigint.watch().listen((_) => unawaited(server.close()));
      try {
        await server.done;
      } finally {
        await signal.cancel();
        await server.close();
      }
    case 'mcp':
      await McpServer(host, defaultFormat: _cliFormat).serve();
  }
}

Future<void> main(List<String> args) async {
  try {
    await runCli(args);
  } on CliFailure catch (error) {
    stderr.writeln(error.message);
    exitCode = 64;
  } on ModelError catch (error) {
    stderr.writeln(encodeDocument(error.toJson(), format: _cliFormat));
    exitCode = 1;
  } on FormatException catch (error) {
    stderr.writeln(encodeDocument(
        {'code': 'INVALID_INPUT', 'message': error.message},
        format: _cliFormat));
    exitCode = 64;
  } on IOException catch (error) {
    stderr.writeln(encodeDocument({'code': 'IO_ERROR', 'message': '$error'},
        format: _cliFormat));
    exitCode = 1;
  }
}
