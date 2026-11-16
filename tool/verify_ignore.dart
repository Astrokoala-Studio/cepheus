import 'dart:convert';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:cepheus/src/core/ignore.dart';
import 'package:cepheus/src/info_card.dart';
import 'package:path/path.dart' as p;

import 'verify.dart' show check;

void write(Directory root, String path, String source) {
  final file = File(p.join(root.path, path));
  file.parent.createSync(recursive: true);
  file.writeAsStringSync(source);
}

Set<String> discovered(Directory root) {
  final policy = CepIgnore(root.path), files = <String>{};
  void visit(Directory dir, List<CepIgnoreRule> inherited) {
    final rules = policy.load(dir, inherited);
    for (final entry in dir.listSync(followLinks: false)) {
      if (entry is Directory) {
        if (!policy.excludes(entry, rules, directory: true))
          visit(entry, rules);
      } else if (entry is File &&
          entry.path.endsWith('.cep') &&
          !policy.excludes(entry, rules, directory: false)) {
        files.add(p
            .relative(entry.path, from: root.path)
            .split(p.separator)
            .join('/'));
      }
    }
  }

  visit(root, const []);
  return files;
}

Future<void> gitParity(Directory root) async {
  final git = await Process.run('git', ['init', '--quiet', root.path]);
  check(git.exitCode == 0, 'Git is required as an independent test oracle');
  const paths = [
    'alpha.cep',
    'keep.cep',
    'b.cep',
    '#hash.cep',
    '!bang.cep',
    'space name.cep',
    'a1.cep',
    'z9.cep',
    'A.cep',
    'x[ab].cep',
    'x[ab.cep',
    'x{a,b}.cep',
    '-.cep',
    '].cep',
    '_.cep',
    'c.cep',
    '汉中.cep',
    '三国演义/人物.cep',
    'examples/a.cep',
    'examples/keep.cep',
    'examples/deep/b.cep',
    'other/examples/a.cep',
    'other/a.cep',
    'other/keep.cep',
    'other/deep/alpha.cep',
    'a/b.cep',
    'a/x/b.cep',
    'a/x/y/b.cep',
    'a/x/y/c.cep',
    'dir.cep/child.cep',
    'folder/alpha.cep',
    'folder/deep/b.cep',
  ];
  for (final path in paths) write(root, path, 'Item placeholder');
  final patterns = <String>[
    '',
    '# comment\n',
    '*.cep',
    '/*.cep',
    '/examples/',
    'examples/',
    'examples',
    'dir.cep/',
    'alpha.cep/',
    'a/*.cep',
    '/a/*.cep',
    '**/alpha.cep',
    'a/**/b.cep',
    'a/**',
    '**/examples/**',
    'a/***/b.cep',
    'a**/b.cep',
    'a/*/b.cep',
    'a/?/b.cep',
    '[ab].cep',
    '[!a]*.cep',
    '[^a]*.cep',
    '[a-z][0-9].cep',
    r'[a\-c].cep',
    '[-a].cep',
    '[]a].cep',
    '[!]].cep',
    'x{a,b}.cep',
    '[[:upper:]].cep',
    '[[:alpha:]][[:digit:]].cep',
    '[[:punct:]]hash.cep',
    'x\\[ab].cep',
    r'\#hash.cep',
    r'\!bang.cep',
    'space\\ name.cep',
    '汉中.cep',
    '三国*/',
    '??.cep',
    '??????.cep',
    '*.cep\n!keep.cep',
    '*.cep\n!/keep.cep',
    '/examples/\n!/examples/keep.cep',
    '/examples/*\n!/examples/keep.cep',
    '*\n!examples/\n!examples/keep.cep',
    '/*.cep\n!alpha.cep\nalpha.cep',
    'alpha.cep   ',
    'alpha.cep\\',
    'x[ab.cep',
    'x[z-a].cep',
    '[[:bogus:]]*.cep',
  ];
  var comparisons = 0;
  for (final pattern in patterns) {
    write(root, '.cepignore', pattern);
    write(root, '.gitignore', pattern);
    final proc = await Process.start('git', [
      '-c',
      'core.excludesFile=',
      '-c',
      'core.ignoreCase=false',
      '-C',
      root.path,
      'check-ignore',
      '--no-index',
      '-z',
      '--stdin',
    ]);
    final stdoutFuture = proc.stdout.transform(utf8.decoder).join();
    final stderrFuture = proc.stderr.transform(utf8.decoder).join();
    proc.stdin.add(utf8.encode('${paths.join('\u0000')}\u0000'));
    await proc.stdin.close();
    final ignored =
        (await stdoutFuture).split('\u0000').where((v) => v.isNotEmpty).toSet();
    check(await proc.exitCode <= 1, 'Git oracle: ${await stderrFuture}');
    final actual = discovered(root);
    for (final path in paths) {
      check(actual.contains(path) == !ignored.contains(path),
          'Git parity failed for ${jsonEncode(pattern)} at $path');
      comparisons++;
    }
  }
  // Lower-level patterns override inherited rules, but not a pruned parent.
  write(root, '.cepignore', '*.cep\n!examples/\n');
  write(root, '.gitignore', '*.cep\n!examples/\n');
  write(root, 'examples/.cepignore', '!keep.cep\n/deep/\n');
  write(root, 'examples/.gitignore', '!keep.cep\n/deep/\n');
  check(
      discovered(root).contains('examples/keep.cep') &&
          !discovered(root).contains('examples/deep/b.cep'),
      'Nested overrides');
  stdout.writeln('Git wildmatch parity: $comparisons path/pattern comparisons');
}

