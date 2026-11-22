import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:path/path.dart' as p;

void check(bool value, String message) {
  if (!value) throw StateError(message);
}

void expectError(String code, void Function() action) {
  try {
    action();
  } on ModelError catch (error) {
    check(error.code == code, 'Expected $code, got ${error.code}');
    return;
  }
  throw StateError('Expected $code');
}

Future<void> copyDirectory(Directory source, Directory target) async {
  await target.create(recursive: true);
  for (final entry in source.listSync(followLinks: false)) {
    if (entry is Directory) {
      await copyDirectory(
          entry, Directory(p.join(target.path, p.basename(entry.path))));
    } else if (entry is File) {
      await entry.copy(p.join(target.path, p.basename(entry.path)));
    }
  }
}

class Rpc {
  Rpc(this.process)
      : lines = StreamIterator(process.stdout
            .transform(utf8.decoder)
            .transform(const LineSplitter())) {
    errors = process.stderr.transform(utf8.decoder).join();
  }
  final Process process;
  final StreamIterator<String> lines;
  late final Future<String> errors;
  int id = 0;
  Future<Json> call(String method, [Json params = const {}]) async {
    process.stdin.writeln(jsonEncode(
        {'jsonrpc': '2.0', 'id': ++id, 'method': method, 'params': params}));
    check(await lines.moveNext().timeout(const Duration(seconds: 15)),
        'MCP response ended');
    final response = jsonDecode(lines.current) as Json;
    check(response['id'] == id, 'MCP response ID');
    return response;
  }

  Future<Json> tool(String name, [Json arguments = const {}]) async {
    final response = await call('tools/call', {
      'name': name,
      'arguments': {'format': 'json', ...arguments}
    });
    check(response['error'] == null, 'MCP protocol error: $response');
    final result = response['result'] as Map;
    check(result['isError'] == false, 'MCP tool error: $response');
    return jsonDecode(result['content'][0]['text'] as String) as Json;
  }

  Future<void> close() async {
    await process.stdin.close();
    try {
      check(await process.exitCode.timeout(const Duration(seconds: 5)) == 0,
          'MCP exit');
    } on TimeoutException {
      process.kill();
      rethrow;
    }
    await lines.cancel();
    check((await errors).contains('Cepheus MCP server'), 'MCP logs on stderr');
  }
}

