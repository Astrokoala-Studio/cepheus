import 'dart:convert';
import 'dart:io';

import 'core/parser.dart';
import 'init.dart';
import 'project_host.dart';
import 'mcp_server.dart';
import 'presentation_server.dart';
import 'version.dart';

const _usage = '''
Cepheus — a programming language for knowledge

Usage:
  cepheus init     [--root DIR] [--project NAME] [--force]
  cepheus upgrade  [--root DIR] [--project NAME]   refresh the agent skill only
  cepheus status   [--root DIR] [--project NAME]
  cepheus query    --query JSON|@FILE [--root DIR] [--project NAME]
  cepheus describe --section types|properties|schema [--type TYPE] [--root DIR] [--project NAME]
  cepheus neighbors --ids ID1,ID2 [--depth N] [--root DIR] [--project NAME]
  cepheus serve    [--root DIR] [--project NAME] [--port 8787]
  cepheus mcp      [--root DIR] [--project NAME]
  cepheus version  (print the runtime version)

Options:
  --root     Authorized project root (default: current directory)
  --project  Project below root, or an absolute path inside root
  --port     Presentation web server port (default: 8787)
  --json     Compact JSON output
  --force    Rewrite files that `init` would otherwise skip
''';

class CliFailure implements Exception {
  CliFailure(this.message);
  final String message;
  @override
  String toString() => message;
}

Map<String, String> parseFlags(List<String> args) {
  final flags = <String, String>{};
  for (var index = 0; index < args.length; index += 1) {
    final arg = args[index];
    if (!arg.startsWith('--')) throw CliFailure('Unexpected argument: $arg');
    final equals = arg.indexOf('=');
    if (equals > 0) {
      flags[arg.substring(2, equals)] = arg.substring(equals + 1);
      continue;
    }
    final key = arg.substring(2);
    if (index + 1 >= args.length || args[index + 1].startsWith('--')) {
      flags[key] = 'true';
      continue;
    }
    flags[key] = args[index + 1];
    index += 1;
  }
  return flags;
}

ProjectHost hostFor(Map<String, String> flags) {
  final root = Directory(flags['root'] ?? Directory.current.path);
  if (!root.existsSync()) throw CliFailure('Root does not exist: ${root.path}');
  return ProjectHost(root, defaultProject: flags['project']);
}

void printJson(Object? value, {bool compact = false}) {
  final encoder = compact
      ? const JsonEncoder()
      : const JsonEncoder.withIndent('  ');
  stdout.writeln(encoder.convert(value));
}

Future<void> runCli(List<String> args) async {
  if (args.isEmpty || args.first == 'help' || args.first == '--help') {
    stdout.write(_usage);
    return;
  }
  if (args.first == '--version' || args.first == 'version') {
    stdout.writeln('cepheus $cepheusVersion');
    return;
  }
  final command = args.first;
  final flags = parseFlags(args.skip(1).toList());
  final compact = flags['json'] == 'true';

  if (command == 'init') {
    printJson(
      runInit(
        Directory(flags['root'] ?? Directory.current.path),
        project: flags['project'],
        force: flags['force'] == 'true',
      ),
      compact: compact,
    );
    return;
  }

  if (command == 'upgrade') {
    printJson(
      runUpgrade(
        Directory(flags['root'] ?? Directory.current.path),
        project: flags['project'],
      ),
      compact: compact,
    );
    return;
  }

  final host = hostFor(flags);

  switch (command) {
    case 'status':
      printJson(host.status(project: flags['project']), compact: compact);
    case 'query':
      final raw = flags['query'];
      if (raw == null) throw CliFailure('Missing --query.');
      final text = raw.startsWith('@')
          ? File(raw.substring(1)).readAsStringSync()
          : raw;
      final query = jsonDecode(text);
      if (query is! Map) throw CliFailure('--query must be a JSON object.');
      printJson(
        host.query(
          Map<String, dynamic>.from(query),
          project: flags['project'],
        ),
        compact: compact,
      );
    case 'describe':
      final section = flags['section'] ?? 'types';
      if (!['types', 'properties', 'schema'].contains(section)) {
        throw CliFailure('Invalid --section: $section');
      }
      printJson(
        host.describe(
          section,
          project: flags['project'],
          type: flags['type'],
        ),
        compact: compact,
      );
    case 'neighbors':
      final ids = flags['ids']?.split(',').map((id) => id.trim()).toList();
      if (ids == null || ids.isEmpty || ids.any((id) => id.isEmpty)) {
        throw CliFailure('Missing --ids.');
      }
      printJson(
        host.neighbors(
          ids,
          project: flags['project'],
          depth: int.tryParse(flags['depth'] ?? '1') ?? 1,
        ),
        compact: compact,
      );
    case 'serve':
      final port = int.tryParse(flags['port'] ?? '8787') ?? 8787;
      final server = PresentationServer(host, port: port);
      await server.start();
      stdout.writeln(
        'Cepheus presentation server listening on ${server.url} (shell: ${server.shellSource})',
      );
      await Future<void>.delayed(const Duration(days: 3650));
    case 'mcp':
      await McpServer(host).serve();
    default:
      throw CliFailure('Unknown command: $command\n\n$_usage');
  }
}

/// Entry point with error mapping: usage errors exit 64, model errors exit 1
/// and print their JSON payload on stderr.
Future<void> runMain(List<String> args) async {
  try {
    await runCli(args);
  } on CliFailure catch (error) {
    stderr.writeln(error.message);
    exitCode = 64;
  } on ModelError catch (error) {
    stderr.writeln(jsonEncode(error.toJson()));
    exitCode = 1;
  }
}
