import 'dart:async';
import 'dart:io';
import 'dart:isolate';
import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;
import 'parser.dart';
import 'discovery.dart';
import 'query.dart';
import 'store.dart';
import 'ignore.dart';
import 'create.dart';
import 'update.dart';

/// One explicitly selected project. Source files are the only persistent state.
/// On-demand reconciliation plus scoped native watchers for resident hosts.
class ModelRuntime {
  ModelRuntime(this.root, {this.sourcePrefix = '', ModelStore? store})
      : store = store ?? ModelStore();
  final String root, sourcePrefix;
  final ModelStore store;
  final _watchers = <String, StreamSubscription<FileSystemEvent>>{};
  final _watchRules = <String, List<CepIgnoreRule>>{};
  final _watchRetry = <String, DateTime>{};
  Timer? _debounce, _reconcile;
  // Sources already read and validated at this exact size and modification
  // time. Reconciliation stats every file anyway, so unchanged sources never
  // need to be read, decoded or hashed again.
  final _verified = <String, _SourceStamp>{};
  bool _watching = false;
  // Set when a reported change has not been compiled yet. While watchers are
  // live and nothing is pending, a request reads the published model instead of
  // re-stating every source.
  bool _dirty = true;
  bool _reconciling = false;
  int _watchGeneration = 0, _events = 0, _backgroundRefreshes = 0;
  int? _lastBackgroundRevision;
  String? _watchError, _lastTrigger;
  static const watchDebounce = Duration(milliseconds: 150);
  static const reconcileInterval = Duration(seconds: 5);

  Json get watchStatus => {
        'enabled': _watching,
        'directories': _watchers.length,
        'events': _events,
        'backgroundRefreshes': _backgroundRefreshes,
        'pending': _debounce != null,
        'dirty': _dirty,
        if (_lastBackgroundRevision != null)
          'lastRevision': _lastBackgroundRevision,
        if (_lastTrigger != null) 'lastTrigger': _lastTrigger,
        if (_watchError != null) 'error': _watchError,
      };

  Future<void> startWatching() async {
    if (_watching) return;
    _watching = true;
    final generation = ++_watchGeneration;
    _backgroundRefresh('startup');
    _reconcile = Timer.periodic(reconcileInterval, (_) => _reconcileTick());
    // Native subscriptions may be registered asynchronously. Reconcile once
    // more after yielding so creation during startup cannot fall into a gap.
    await Future<void>.delayed(Duration.zero);
    if (_watching && generation == _watchGeneration)
      _backgroundRefresh('startup');
  }

  Future<void> stopWatching() async {
    _watching = false;
    _watchGeneration++;
    _debounce?.cancel();
    _debounce = null;
    _reconcile?.cancel();
    _reconcile = null;
    final subscriptions = _watchers.values.toList();
    _watchers.clear();
    _watchRules.clear();
    _watchRetry.clear();
    await Future.wait(
        subscriptions.map((subscription) => subscription.cancel()));
  }

  void _scheduleRefresh() {
    if (!_watching) return;
    _debounce?.cancel();
    _debounce = Timer(watchDebounce, () {
      _debounce = null;
      _backgroundRefresh('fileEvent');
    });
  }

  /// Drops cached read fingerprints for a changed path or its subtree.
  void _invalidate(String path) {
    // Whatever invalidated the fingerprint also means the published model may
    // no longer match the files, so the next query has to compile again.
    _dirty = true;
    if (_verified.isEmpty) return;
    final relative =
        p.relative(p.absolute(path), from: root).split(p.separator).join('/');
    _verified.removeWhere((name, _) =>
        relative == '.' ||
        name == relative ||
        name.endsWith('/$relative') ||
        name.contains('/$relative/'));
  }

  void _backgroundRefresh(String trigger) {
    if (!_watching) return;
    _lastTrigger = trigger;
    _backgroundRefreshes++;
    refresh();
    _lastBackgroundRevision = store.status()['revision'] as int?;
  }

  /// Scheduled backstop for file events the watcher may have missed. Stats run
  /// on the file I/O thread pool, so a check never blocks a query behind a
  /// synchronous scan of the whole project. A degraded watcher cannot be
  /// trusted, so it falls back to a full scan.
  Future<void> _reconcileTick() async {
    if (!_watching || _reconciling) return;
    _reconciling = true;
    try {
      final changed = _watchError != null || await _sourcesChanged();
      if (!_watching) return;
      if (changed) _backgroundRefresh('reconcile');
    } finally {
      _reconciling = false;
    }
  }

