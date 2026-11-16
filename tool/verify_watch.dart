import 'dart:async';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:path/path.dart' as p;

import 'verify.dart' show check, Rpc;

Future<void> until(bool Function() predicate, String label,
    {Duration timeout = const Duration(seconds: 3)}) async {
  final clock = Stopwatch()..start();
  while (!predicate()) {
    if (clock.elapsed > timeout) throw StateError('Timed out: $label');
    await Future<void>.delayed(const Duration(milliseconds: 20));
  }
}

void write(Directory root, String path, String source) {
  final file = File(p.join(root.path, path));
  file.parent.createSync(recursive: true);
  file.writeAsStringSync(source, flush: true);
}

Json? record(ModelRuntime runtime, String id) =>
    runtime.store.record('entity:$id');

Future<void> main(List<String> args) async {
  final temporary = await Directory.systemTemp.createTemp('cepheus-watch-');
  final root = Directory(p.join(temporary.path, 'project'))..createSync();
  final runtime = ModelRuntime(root.path);
  try {
    await runtime.startWatching();
    check(
        runtime.store.status()['recordCount'] == 0 &&
            runtime.watchStatus['directories'] == 1,
        'Empty projects start watching before their first CEP file');
    write(root, 'first.cep', 'Thing First\n  value: 1\n');
    await until(
        () => record(runtime, 'First') != null, 'new CEP file without a query');
    check(
        runtime.watchStatus['events'] > 0 &&
            runtime.watchStatus['lastTrigger'] == 'fileEvent',
        'A native event compiled the new source before fallback polling');
    write(root, 'first.cep', 'Thing First\n  value: 2\n');
    await until(
        () => record(runtime, 'First')?['props']['value'] == 2, 'changed CEP');
    final good = runtime.store.revision;
    write(root, 'first.cep', 'Thing First\n  peer: @Missing\n');
    await until(
        () => runtime.store.status()['stale'], 'failed reference validation');
    check(
        runtime.store.revision == good &&
            record(runtime, 'First')?['props']['value'] == 2,
        'Invalid edits retain the last valid publication');
    write(root, 'nested/deep/target.cep', 'Thing Missing\n');
    await until(
        () =>
            !runtime.store.status()['stale'] &&
            record(runtime, 'Missing') != null,
        'a new directory and new CEP repair pending references');
    check(
        record(runtime, 'First')?['props']['peer'][r'$ref'] == 'Missing' &&
            runtime.watchStatus['directories'] == 3,
        'New directories get their own scoped subscriptions');
    final temporarySave = File(p.join(root.path, 'save.tmp'))
      ..writeAsStringSync('Thing First\n  value: 3\n');
    temporarySave.renameSync(p.join(root.path, 'first.cep'));
    await until(() => record(runtime, 'First')?['props']['value'] == 3,
        'atomic editor replacement');
    File(p.join(root.path, 'first.cep'))
        .renameSync(p.join(root.path, 'renamed.cep'));
    await until(
        () =>
            runtime.store.knownSources().containsKey('renamed.cep') &&
            !runtime.store.knownSources().containsKey('first.cep'),
        'renamed CEP source');
    File(p.join(root.path, 'nested/deep/target.cep')).deleteSync();
    await until(() => record(runtime, 'Missing') == null, 'deleted CEP source');
    write(root, '.cepignore', '/ignored/\n*.draft.cep\n');
    write(root, 'ignored/bad.cep', 'invalid ignored source');
    write(root, 'bad.draft.cep', 'invalid ignored source');
    await until(
        () => !runtime.watchStatus['pending'], 'ignore update debounce');
    await Future<void>.delayed(const Duration(milliseconds: 300));
    check(
        !runtime.store.status()['stale'] &&
            runtime.store.status()['sourceCount'] == 1,
        'Ignored files never compile');
    final count = runtime.watchStatus['backgroundRefreshes'];
    write(root, 'ignored/bad.cep', 'another invalid ignored source');
    write(root, 'bad.draft.cep', 'another invalid ignored source');
    await Future<void>.delayed(const Duration(milliseconds: 350));
    check(runtime.watchStatus['backgroundRefreshes'] == count,
        'Ignored content does not trigger compiler work');
    write(root, 'ignored/bad.cep', 'Thing Included\n');
    write(root, '.cepignore', '*.draft.cep\n');
    await until(() => record(runtime, 'Included') != null,
        'ignore edit re-includes a new source');
    write(root, 'ignored/next.cep', 'Thing Next\n');
    await until(() => record(runtime, 'Next') != null,
        're-included directories are watched');
    write(root, 'ignored/.cepignore', 'next.cep\n');
    await until(
        () => record(runtime, 'Next') == null, 'nested ignore rule changes');
    File(p.join(root.path, 'ignored/.cepignore')).deleteSync();
    await until(
        () => record(runtime, 'Next') != null, 'deleted ignore configuration');
    final ignoredDir = Directory(p.join(root.path, 'ignored'));
    check(
        p.isWithin(root.resolveSymbolicLinksSync(),
            ignoredDir.resolveSymbolicLinksSync()),
        'Scoped directory removal');
    ignoredDir.deleteSync(recursive: true);
    await until(
        () =>
            record(runtime, 'Included') == null &&
            record(runtime, 'Next') == null,
        'directory removal reconciles all children');
    final revision = runtime.store.revision;
    for (var n = 0; n < 8; n++)
      write(root, 'renamed.cep', 'Thing First\n  value: ${10 + n}\n');
    await until(() => record(runtime, 'First')?['props']['value'] == 17,
        'coalesced burst');
    check(runtime.store.revision == revision + 1,
        'A save burst produces one publication');
    final beforeRemoval = runtime.store.revision;
    check(
        p.isWithin(temporary.resolveSymbolicLinksSync(),
            root.resolveSymbolicLinksSync()),
        'Scoped project removal');
    root.deleteSync(recursive: true);
    await until(
        () => runtime.store.status()['stale'], 'unavailable project root',
        timeout: const Duration(seconds: 6));
    check(runtime.store.revision == beforeRemoval,
        'Unavailable roots retain the published model');
    root.createSync();
    write(root, 'restored.cep', 'Thing Restored\n');
    await until(
        () =>
            !runtime.store.status()['stale'] &&
            record(runtime, 'Restored') != null,
        'restored project root',
        timeout: const Duration(seconds: 6));
    write(root, 'after-restore.cep', 'Thing AfterRestore\n');
    await until(() => record(runtime, 'AfterRestore') != null,
        'native subscriptions recover after root recreation');
    await runtime.stopWatching();
    final stoppedRevision = runtime.store.revision;
    write(root, 'renamed.cep', 'Thing First\n  value: 20\n');
    await Future<void>.delayed(const Duration(milliseconds: 300));
    check(
        runtime.store.revision == stoppedRevision &&
            runtime.watchStatus['directories'] == 0,
        'Stop releases listeners and background timers');
    runtime.run('model_status', {});
    check(record(runtime, 'First')?['props']['value'] == 20,
        'Query-time reconciliation remains available');

    final host = ProjectHost(root),
        server = PresentationServer(ProjectHost(root), port: 0);
    final leaseA = await host.watch(), leaseB = await host.watch();
    await leaseA();
    check(host.runtime().watchStatus['enabled'],
        'One client cannot stop another client\'s watcher');
    await leaseB();
    check(!host.runtime().watchStatus['enabled'],
        'The last lease releases watchers');
    await server.start();
    try {
      final resident = server.host.runtime();
      write(root, 'server.cep', 'Thing ServerAdded\n');
      await until(() => record(resident, 'ServerAdded') != null,
          'HTTP host compiles without HTTP requests');
    } finally {
      await server.close();
    }
    check(!server.host.runtime().watchStatus['enabled'],
        'Server shutdown releases watches');
    await host.close();

    final repo = File.fromUri(Platform.script).parent.parent;
    final executable =
        args.isEmpty ? Platform.resolvedExecutable : p.absolute(args.single);
    final prefix = args.isEmpty
        ? ['run', p.join(repo.path, 'bin', 'cepheus.dart')]
        : <String>[];
    final rpc = Rpc(await Process.start(
        executable, [...prefix, 'mcp', '--root', root.path]));
    try {
      await rpc.call('initialize');
      final before = await rpc.tool('cepheus_status');
      check(before['watcher']['enabled'],
          'MCP automatically enables native watches');
      write(root, 'mcp.cep', 'Thing McpAdded\n');
      await Future<void>.delayed(const Duration(milliseconds: 500));
      final after = await rpc.tool('cepheus_status');
      check(
          after['revision'] > before['revision'] &&
              after['watcher']['lastRevision'] == after['revision'] &&
              after['watcher']['lastTrigger'] == 'fileEvent' &&
              after['watcher']['events'] > before['watcher']['events'],
          'Resident MCP compiled the source in the background before the next request');
    } finally {
      await rpc.close();
    }
    stdout.writeln(
        'Watch verification: OK (native create/change/delete/rename, new directories, ignored sources, invalid-edit recovery, coalescing, resident HTTP/MCP, fallback queries and cleanup)');
  } finally {
    await runtime.stopWatching();
    check(
        p.isWithin(Directory.systemTemp.resolveSymbolicLinksSync(),
            temporary.resolveSymbolicLinksSync()),
        'Scoped cleanup');
    await temporary.delete(recursive: true);
  }
}
