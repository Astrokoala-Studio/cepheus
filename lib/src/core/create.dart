import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import '../codec.dart';
import 'parser.dart';
import 'schema.dart';
import 'store.dart';
import 'unicode.dart';

/// Creates one object in an existing category. The category set is closed:
/// a create never declares a new type. Fields are open, but paths already
/// observed on the category keep their value kinds through [ModelContract].
/// The declaration is appended to an existing discovered source, never to an
/// ignored or undiscovered file.
class ModelCreator {
  ModelCreator(this.root, this.store, this.refresh, {this.sourcePrefix = ''});
  final String root, sourcePrefix;
  final ModelStore store;
  final Json Function() refresh;

  Json create(Json input) {
    const allowed = [
      'project',
      'type',
      'id',
      'set',
      'source',
      'expectedSourceHash',
      'atRevision',
      'preview',
    ];
    if (input.keys.any((key) => !allowed.contains(key))) {
      invalid('Unknown create parameter.');
    }
    if (input['preview'] != null && input['preview'] is! bool) {
      invalid('preview must be boolean.');
    }
    if (input['atRevision'] != null && input['atRevision'] is! int) {
      invalid('atRevision must be an integer.');
    }
    final preview = input['preview'] == true;
    final expected = input['expectedSourceHash'];
    if (expected != null &&
        (expected is! String ||
            !RegExp(r'^[a-f0-9]{64}$').hasMatch(expected))) {
      invalid('expectedSourceHash must be a SHA-256 hex digest.');
    }
    final type = _identifier(input['type'], 'type');
    final id = _identifier(input['id'], 'id');
    final props = _fields(input['set'] ?? const <String, dynamic>{});
    String? requested;
    final sourcePath = input['source'];
    if (sourcePath != null) {
      if (sourcePath is! String ||
          sourcePath.isEmpty ||
          p.isAbsolute(sourcePath) ||
          !sourcePath.endsWith('.cep')) {
        invalid('source must be a relative .cep path.');
      }
      requested = sourcePath.replaceAll('\\', '/');
    }
    final physical = Directory(root).resolveSymbolicLinksSync();
    final lock = File(p.join(physical, '.cepheus-update.lock'));
    final kind = FileSystemEntity.typeSync(lock.path, followLinks: false);
    if (kind != FileSystemEntityType.notFound &&
        kind != FileSystemEntityType.file) {
      throw ModelError(
          'CREATE_SCOPE', 'Create lock must be a regular project file.');
    }
    RandomAccessFile? handle;
    var locked = false;
    try {
      handle = lock.openSync(mode: FileMode.append);
      if (FileSystemEntity.typeSync(lock.path, followLinks: false) !=
          FileSystemEntityType.file) {
        throw ModelError('CREATE_SCOPE', 'Create lock changed while opening.');
      }
      try {
        handle.lockSync(FileLock.exclusive);
        locked = true;
      } on FileSystemException {
        throw ModelError('UPDATE_BUSY', 'Another write is in progress.');
      }
      refresh();
      final state = store.status();
      if (state['stale'] == true || state['indexState'] != 'ready') {
        throw ModelError(
            'MODEL_NOT_CURRENT',
            'Repair source errors before creating.',
            {'diagnostics': state['diagnostics']});
      }
      if (input['atRevision'] != null &&
          input['atRevision'] != store.revision) {
        throw ModelError('REVISION_CHANGED', 'Model revision changed.');
      }
      final typeKeys = store.byType[type];
      if (typeKeys == null || typeKeys.isEmpty) {
        throw ModelError('TYPE_NOT_FOUND', 'Category $type does not exist.', {
          'type': type,
          'types': (store.byType.keys.toList()..sort()).take(50).toList(),
        });
      }
      final existing = store.record(entityKey(id));
      if (existing != null) {
        throw ModelError('RECORD_EXISTS',
            'A definition with this identity already exists.', {
          'id': id,
          'kind': existing['kind'],
          if (existing['type'] != null) 'type': existing['type'],
        });
      }
      ModelContract(store).checkObject(type, props);
      final source = requested ?? _preferredSource(type);
      if (!store.knownSources().containsKey(source)) {
        throw ModelError('CREATE_SOURCE',
            'Source is not a discovered project file.', {'source': source});
      }
      final file = _file(physical, source);
      final originalBytes = _read(file);
      final sourceHash = sha256.convert(originalBytes).toString();
      if (expected != null && expected != sourceHash) {
        throw ModelError(
            'SOURCE_CHANGED',
            'Source changed; read or preview it again.',
            {'source': source, 'sourceHash': sourceHash});
      }
      final original = decodeModelSource(originalBytes);
      final newline = original.contains('\r\n') ? '\r\n' : '\n';
      if (original.replaceAll(newline, '').contains(RegExp(r'[\r\n]'))) {
        throw ModelError(
            'CREATE_NEWLINES', 'Source needs uniform LF or CRLF line endings.');
      }
      final parser = ModelParser(source, original, sourceHash);
      parser.parse();
      final unit = parser.unit ?? '  ';
      final declaration = _declaration(type, id, props, unit);
      final next = _append(original, declaration.replaceAll('\n', newline),
          newline: newline);
      final nextHash = sha256.convert(utf8.encode(next)).toString();
      final declarationOffset =
          next.lastIndexOf(declaration.replaceAll('\n', newline));
      final declarationLine = '\n'
              .allMatches(next.substring(
                  0, declarationOffset < 0 ? 0 : declarationOffset))
              .length +
          1;
      final snapshot = store.knownSources();
      final candidate = store.fork();
      final candidateStatus = candidate.apply({source: next});
      if (candidateStatus['stale'] == true ||
          candidateStatus['indexState'] != 'ready') {
        throw ModelError(
            'CREATE_INVALID',
            'Create would make the model invalid.',
            {'diagnostics': candidateStatus['diagnostics']});
      }
      final result = <String, dynamic>{
        'ok': true,
        'preview': preview,
        'changed': true,
        'type': type,
        'id': id,
        'source': source,
        'declarationLine': declarationLine,
        'declaration': declaration,
        'sourceHash': sourceHash,
        'nextSourceHash': nextHash,
        'session': store.session,
        'revision': store.revision,
      };
      if (preview) return result;
      refresh();
      if (store.status()['stale'] == true ||
          canonical(snapshot) != canonical(store.knownSources()) ||
          sha256.convert(_read(file)).toString() != sourceHash) {
        throw ModelError(
            'SOURCE_CHANGED', 'Project changed while preparing the create.');
      }
      final temporary = file.parent.createTempSync('.cepheus-write-');
      final staged = File(p.join(temporary.path, 'source.tmp'));
      try {
        staged.writeAsBytesSync(utf8.encode(next), flush: true);
        if (sha256.convert(_read(file)).toString() != sourceHash) {
          throw ModelError(
              'SOURCE_CHANGED', 'Source changed before replacement.');
        }
        staged.renameSync(file.path);
      } finally {
        if (p.isWithin(physical, temporary.resolveSymbolicLinksSync())) {
          temporary.deleteSync(recursive: true);
        }
      }
      final published = refresh();
      return {
        ...result,
        'previousSourceHash': sourceHash,
        'sourceHash': nextHash,
        'revision': published['revision'],
        'stale': published['stale'],
        if (published['stale'] == true) 'diagnostics': published['diagnostics'],
      };
    } on FileSystemException catch (error) {
      throw ModelError('CREATE_IO', 'Cannot write the source file.',
          {'message': error.message});
    } finally {
      if (locked) handle?.unlockSync();
      handle?.closeSync();
    }
  }