  Future<bool> _sourcesChanged() async {
    // Snapshot: a query-triggered refresh may compile while the stats run.
    final entries = [..._verified.entries];
    if (entries.isEmpty) return true;
    for (final entry in entries) {
      final name = entry.key, stamp = entry.value;
      final relative =
          sourcePrefix.isNotEmpty && name.startsWith('$sourcePrefix/')
              ? name.substring(sourcePrefix.length + 1)
              : name;
      try {
        final stat = await File(p.join(root, relative)).stat();
        if (stat.size != stamp.size ||
            !stat.modified.isAtSameMomentAs(stamp.modified)) return true;
      } on FileSystemException {
        return true;
      }
    }
    return false;
  }

  void _watchDirectory(Directory directory) {
    if (!_watching || _watchers.containsKey(directory.path)) return;
    if (_watchRetry[directory.path]?.isAfter(DateTime.now()) == true) return;
    if (_watchers.length >= 4096) {
      _watchError =
          'Native watch directory limit reached; using reconciliation for remaining directories.';
      _invalidate(directory.path);
      return;
    }
    if (!FileSystemEntity.isWatchSupported) {
      _watchError = 'Native watch unavailable; using reconciliation.';
      _invalidate(directory.path);
      return;
    }
    late StreamSubscription<FileSystemEvent> subscription;
    void stopped([Object? error]) {
      if (!identical(_watchers[directory.path], subscription)) return;
      _watchers.remove(directory.path);
      if (error != null) {
        _watchError = 'Native watch interrupted; retrying on reconciliation.';
        _watchRetry[directory.path] = DateTime.now().add(reconcileInterval);
      }
      // Without live events this subtree must be re-read on every refresh.
      _invalidate(directory.path);
      unawaited(subscription.cancel());
      _scheduleRefresh();
    }

    try {
      subscription = directory.watch().listen((event) {
        bool relevant(String path) {
          final absolute = p.absolute(path), project = p.absolute(root);
          if (!p.equals(project, absolute) && !p.isWithin(project, absolute))
            return false;
          if (p.equals(absolute, p.join(project, '.cepignore'))) return true;
          final knowledge = p.join(project, 'cepheus');
          if (Directory(knowledge).existsSync() &&
              !p.equals(absolute, knowledge) &&
              !p.isWithin(knowledge, absolute)) return false;
          if (p.basename(path) == '.cepignore') return true;
          final isDirectory = event.isDirectory ||
              _watchers.containsKey(path) ||
              FileSystemEntity.typeSync(path, followLinks: false) ==
                  FileSystemEntityType.directory;
          if (CepIgnore(root).excludes(
              isDirectory ? Directory(path) : File(path),
              _watchRules[directory.path] ?? const [],
              directory: isDirectory)) return false;
          return isDirectory || path.endsWith('.cep');
        }

        if (relevant(event.path) ||
            event is FileSystemMoveEvent &&
                event.destination != null &&
                relevant(event.destination!)) {
          _events++;
          // A reported change is authoritative even when a filesystem keeps
          // coarse modification timestamps; forget the stat fingerprint.
          _invalidate(event.path);
          if (event is FileSystemMoveEvent && event.destination != null)
            _invalidate(event.destination!);
          _scheduleRefresh();
        }
      }, onError: (Object error) => stopped(error), onDone: stopped);
      _watchers[directory.path] = subscription;
    } on FileSystemException {
      _watchError =
          'Cannot watch a project directory; retrying on reconciliation.';
      _watchRetry[directory.path] = DateTime.now().add(reconcileInterval);
      _invalidate(directory.path);
    }
  }

