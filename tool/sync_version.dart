import 'dart:io';

/// Keeps `lib/src/version.dart` in sync with the `version:` field in `pubspec.yaml`.
///
/// Run from the repository root:
///
///     dart run tool/sync_version.dart           # rewrite the constant
///     dart run tool/sync_version.dart --check   # verify only, exit 1 on drift
///
/// The compiled CLI embeds the constant, so a stale constant means
/// `cepheus --version` reports the wrong number after a rebuild.
void main(List<String> args) {
  final checkOnly = args.contains('--check');
  final pubspec = File('pubspec.yaml');
  final target = File('lib/src/version.dart');
  if (!pubspec.existsSync() || !target.existsSync()) {
    stderr.writeln('Run this from the cepheus repository root.');
    exitCode = 1;
    return;
  }

  final version = _pubspecVersion(pubspec);
  final current = _currentVersion(target);
  if (current == version) {
    stdout.writeln('version.dart is in sync ($version)');
    return;
  }
  if (checkOnly) {
    stderr.writeln(
      'version drift: pubspec.yaml says $version, version.dart says $current',
    );
    exitCode = 1;
    return;
  }
  target.writeAsStringSync(_render(version));
  stdout.writeln('version.dart updated: $current -> $version');
}

final _versionField = RegExp(r'^version:\s*(\S+)\s*$', multiLine: true);
final _versionConstant = RegExp(r"cepheusVersion\s*=\s*'([^']*)'");

String _pubspecVersion(File pubspec) {
  final match = _versionField.firstMatch(pubspec.readAsStringSync());
  if (match == null) {
    throw StateError('pubspec.yaml has no top-level version field');
  }
  return match.group(1)!;
}

String _currentVersion(File target) {
  final match = _versionConstant.firstMatch(target.readAsStringSync());
  if (match == null) {
    throw StateError('${target.path} has no cepheusVersion constant');
  }
  return match.group(1)!;
}

String _render(String version) {
  final lines = <String>[
    '/// Version reported by the Cepheus CLI (`cepheus --version`).',
    '///',
    '/// This constant is generated from `pubspec.yaml` by `tool/sync_version.dart`;',
    '/// edit the pubspec and re-run that script instead of changing the literal here.',
    '/// `tool/smoke.dart` fails when the two drift apart.',
    "const cepheusVersion = '$version';",
    '',
  ];
  return lines.join('\n');
}