  Never invalid(String message) => throw ModelError('INVALID_CREATE', message);

  String _identifier(dynamic raw, String name) {
    if (raw is! String) invalid('$name must be text.');
    final value = normalizeNfc(raw.trim());
    if (!validIdentifier(value)) invalid('$name must be a valid identifier.');
    return value;
  }

  Json _fields(dynamic raw) {
    if (raw is Map && raw.length == 1 && raw[r'$map'] is Map) {
      raw = raw[r'$map'];
    }
    if (raw is! Map || raw.keys.any((key) => key is! String || key.isEmpty)) {
      invalid('set must be a property mapping.');
    }
    final result = <String, dynamic>{};
    for (final entry in raw.entries) {
      final name = normalizeNfc(entry.key as String);
      if (result.containsKey(name))
        invalid('Duplicate normalized property name.');
      result[name] = entry.value;
    }
    if (result.length > 100) invalid('Create supports at most 100 fields.');
    return result;
  }

  String _preferredSource(String type) {
    final covered = <String, Set<String>>{};
    for (final key in store.byType[type] ?? const <String>{}) {
      final record = store.record(key)!;
      for (final origin in record['sources'] as List) {
        final path = origin['path'] as String;
        (covered[path] ??= {}).add(key);
      }
    }
    final entries = covered.entries.toList()
      ..sort((a, b) {
        final coverage = b.value.length.compareTo(a.value.length);
        return coverage != 0 ? coverage : a.key.compareTo(b.key);
      });
    if (entries.isEmpty) {
      throw ModelError('CREATE_SOURCE',
          'Category $type has no writable source.', {'type': type});
    }
    return entries.first.key;
  }

  String _declaration(String type, String id, Json props, String unit) {
    final header = '$type $id\n';
    if (props.isEmpty) return header;
    return '$header${encodeCepFields(props, unit: unit, level: 1, modelValues: true)}';
  }

  String _append(String original, String declaration,
      {required String newline}) {
    if (original.isEmpty) return declaration;
    var base = original;
    if (!base.endsWith(newline)) base += newline;
    if (!base.endsWith('$newline$newline')) base += newline;
    return '$base$declaration';
  }

  File _file(String physical, String source) {
    final prefix = sourcePrefix.isEmpty ? '' : '$sourcePrefix/';
    if (!source.startsWith(prefix)) {
      throw ModelError(
          'CREATE_SCOPE', 'Source is outside the selected project.');
    }
    final relative = source.substring(prefix.length);
    if (p.isAbsolute(relative) || !relative.endsWith('.cep')) {
      throw ModelError('CREATE_SCOPE', 'Expected a project .cep source.');
    }
    final target = p.normalize(p.join(physical, relative));
    if (!p.isWithin(physical, target)) {
      throw ModelError('CREATE_SCOPE', 'Source escaped the selected project.');
    }
    var current = physical;
    final segments = p.split(p.relative(target, from: physical));
    for (var n = 0; n < segments.length; n++) {
      current = p.join(current, segments[n]);
      final expected = n == segments.length - 1
          ? FileSystemEntityType.file
          : FileSystemEntityType.directory;
      if (FileSystemEntity.typeSync(current, followLinks: false) != expected) {
        throw ModelError('CREATE_SCOPE',
            'Source links and non-regular files cannot be created in.');
      }
    }
    return File(target);
  }

  List<int> _read(File file) {
    final handle = file.openSync();
    try {
      final bytes = handle.readSync(1024 * 1024 + 1);
      if (bytes.length > 1024 * 1024) {
        throw ModelError('SOURCE_TOO_LARGE', 'Source exceeds 1 MiB.');
      }
      return bytes;
    } finally {
      handle.closeSync();
    }
  }
}