  Json refresh() {
    final changes = <String, String?>{}, errors = <Json>[];
    final seen = <String>{}, queue = <(Directory, List<CepIgnoreRule>)>[];
    final ignore = CepIgnore(root);
    final directories = <String>{};
    final watch = Stopwatch()..start();
    var entries = 0, files = 0, bytes = 0, complete = true;
    try {
      final physicalRoot = Directory(root).resolveSymbolicLinksSync();
      final project = Directory(root), source = knowledgeDirectory(project);
      if (p.equals(source.path, root)) {
        queue.add((project, const []));
      } else {
        final rules = ignore.load(project);
        directories.add(root);
        _watchDirectory(project);
        if (_watching) _watchRules[root] = rules;
        if (!ignore.excludes(source, rules, directory: true)) {
          queue.add((source, rules));
        }
      }
      while (queue.isNotEmpty) {
        final (directory, inheritedRules) = queue.removeLast();
        // Resolve again before listing: nested links are never followed.
        if (!p.equals(directory.path, root) &&
            FileSystemEntity.typeSync(directory.path, followLinks: false) ==
                FileSystemEntityType.link) {
          throw ModelError(
            'SOURCE_CHANGED',
            'A directory changed during discovery.',
          );
        }
        final resolvedDirectory = directory.resolveSymbolicLinksSync();
        if (!p.equals(physicalRoot, resolvedDirectory) &&
            !p.isWithin(physicalRoot, resolvedDirectory))
          throw ModelError('SOURCE_SCOPE', 'Directory escaped project root.');
        directories.add(directory.path);
        _watchDirectory(directory);
        final rules = ignore.load(directory, inheritedRules);
        if (_watching) _watchRules[directory.path] = rules;
        for (final entry in directory.listSync(followLinks: false)) {
          if (++entries > 100000 || watch.elapsedMilliseconds > 10000)
            throw ModelError(
              'MODEL_BUDGET_EXCEEDED',
              'Project discovery budget exceeded.',
            );
          if (entry is Directory) {
            if (!ignore.excludes(entry, rules, directory: true))
              queue.add((entry, rules));
            continue;
          }
          if (entry is! File || !entry.path.endsWith('.cep')) continue;
          if (ignore.excludes(entry, rules, directory: false)) continue;
          final relative =
              p.relative(entry.path, from: root).split(p.separator).join('/');
          final name =
              sourcePrefix.isEmpty ? relative : '$sourcePrefix/$relative';
          seen.add(name);
          if (++files > 4096)
            throw ModelError(
              'MODEL_BUDGET_EXCEEDED',
              'Project exceeds 4096 model files.',
            );
          try {
            final before = entry.statSync();
            bytes += before.size;
            if (before.size > 1024 * 1024 || bytes > store.maxSourceBytes)
              throw ModelError(
                'MODEL_BUDGET_EXCEEDED',
                'Source size budget exceeded.',
                {'path': name},
              );
            // An unchanged file was already read, scope-checked and hashed in
            // an earlier refresh; stat alone proves nothing else changed. Trust
            // it only while watchers report changes, which invalidate the
            // fingerprint even on filesystems with coarse timestamps.
            final stamp = _verified[name];
            if (_watching &&
                stamp != null &&
                stamp.size == before.size &&
                stamp.modified.isAtSameMomentAs(before.modified) &&
                store.knownHash(name) == stamp.hash) continue;
            final resolved = entry.resolveSymbolicLinksSync();
            if (!p.isWithin(physicalRoot, resolved))
              throw ModelError('SOURCE_SCOPE', 'File escaped project root.', {
                'path': name,
              });
            // A bounded read remains safe if the file grows after stat. The
            // bound is the stat size plus one byte to detect growth, so a scan
            // does not allocate a megabyte per source.
            final handle = entry.openSync();
            late List<int> data;
            try {
              data = handle.readSync(before.size + 1);
            } finally {
              handle.closeSync();
            }
            final after = entry.statSync();
            if (data.length > 1024 * 1024 ||
                before.size != after.size ||
                before.modified != after.modified ||
                entry.resolveSymbolicLinksSync() != resolved)
              throw ModelError(
                'SOURCE_CHANGED',
                'Source changed while reading.',
                {'path': name},
              );
            final hash = sha256.convert(data).toString();
            if (store.knownHash(name) != hash)
              changes[name] = decodeModelSource(data);
            _verified[name] = _SourceStamp(before.size, before.modified, hash);
          } on ModelError catch (e) {
            errors.add(e.toJson());
          } on FileSystemException {
            errors.add({
              'code': 'SOURCE_READ_FAILED',
              'message': 'Cannot read source.',
              'path': name,
            });
          } on FormatException {
            errors.add({
              'code': 'SOURCE_ENCODING',
              'message': 'Source must be UTF-8.',
              'path': name,
            });
          }
          if (bytes > store.maxSourceBytes)
            throw ModelError(
              'MODEL_BUDGET_EXCEEDED',
              'Project source size budget exceeded.',
            );
        }
      }
    } on ModelError catch (e) {
      errors.add(e.toJson());
      complete = false;
    } on FileSystemException {
      errors.add({
        'code': 'SOURCE_READ_FAILED',
        'message': 'Cannot discover project sources.',
      });
      complete = false;
    }
    if (complete)
      for (final name in store.knownSources().keys) {
        if (!seen.contains(name)) changes[name] = null;
      }
    _verified.removeWhere((name, _) => !seen.contains(name));
    if (_watching) {
      for (final path in _watchers.keys
          .where((path) =>
              complete && !directories.contains(path) ||
              FileSystemEntity.typeSync(path, followLinks: false) !=
                  FileSystemEntityType.directory)
          .toList()) {
        unawaited(_watchers.remove(path)!.cancel());
        _watchRules.remove(path);
        _watchRetry.remove(path);
      }
      if (complete && _watchers.length == directories.length)
        _watchError = null;
    }
    final published = store.apply(changes, readErrors: errors);
    // Discovery reached the end of the tree, so nothing reported before this
    // scan is still outstanding.
    if (complete) _dirty = false;
    return published;
  }

