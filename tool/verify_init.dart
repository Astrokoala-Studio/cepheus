import 'dart:io';
import 'dart:convert';

import 'package:cepheus/cepheus.dart';
import 'package:cepheus/src/bundled_assets.dart';
import 'package:cepheus/src/info_card.dart';
import 'package:path/path.dart' as p;

import 'verify.dart' show check, expectError;
import 'verify_watch.dart' show until;

Future<void> main(List<String> args) async {
  final repo = File.fromUri(Platform.script).parent.parent;
  final temporary = await Directory.systemTemp.createTemp('cepheus-init-');
  final project = Directory(p.join(temporary.path, 'demo'));
  final executable =
      args.isEmpty ? Platform.resolvedExecutable : p.absolute(args.single);
  final prefix = args.isEmpty
      ? ['run', p.join(repo.path, 'bin', 'cepheus.dart')]
      : <String>[];
  final runtimes = <ModelRuntime>[];
  File file(String relative) => File(p.join(project.path, relative));
  void write(String relative, String text) {
    final target = file(relative);
    target.parent.createSync(recursive: true);
    target.writeAsStringSync(text, flush: true);
  }

  try {
    final result = await Process.run(
        executable, [...prefix, 'init', '--root', project.path, '--json']);
    check(result.exitCode == 0,
        'CLI init creates a nonexistent project: ${result.stderr}');
    check(
        jsonDecode(result.stdout)['created'].length ==
            bundledSkillAssets.length + 2,
        'Scaffold contains facts, ignore rules and the complete skill package');
    final host = ProjectHost(project), runtime = host.runtime();
    runtimes.add(runtime);
    check(
        host.status()['recordCount'] == 2 && host.status()['sourceCount'] == 1,
        'The generated facts compile');
    final pack = Directory(p.join(
        project.path, '.agents', 'skills', 'cepheus', 'templates', 'views'));
    final templateHost = ProjectHost(pack);
    runtimes.add(templateHost.runtime());
    final templates = pack
        .listSync()
        .whereType<File>()
        .where((entry) => entry.path.endsWith('.cepv'));
    check(templates.length == 10, 'All ten reusable templates are installed');
    final service = PresentationService(templateHost);
    for (final template in templates) {
      final scene =
          service.scene(p.basename(template.path), requireFresh: true);
      final data = (scene['datasets'] as Map).values.single;
      check(data['rows'].length == 5,
          'Installed template binds all sample work items: ${template.path}');
    }
    write('unrelated.cep', 'invalid source outside knowledge directory');
    write('cards.cepv', 'InfoCard 人物\n  unknown: invalid\n');
    write('outside/deep/invalid.cep',
        'invalid source outside knowledge directory');
    check(
        host.status()['indexState'] == 'ready' &&
            host.status()['sourceCount'] == 1,
        'Discovery does not scan unrelated root or sibling sources');

    const view = '''ViewModel 示例
  presentation: flow
  nodes:
    type: 人物
  summary: 简介
  layout:
    positions:
      张三:
        x: 12
        y: 34
''';
    write('cepheus/示例.cepv', view);
    write(
        'cepheus/cards.cepv', 'InfoCard 人物\n  summary: 简介\n  details: [语言]\n');
    final scene = PresentationService(host).scene('cepheus/示例.cepv');
    check(
        scene['datasets']['nodes']['rows'].length == 2 &&
            scene['views'][0]['moduleUrl'] == '/cepheus/views/flow.js',
        'A project ViewModel executes runtime queries and chooses a bundled renderer');
    check(
        InfoCardService(host).scene('张三')['views'][0]['options']
                ['summaryField'] ==
            '简介',
        'Automatic type defaults share the dedicated discovery scope');
    final originalFact = file('cepheus/示例.cep').readAsStringSync();
    final ignore = file('.cepignore').readAsStringSync();
    // An older project put the whole skill in `agents/skills`; init and
    // upgrade have to move it under `.agents/skills` so harnesses that scan
    // dotted project roots discover it.
    final installed =
        Directory(p.join(project.path, '.agents', 'skills', 'cepheus'));
    check(installed.existsSync(), 'Init installed the skill under .agents');
    final legacyDir =
        Directory(p.join(project.path, 'agents', 'skills', 'cepheus'));
    legacyDir.parent.createSync(recursive: true);
    installed.renameSync(legacyDir.path);
    write('agents/skills/cepheus/SKILL.md',
        'Old incompatible presentation instructions');
    write('agents/skills/cepheus/references/presentations.md',
        'Stale query-only format');
    final skipped = runInit(temporary, project: 'demo');
    check(
        skipped['created'].isEmpty &&
            file('.agents/skills/cepheus/SKILL.md')
                .readAsStringSync()
                .startsWith('Old') &&
            !Directory(p.join(project.path, 'agents', 'skills', 'cepheus'))
                .existsSync(),
        'Repeated init preserves existing authored files and migrates the dot-less skill directory');
    final upgraded = await Process.run(executable, [
      ...prefix,
      'upgrade',
      '--root',
      temporary.path,
      '--project',
      'demo',
      '--json'
    ]);
    check(
        upgraded.exitCode == 0 &&
            jsonDecode(upgraded.stdout)['state'] == 'updated',
        'CLI upgrade replaces the old skill and its reference documents');
    for (final entry in bundledSkillAssets.entries) {
      check(
          file('.agents/skills/cepheus/${entry.key}').readAsStringSync() ==
              entry.value,
          'Every installed skill file matches the canonical portable package');
    }
    check(!Directory(p.join(project.path, 'agents')).existsSync(),
        'Upgraded projects carry no stale dot-less skill directory');
    check(
        file('cepheus/示例.cep').readAsStringSync() == originalFact &&
            file('cepheus/示例.cepv').readAsStringSync() == view &&
            file('.cepignore').readAsStringSync() == ignore,
        'Skill upgrade preserves model facts, saved node positions and ignore rules');
    check(runUpgrade(project)['state'] == 'unchanged', 'Upgrade is idempotent');
    final validated = await Process.run(executable, [
      ...prefix,
      'validate',
      '--root',
      project.path,
      '--viewmodel',
      'cepheus/示例.cepv',
      '--json'
    ]);
    check(validated.exitCode == 0 && jsonDecode(validated.stdout)['ok'] == true,
        'CLI validates the executable ViewModel instead of the removed spec dialect');
    check(host.status()['recordCount'] == 2,
        'ViewModel and InfoCard declarations never enter the fact model');

    await runtime.startWatching();
    write('cepheus/new/extra.cep', '人物 王五\n  简介: 新增人物\n');
    await until(() => runtime.store.record('entity:王五') != null,
        'native watcher includes new files in the knowledge directory');
    write('.cepignore', '$ignore\n/cepheus/new/\n');
    await until(() => runtime.store.record('entity:王五') == null,
        'root ignore changes still govern the knowledge directory');
    final refreshes = runtime.watchStatus['backgroundRefreshes'];
    write('unrelated.cep', 'another invalid unrelated source');
    await Future<void>.delayed(const Duration(milliseconds: 350));
    check(runtime.watchStatus['backgroundRefreshes'] == refreshes,
        'Out-of-scope file edits do not trigger compilation');
    write('.cepignore', ignore);
    await until(() => runtime.store.record('entity:王五') != null,
        'removing the ignore rule restores knowledge sources');

    final alternate = Directory(p.join(temporary.path, 'alternate'))
      ..createSync();
    Directory(p.join(alternate.path, '.agents')).createSync();
    runInit(alternate);
    check(
        File(p.join(alternate.path,
                    '.agents/skills/cepheus/references/presentations.md'))
                .existsSync() &&
            !Directory(p.join(alternate.path, 'agents')).existsSync(),
        'Init follows an existing .agents skill convention');
    final legacy = Directory(p.join(temporary.path, 'legacy'))..createSync();
    File(p.join(legacy.path, 'root.cep')).writeAsStringSync('Thing Existing\n');
    final legacyRuntime = ModelRuntime(legacy.path);
    runtimes.add(legacyRuntime);
    await legacyRuntime.startWatching();
    check(legacyRuntime.store.record('entity:Existing') != null,
        'Projects without cepheus/ retain their existing source layout');
    final dedicated = Directory(p.join(legacy.path, 'cepheus'))..createSync();
    File(p.join(dedicated.path, 'new.cep'))
        .writeAsStringSync('Thing Dedicated\n');
    await until(
        () =>
            legacyRuntime.store.record('entity:Dedicated') != null &&
            legacyRuntime.store.record('entity:Existing') == null,
        'creating the knowledge directory changes watcher discovery scope');
    File(p.join(dedicated.path, 'new.cep')).deleteSync();
    dedicated.deleteSync();
    await until(() => legacyRuntime.store.record('entity:Existing') != null,
        'removing the knowledge directory restores the legacy layout');
    expectError(
        'PROJECT_SCOPE', () => runInit(temporary, project: '../escape'));
    expectError(
        'PROJECT_SCOPE', () => runUpgrade(temporary, project: '../escape'));
    stdout.writeln(
        'Init/upgrade verification: OK (canonical skill, executable CEPV, discovery scope, native watch, migration)');
  } finally {
    for (final runtime in runtimes) await runtime.stopWatching();
    check(
        p.isWithin(Directory.systemTemp.absolute.path, temporary.absolute.path),
        'Temporary cleanup scope');
    await temporary.delete(recursive: true);
  }
}
