import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:cepheus/src/web_assets.g.dart';
import 'package:path/path.dart' as p;

void check(bool value, String message) {
  if (!value) throw StateError(message);
}

final _pubspecVersionField = RegExp(r'^version:\s*(\S+)\s*$', multiLine: true);

/// Guards against the constant in `lib/src/version.dart` drifting from
/// `pubspec.yaml`, which would make `cepheus --version` lie.
void checkVersionMatchesPubspec() {
  final pubspec = File('pubspec.yaml');
  check(pubspec.existsSync(), 'run the smoke check from the repository root');
  final declared =
      _pubspecVersionField.firstMatch(pubspec.readAsStringSync())?.group(1);
  check(
    declared == cepheusVersion,
    'pubspec version $declared != cepheusVersion $cepheusVersion',
  );
}

/// `serve` carries the presentation shell inside the executable, so a stale
/// bundle means the shipped page no longer matches `web/`. Catch that here
/// instead of discovering it on a running server.
void checkWebAssetsBundled() {
  final directory = Directory('web');
  check(directory.existsSync(), 'web/ is missing');
  final files = directory.listSync(recursive: true).whereType<File>();
  check(files.isNotEmpty, 'web/ has no files');
  for (final file in files) {
    final key = '/${p.split(p.relative(file.path, from: directory.path)).join('/')}';
    final bundled = webAssetBytes(key);
    check(
      bundled != null,
      'web asset not bundled: $key (run dart run tool/bundle_web.dart)',
    );
    final onDisk = file.readAsBytesSync();
    final sameLength = bundled!.length == onDisk.length;
    final sameBytes = sameLength &&
        Iterable<int>.generate(onDisk.length)
            .every((index) => bundled[index] == onDisk[index]);
    check(
      sameBytes,
      'bundled copy of $key is stale (run dart run tool/bundle_web.dart)',
    );
  }
}

/// Pattern table for `.cepignore`: directory-only rules, unanchored names,
/// anchored paths and `**` prefixes.
void checkIgnorePatterns() {
  final ignore = CepIgnore.parse('''
# comment

drafts/
*.bak.cep
~*
sub/*.tmp
**/cache/
''');
  check(ignore.ignores('drafts', isDirectory: true), 'directory rule');
  check(
    !ignore.ignores('drafts', isDirectory: false),
    'a trailing slash must not match files',
  );
  check(
    ignore.ignores('a/drafts', isDirectory: true),
    'a rule without a slash matches at any depth',
  );
  check(ignore.ignores('a.bak.cep', isDirectory: false), 'basename glob');
  check(
    !ignore.ignores('a.cep', isDirectory: false),
    'a basename glob must not overreach',
  );
  check(ignore.ignores('~笔记.cep', isDirectory: false), 'prefix pattern');
  check(ignore.ignores('sub/x.tmp', isDirectory: false), 'anchored rule');
  check(
    !ignore.ignores('deep/sub/x.tmp', isDirectory: false),
    'an anchored rule must not float to deeper paths',
  );
  check(ignore.ignores('a/cache', isDirectory: true), 'double star prefix');
  check(
    ignore.ignores('cache', isDirectory: true),
    'a ** prefix may match zero segments',
  );
}

/// `cepheus init` scaffolds a project: skill under `agents/`, `.cepignore` at
/// the root, and a starter source that compiles cleanly. Ignored directories
/// must drop out of discovery entirely.
void checkInitScaffold() {
  final temp = Directory.systemTemp.createTempSync('cepheus_init_');
  try {
    final init = runInit(temp, project: 'demo');
    check((init['created'] as List).isNotEmpty, 'init should create files');

    final project = Directory(p.join(temp.path, 'demo'));
    final skill = File(
      p.join(project.path, 'agents', 'skills', 'cepheus', 'SKILL.md'),
    );
    check(skill.existsSync(), 'skill must be written under agents/');
    check(
      skill.readAsStringSync().contains('name: cepheus'),
      'skill needs front matter',
    );
    check(
      !File(p.join(project.path, 'SKILL.md')).existsSync(),
      'skill must not sit in the project root',
    );
    check(
      File(p.join(project.path, '.cepignore')).existsSync(),
      '.cepignore should sit at the project root',
    );
    check(
      File(p.join(project.path, 'cepheus', '示例.cep')).existsSync(),
      'starter source belongs in the cepheus/ knowledge directory',
    );
    check(
      !File(p.join(project.path, '示例.cep')).existsSync(),
      'init must not drop sources at the project root',
    );

    final host = ProjectHost(project, defaultProject: '');
    final status = host.status(project: '');
    check(
      status['indexState'] == 'ready',
      'starter source should parse: ${status['diagnostics']}',
    );
    check((status['sourceCount'] as int) == 1, 'starter should be one source');

    // Sources outside cepheus/ are out of scope: discovery stays inside the
    // knowledge directory.
    File(
      p.join(project.path, '漏网.cep'),
    ).writeAsStringSync('人物 漏网\n');
    final scoped = host.status(project: '');
    check(
      (scoped['sourceCount'] as int) == 1,
      'a root-level .cep outside cepheus/ must not be compiled',
    );

    // A broken file inside an ignored directory must not reach the compiler.
    final drafts = Directory(p.join(project.path, 'cepheus', 'drafts'))
      ..createSync(recursive: true);
    File(
      p.join(drafts.path, '坏.cep'),
    ).writeAsStringSync('这不是合法声明\n  缩进也错\n');
    final ignored = host.status(project: '');
    check(
        ignored['indexState'] == 'ready', 'ignored directory must be skipped');
    check(
      (ignored['sourceCount'] as int) == 1,
      'ignored sources must not be counted',
    );

    final rerun = runInit(temp, project: 'demo');
    check(
      (rerun['skipped'] as List).length == 3,
      'existing files should be preserved without --force',
    );

    // Repositories that already keep skills under `.agents` must get the skill
    // there, not in a second `agents/` directory.
    final alt = Directory(p.join(temp.path, 'alt'))..createSync();
    Directory(p.join(alt.path, '.agents')).createSync();
    final altInit = runInit(alt);
    check(
      File(
        p.join(alt.path, '.agents', 'skills', 'cepheus', 'SKILL.md'),
      ).existsSync(),
      'the .agents convention must be honored',
    );
    check(
      !Directory(p.join(alt.path, 'agents')).existsSync(),
      'init must not create a competing agents directory',
    );
    check(
      (altInit['created'] as List).contains('.agents/skills/cepheus/SKILL.md'),
      'created list should report the .agents path',
    );
  } finally {
    temp.deleteSync(recursive: true);
  }
}

Future<void> main() async {
  final root = Directory('examples');
  final host = ProjectHost(root, defaultProject: '三国');

  checkVersionMatchesPubspec();
  checkIgnorePatterns();
  checkInitScaffold();
  checkWebAssetsBundled();

  final status = host.status(project: '三国');
  check(status['indexState'] == 'ready', 'model should be ready');
  check((status['recordCount'] as int) >= 10, 'expected example records');

  final objects = host.query({
    'from': 'objects',
    'type': '人物',
    'select': [r'$id', r'$type'],
  }, project: '三国');
  check((objects['rows'] as List).length == 4, 'expected four characters');

  final schema = host.describe(
    'schema',
    project: '三国',
    type: '人物',
  );
  check((schema['totalRecords'] as int) == 4, 'schema denominator');

  final neighbors = host.neighbors(['刘备'], project: '三国');
  check(neighbors['revision'] != null, 'neighbor result revision');

  stdout.writeln(
    'Cepheus smoke: OK (v$cepheusVersion, ${status['recordCount']} records)',
  );
}
