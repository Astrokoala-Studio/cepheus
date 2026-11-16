import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:isolate';
import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;
import 'parser.dart';
import 'cepignore.dart';
import 'query.dart';
import 'store.dart';

/// One explicitly selected project. Source files are the only persistent state.
/// Full discovery/hash reconciliation runs on demand; only changed files parse.
class ModelRuntime {
  ModelRuntime(this.root, {this.sourcePrefix = '', ModelStore? store})
    : store = store ?? ModelStore();
  final String root, sourcePrefix;
  final ModelStore store;

  /// Rules from `<root>/.cepignore`; a missing or unreadable file ignores
  /// nothing beyond the built-in directory names.
  CepIgnore _loadIgnore() {
    final file = File(p.join(root, '.cepignore'));
    try {
      if (!file.existsSync()) return CepIgnore.empty;
      return CepIgnore.parse(file.readAsStringSync());
    } on FileSystemException {
      return CepIgnore.empty;
    }
  }

  /// Knowledge sources live in `<root>/cepheus` when that directory exists and
  /// otherwise in the project root. Discovery never leaves this subtree, so
  /// status and queries only ever touch the knowledge directory.
  Directory _sourceDirectory() {
    final knowledge = Directory(p.join(root, 'cepheus'));
    return knowledge.existsSync() ? knowledge : Directory(root);
  }

  Json refresh() {
    final changes = <String, String?>{}, errors = <Json>[];
    final source = _sourceDirectory();
    final seen = <String>{}, queue = <Directory>[source];
    final watch = Stopwatch()..start();
    var entries = 0, files = 0, bytes = 0, complete = true;
    final ignore = _loadIgnore();
    final physicalRoot = source.resolveSymbolicLinksSync();
    try {
      while (queue.isNotEmpty) {
        final directory = queue.removeLast();
        // Resolve again before listing: nested links are never followed.
        if (!p.equals(directory.path, source.path) &&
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
        for (final entry in directory.listSync(followLinks: false)) {
          if (++entries > 100000 || watch.elapsedMilliseconds > 10000)
            throw ModelError(
              'MODEL_BUDGET_EXCEEDED',
              'Project discovery budget exceeded.',
            );
          if (entry is Directory) {
            final relative = p
                .relative(entry.path, from: root)
                .split(p.separator)
                .join('/');
            final builtin = const {
              '.git',
              '.dart_tool',
              'node_modules',
            }.contains(p.basename(entry.path));
            if (!builtin && !ignore.ignores(relative, isDirectory: true))
              queue.add(entry);
            continue;
          }
          if (entry is! File || !entry.path.endsWith('.cep')) continue;
          final relative = p
              .relative(entry.path, from: root)
              .split(p.separator)
              .join('/');
          if (ignore.ignores(relative, isDirectory: false)) continue;
          final name = sourcePrefix.isEmpty
              ? relative
              : '$sourcePrefix/$relative';
          seen.add(name);
          if (++files > 4096)
            throw ModelError(
              'MODEL_BUDGET_EXCEEDED',
              'Project exceeds 4096 model files.',
            );
          try {
            final resolved = entry.resolveSymbolicLinksSync();
            if (!p.isWithin(physicalRoot, resolved))
              throw ModelError('SOURCE_SCOPE', 'File escaped project root.', {
                'path': name,
              });
            final before = entry.statSync();
            bytes += before.size;
            if (before.size > 1024 * 1024 || bytes > store.maxSourceBytes)
              throw ModelError(
                'MODEL_BUDGET_EXCEEDED',
                'Source size budget exceeded.',
                {'path': name},
              );
            // A bounded read remains safe if the file grows after stat.
            final handle = entry.openSync();
            late List<int> data;
            try {
              data = handle.readSync(1024 * 1024 + 1);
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
              changes[name] = utf8.decode(data);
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
    return store.apply(changes, readErrors: errors);
  }

  Json run(String method, Json input) {
    try {
      refresh();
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
    return ModelQuery(store).run(method, input);
  }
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
          _port =
              await ready.first.timeout(const Duration(seconds: 10))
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
        if (runtime?.root != root || runtime?.sourcePrefix != project)
          runtime = ModelRuntime(root, sourcePrefix: project);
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