  Json run(String method, Json input) {
    if (method == 'model_update')
      return ModelEditor(root, store, refresh, sourcePrefix: sourcePrefix)
          .update(input);
    if (method == 'model_create')
      return ModelCreator(root, store, refresh, sourcePrefix: sourcePrefix)
          .create(input);
    try {
      // Requests read the published model. Live watchers report every change
      // and reconciliation covers what they miss, so scanning the whole project
      // per request only re-proves that nothing changed. Without watchers, or
      // after a reported change, the scan still runs before the query.
      if (!_watching || _dirty || input['requireFresh'] == true) refresh();
    } on FileSystemException {
      store.apply(
        {},
        readErrors: [
          {
            'code': 'SOURCE_READ_FAILED',
            'message': 'Project root is unavailable.',
          },
        ],
      );
    }
    final result = ModelQuery(store).run(method, input);
    if (method == 'model_status') result['watcher'] = watchStatus;
    return result;
  }
}

/// Size and modification time of a source file whose bytes were already read,
/// scope-checked and hashed. Any difference forces a fresh read.
class _SourceStamp {
  const _SourceStamp(this.size, this.modified, this.hash);
  final int size;
  final DateTime modified;
  final String hash;
}

/// Lazy worker, one resident project, idle eviction, bounded pending requests.
/// The caller authorizes and resolves the whole project before every request.
class ModelWorker {
  Isolate? _isolate;
  SendPort? _port;
  Future<void> _queue = Future.value();
  Timer? _idle;
  int _pending = 0;
  bool _closed = false;
  Future<Json> call(String root, String project, String method, Json input) {
    if (_closed)
      return Future.error(ModelError('MODEL_UNAVAILABLE', 'Worker is closed.'));
    if (_pending >= 16)
      return Future.error(
        ModelError('MODEL_BUSY', 'Too many queued model requests.'),
      );
    _pending++;
    _idle?.cancel();
    final result = _queue.then((_) async {
      if (_closed) throw ModelError('MODEL_UNAVAILABLE', 'Worker is closed.');
      if (_port == null) {
        final ready = ReceivePort();
        try {
          _isolate = await Isolate.spawn(_serve, ready.sendPort);
          _port = await ready.first.timeout(const Duration(seconds: 10))
              as SendPort;
        } catch (_) {
          _evict();
          rethrow;
        } finally {
          ready.close();
        }
      }
      final reply = ReceivePort();
      try {
        _port!.send([reply.sendPort, root, project, method, input]);
        final response =
            await reply.first.timeout(const Duration(seconds: 30)) as Json;
        if (response['error'] is Map) {
          final error = response['error'] as Map;
          final details = Map<String, dynamic>.from(error)
            ..remove('code')
            ..remove('message');
          throw ModelError(
            error['code'] as String,
            error['message'] as String,
            details,
          );
        }
        return response['result'] as Json;
      } on TimeoutException {
        _evict();
        throw ModelError('MODEL_TIMEOUT', 'Worker timed out and was released.');
      } finally {
        reply.close();
      }
    });
    _queue = result
        .then<void>((_) {}, onError: (Object _, StackTrace __) {})
        .whenComplete(() {
      _pending--;
      if (_pending == 0 && !_closed)
        _idle = Timer(const Duration(minutes: 1), _evict);
    });
    return result;
  }

  void _evict() {
    _isolate?.kill(priority: Isolate.immediate);
    _isolate = null;
    _port = null;
  }

  Future<void> close() async {
    _closed = true;
    _idle?.cancel();
    await _queue;
    _evict();
  }

  static void _serve(SendPort ready) {
    final requests = ReceivePort();
    ready.send(requests.sendPort);
    ModelRuntime? runtime;
    requests.listen((dynamic raw) {
      final request = raw as List, reply = request[0] as SendPort;
      try {
        final root = request[1] as String, project = request[2] as String;
        if (runtime?.root != root || runtime?.sourcePrefix != project) {
          final previous = runtime;
          runtime = ModelRuntime(root, sourcePrefix: project);
          if (previous != null) unawaited(previous.stopWatching());
          unawaited(runtime!.startWatching());
        }
        reply.send({
          'result': runtime!.run(request[3] as String, request[4] as Json),
        });
      } on ModelError catch (e) {
        reply.send({'error': e.toJson()});
      } catch (_) {
        reply.send({
          'error': {
            'code': 'MODEL_INTERNAL',
            'message': 'Model operation failed.',
          },
        });
      }
    });
  }
}