Future<void> main(List<String> args) async {
  final repo = File.fromUri(Platform.script).parent.parent;
  final temp = await Directory.systemTemp.createTemp('cepheus verification ');
  final project = Directory(p.join(temp.path, '知识 project'));
  await copyDirectory(Directory(p.join(repo.path, 'examples', '三国')), project);
  final executable =
      args.isEmpty ? Platform.resolvedExecutable : p.absolute(args.single);
  final prefix = args.isEmpty
      ? ['run', p.join(repo.path, 'bin', 'cepheus.dart')]
      : <String>[];
  Future<ProcessResult> cli(List<String> command) =>
      Process.run(executable, [...prefix, ...command],
          workingDirectory: temp.path);
  final host = ProjectHost(project);
  final presentations = PresentationService(host);
  const document = 'overview.presentation.html';
  try {
    check(host.status()['recordCount'] == 10, 'Default project is root itself');
    final other = Directory(p.join(temp.path, 'other'))..createSync();
    File(p.join(other.path, 'facts.cep')).writeAsStringSync('Thing Other\n');
    final multi = ProjectHost(temp, defaultProject: p.basename(project.path));
    check(multi.run('model_status', {'project': 'other'})['recordCount'] == 1,
        'Input project selects its own runtime');
    expectError('PROJECT_SCOPE', () => multi.projectDirectory('../outside'));
    expectError('ASSET_SCOPE',
        () => PresentationDocument.load(project, '../outside.html'));

    final scene = presentations.scene(document);
    check(scene['datasets']['characters']['rows'].length == 4,
        'HTML scene people');
    check(scene['datasets']['relations']['rows'].length == 4,
        'HTML scene directed edges');
    check(scene['datasets']['groups']['rows'].length == 1,
        'Groups stay separate');
    check(scene['views'][0]['moduleUrl'].endsWith('/views/summary.view.js'),
        'Project-owned module URL');
    for (final result in (scene['datasets'] as Map).values) {
      check(
          result['session'] == scene['model']['session'] &&
              result['revision'] == scene['model']['revision'],
          'One publication for every scene dataset');
    }
    final html = File(p.join(project.path, document)),
        originalHtml = html.readAsStringSync();
    final scattered = File(p.join(project.path, 'notes', 'explanation.html'));
    scattered.parent.createSync();
    scattered.writeAsStringSync(originalHtml.replaceFirst(
        'views/summary.view.js', '../views/summary.view.js'));
    check(
        presentations
                .scene('notes/explanation.html')['datasets']['characters']
                    ['rows']
                .length ==
            4,
        'Scattered HTML files compose runtime data without registration');
    html.writeAsStringSync(
        '$originalHtml\n<!-- <script type="application/cepheus+json">{}</script> -->');
    check(
        presentations
                .scene(document)['datasets']['characters']['rows']
                .length ==
            4,
        'Commented examples are not live specs');
    html.writeAsStringSync(originalHtml.replaceFirst(
        'type="application/cepheus+json"',
        'data-type="application/cepheus+json"'));
    expectError('INVALID_PRESENTATION', () => presentations.scene(document));
    html.writeAsStringSync(originalHtml);
    html.writeAsStringSync(originalHtml.replaceFirst(
        '"nodes":"objects"', '"nodes":"not-declared"'));
    expectError('INVALID_PRESENTATION', () => presentations.scene(document));
    html.writeAsStringSync(
        originalHtml.replaceFirst('"version":1', '"version":2'));
    expectError('INVALID_PRESENTATION', () => presentations.scene(document));
    html.writeAsStringSync(
        originalHtml.replaceFirst('views/summary.view.js', '../outside.js'));
    expectError('ASSET_SCOPE', () => presentations.scene(document));
    html.writeAsStringSync(originalHtml + '\n<!-- presentation edit -->');
    final revised = presentations.scene(document);
    check(
        revised['presentation']['revision'] !=
            scene['presentation']['revision'],
        'HTML revision changes');
    check(revised['model']['revision'] == scene['model']['revision'],
        'HTML edits do not mutate the model');
    html.writeAsStringSync(originalHtml);

    final broken = File(p.join(project.path, 'broken.cep'));
    broken.writeAsStringSync('Thing Missing\n  target: @DoesNotExist\n');
    final stale = presentations.scene(document);
    check(
        stale['model']['stale'] == true &&
            stale['model']['revision'] == scene['model']['revision'],
        'Invalid edits retain the last scene publication');
    expectError('MODEL_NOT_CURRENT',
        () => presentations.scene(document, requireFresh: true));
    broken.deleteSync();
    check(presentations.scene(document)['model']['stale'] == false,
        'Recovery after source repair');

    final status = await cli(['status', '--root', project.path, '--json']);
    check(
        status.exitCode == 0 &&
            jsonDecode(status.stdout as String)['recordCount'] == 10,
        'CLI from another cwd');
    final invalidOption =
        await cli(['status', '--root', project.path, '--typo', 'value']);
    check(
        invalidOption.exitCode == 64 &&
            !(invalidOption.stderr as String).contains('Unhandled exception'),
        'CLI usage failures handled');
    broken.writeAsStringSync('this is invalid syntax\n');
    check((await cli(['validate', '--root', project.path])).exitCode == 1,
        'Validation reports invalid source with nonzero exit');
    broken.deleteSync();
    final exported = p.join(temp.path, 'exported-skill');
    final skill = await cli(['skill', '--output', exported, '--json']);
    check(
        skill.exitCode == 0 &&
            File(p.join(exported, 'references', 'presentations.md'))
                .existsSync(),
        'Portable skill export');

    final rpc = Rpc(await Process.start(
        executable, [...prefix, 'mcp', '--root', project.path],
        workingDirectory: temp.path));
    try {
      check(
          (await rpc.call('initialize'))['result']['serverInfo']['name'] ==
              'cepheus',
          'MCP initialize');
      final tools = (await rpc.call('tools/list'))['result']['tools'] as List;
      check(tools.length == 9,
          'MCP model, create, update, scene and guide tools');
      final noArguments =
          await rpc.call('tools/call', {'name': 'cepheus_status'});
      check(noArguments['result']['isError'] == false,
          'MCP permits omitted optional arguments');
      check(
          (await rpc.tool('cepheus_guide', {'topic': 'presentations'}))['text']
              .contains(
                  'quick communication, information exchange and alignment'),
          'Authoring context over MCP');
      final q = {
        'from': 'objects',
        'select': [r'$id']
      };
      final first = await rpc.tool('cepheus_query', {'query': q, 'limit': 2});
      check(first['truncated'] == true && first['nextCursor'] != null,
          'MCP first page');
      final second = await rpc.tool('cepheus_query',
          {'query': q, 'limit': 2, 'cursor': first['nextCursor']});
      check(
          first['session'] == second['session'] &&
              first['rows'][0][0] != second['rows'][0][0],
          'Resident MCP cursor continuation');
      check(
          (await rpc.tool('cepheus_scene', {'presentation': document}))[
                      'datasets']['characters']['rows']
                  .length ==
              4,
          'MCP evaluates HTML scene');
    } finally {
      await rpc.close();
    }

    final server = PresentationServer(host, port: 0, presentation: document);
    final client = HttpClient();
    Future<(int, String)> get(String path) async {
      final request = await client.getUrl(Uri.parse(server.url).resolve(path));
      final response = await request.close();
      return (response.statusCode, await utf8.decoder.bind(response).join());
    }

    try {
      await server.start().timeout(const Duration(seconds: 5));
      final page = await get('/');
      check(page.$1 == 200 && page.$2.contains('People,'),
          'HTML presentation root redirect');
      check(
          (await get('/cepheus/client.js'))
              .$2
              .contains('export async function connect'),
          'Embedded SDK without cwd assets');
      check((await get('/cepheus/views/graph.js')).$1 == 200,
          'Built-in module delivery');
      check((await get('/p/Lg/views/summary.view.js')).$1 == 200,
          'Custom view delivery');
      check((await get('/p/Lg/notes/explanation.html')).$1 == 200,
          'Scattered presentation HTML is directly accessible');
      final catalog = jsonDecode((await get('/api/presentations')).$2);
      check(
          (await get('/presentations')).$1 == 404 &&
              (await get('/presentations.html')).$1 == 404 &&
              catalog['ok'] == true &&
              catalog['count'] == 0 &&
              catalog['projectPath'] == '.',
          'The home catalog indexes ViewModels without a static directory page');
      check((await get('/p/Lg/人物.cep')).$1 == 400,
          'Model source is not a browser asset');
      check((await get('/api/query')).$1 == 405, 'HTTP method handling');
      final response = await get('/api/scene?presentation=$document');
      check(
          response.$1 == 200 &&
              jsonDecode(response.$2)['scene']['datasets']['characters']['rows']
                      .length ==
                  4,
          'HTTP scene endpoint');
      final graph = jsonDecode((await get('/api/graph')).$2);
      check(graph['groups'].length == 1 && graph['edges'].length == 4,
          'Legacy graph preserves groups and directed edges');
      final post = await client.postUrl(Uri.parse('${server.url}api/query'));
      post.write('{invalid');
      check(
          (await post.close()).statusCode == 400, 'Malformed JSON returns 400');
    } finally {
      client.close(force: true);
      await server.close();
    }
    stdout.writeln(
        'Cepheus verification: OK (scope, scenes, revision recovery, CLI, MCP, HTTP, skill export)');
  } finally {
    check(p.isWithin(Directory.systemTemp.absolute.path, temp.absolute.path),
        'Temporary cleanup scope');
    await temp.delete(recursive: true);
  }
}