void runtimeChecks(Directory root) {
  write(root, 'main.cep', 'Item Main\n  label: Main\n');
  write(root, 'examples/example.cep', 'Item Example\n  label: Example\n');
  write(root, 'examples/broken.cep', 'not valid : : :');
  write(root, 'examples/cards.cepv', 'InfoCard Item\n  label: wrong\n');
  write(root, 'cards.cepv', 'InfoCard Item\n  label: label\n');
  write(root, '.cepignore', '\ufeff# a comment\r\n/examples/\r\n');
  write(root, 'node_modules/invalid.cep', 'not valid');
  final host = ProjectHost(root), cards = InfoCardService(host);
  var state = host.status();
  check(
      state['sourceCount'] == 1 && state['recordCount'] == 1 && !state['stale'],
      'Excluded sources are never read or compiled (UTF-8 BOM/CRLF)');
  check(cards.scene('Main')['presentation']['title'] == 'Main',
      'Default InfoCard discovery applies the same ignore rules');
  final revision = state['revision'];
  File(p.join(root.path, 'examples/broken.cep')).deleteSync();
  write(root, '.cepignore', '');
  state = host.status();
  check(
      state['sourceCount'] == 2 &&
          state['recordCount'] == 2 &&
          state['revision'] != revision,
      'Ignore edits reinclude facts without restarting');
  write(root, 'examples/.cepignore', 'example.cep\ncards.cepv');
  state = host.status();
  check(state['recordCount'] == 1 && !state['stale'],
      'Nested ignores remove known sources');
  check(cards.scene('Main')['presentation']['title'] == 'Main',
      'Nested card exclusions');
  File(p.join(root.path, 'examples/.cepignore')).deleteSync();
  check(host.status()['recordCount'] == 2,
      'Deleted nested config reincludes sources');
  write(root, '.cepignore', '/examples/\n');
  check(host.status()['recordCount'] == 1, 'Root directory ignore is live');
  // Explicitly selecting a directory establishes its own root, like a new repo.
  final selected = ProjectHost(Directory(p.join(root.path, 'examples')));
  check(
      selected.status()['recordCount'] == 1 &&
          InfoCardService(selected).scene('Example')['info']['registered'],
      'Explicit roots do not inherit an ancestor .cepignore');

  final ignore = File(p.join(root.path, '.cepignore'));
  final validRevision = host.status()['revision'];
  ignore.writeAsBytesSync([0xff, 0xfe]);
  state = host.status();
  check(
      state['stale'] &&
          state['revision'] == validRevision &&
          state['recordCount'] == 1,
      'Unreadable rules retain the last valid publication');
  check(jsonEncode(state).contains('IGNORE_ENCODING'),
      'Invalid UTF-8 is diagnosed');
  ignore.writeAsStringSync('x' * 65537);
  check(jsonEncode(host.status()).contains('IGNORE_BUDGET_EXCEEDED'),
      'Bounded rule reads');
  ignore.deleteSync();
  Directory(ignore.path).createSync();
  check(
      jsonEncode(host.status()).contains('IGNORE_READ_FAILED') &&
          host.status()['recordCount'] == 1,
      'Invalid config type retains known sources');
  Directory(ignore.path).deleteSync();
  write(root, '.cepignore', '/examples/\n');
  check(!host.status()['stale'], 'Fixing config recovers without restarting');

  write(root, 'main.cep', 'Item Main\n  label: Main\n  related: @Example\n');
  write(root, '.cepignore', '');
  check(!host.status()['stale'], 'Valid cross-file reference baseline');
  write(root, '.cepignore', '/examples/');
  state = host.status();
  check(state['stale'] && state['recordCount'] == 2,
      'Ignoring a referenced fact preserves validation and the last good model');
  write(root, 'main.cep', 'Item Main\n  label: Main\n');
  check(!host.status()['stale'] && host.status()['recordCount'] == 1,
      'Repairing the remaining reference publishes the filtered model');
}

Future<void> main() async {
  final temporary = await Directory.systemTemp.createTemp('cepheus-ignore-');
  try {
    final oracle = Directory(p.join(temporary.path, 'oracle'))..createSync();
    final runtime = Directory(p.join(temporary.path, 'runtime'))..createSync();
    await gitParity(oracle);
    runtimeChecks(runtime);
    final repo = File.fromUri(Platform.script).parent.parent;
    final host = ProjectHost(repo), state = host.status();
    check(
        !state['stale'] &&
            state['sourceCount'] == 3 &&
            state['recordCount'] == 31,
        'Repository root loads only the Cepheus self-model, excluding examples');
    check(
        PresentationService(host)
                .scene('knowledge/cepheus/工作原理.cepv')['datasets']['nodes']
                    ['rows']
                .length ==
            8,
        'Self-model reuses the flow preset');
    check(InfoCardService(host).scene('ModelRuntime')['info']['registered'],
        'Self-model defaults load without example card registrations');
    final novel = host.status(project: 'examples/三国演义');
    check(
        !novel['stale'] &&
            novel['sourceCount'] == 137 &&
            novel['recordCount'] == 12970,
        'Explicit --project establishes the same ignore boundary as --root');
    stdout.writeln(
        'Ignore discovery, live edits, independent roots and cards verified');
  } finally {
    check(
        p.isWithin(Directory.systemTemp.absolute.path, temporary.absolute.path),
        'Cleanup stays within the temporary directory');
    await temporary.delete(recursive: true);
  }
}
