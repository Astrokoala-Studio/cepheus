import 'dart:io';
import 'dart:convert';

import 'package:crypto/crypto.dart';

Future<void> main() async {
  final root = File.fromUri(Platform.script).parent.parent.path;
  final manifest = File('$root/web/views/compiled/build.json');
  if (!manifest.existsSync()) {
    stderr.writeln(
        'Build the component views first: npm ci --prefix ui; npm run build --prefix ui');
    exitCode = 1;
    return;
  }
  final metadata = jsonDecode(await manifest.readAsString()) as Map;
  for (final section in ['sources', 'files']) {
    final directory =
        section == 'sources' ? '$root/ui' : '$root/web/views/compiled';
    for (final entry in (metadata[section] as Map).entries) {
      final file = File('$directory/${entry.key}');
      if (!file.existsSync() ||
          sha256
                  .convert(utf8.encode(
                      (await file.readAsString()).replaceAll('\r\n', '\n')))
                  .toString() !=
              entry.value) {
        stderr.writeln(
            'Component assets are out of date (${entry.key}). Run: npm ci --prefix ui; npm run build --prefix ui');
        exitCode = 1;
        return;
      }
    }
  }
  for (final arguments in [
    ['run', 'tool/sync_version.dart', '--check'],
    ['run', 'tool/bundle.dart'],
    [
      'compile',
      'exe',
      'bin/cepheus.dart',
      '-o',
      Platform.isWindows ? 'dist/cepheus.exe' : 'dist/cepheus'
    ],
  ]) {
    await Directory('$root/dist').create(recursive: true);
    final result = await Process.start(Platform.resolvedExecutable, arguments,
        workingDirectory: root, mode: ProcessStartMode.inheritStdio);
    final code = await result.exitCode;
    if (code != 0) {
      exitCode = code;
      return;
    }
  }
}
