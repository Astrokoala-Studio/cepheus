import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import '../codec.dart';
import 'parser.dart';
import 'schema.dart';
import 'store.dart';
import 'unicode.dart';

/// One source-owned definition per update. Validation happens in an isolated
/// store, and cooperating CLI/MCP processes serialize writes with a project lock.
class ModelEditor {
  ModelEditor(this.root, this.store, this.refresh, {this.sourcePrefix = ''});
  final String root, sourcePrefix;
  final ModelStore store;
  final Json Function() refresh;

  Json update(Json input) {
    const allowed = [
      'project',
      'target',
      'set',
      'unset',
      'source',
      'declarationLine',
      'expectedSourceHash',
      'atRevision',
      'preview'
    ];
    if (input.keys.any((key) => !allowed.contains(key)))
      invalid('Unknown update parameter.');
    if (input['preview'] != null && input['preview'] is! bool)
      invalid('preview must be boolean.');
    if (input['atRevision'] != null && input['atRevision'] is! int)
      invalid('atRevision must be an integer.');
    final preview = input['preview'] == true;
    final expected = input['expectedSourceHash'];
    if ((!preview || expected != null) &&
        (expected is! String ||
            !RegExp(r'^[a-f0-9]{64}$').hasMatch(expected))) {
      invalid(
          'Writing requires expectedSourceHash from a sourced read or preview.');
    }
    final set = _fields(input['set'] ?? <String, dynamic>{});
    final unsetRaw = input['unset'] ?? <dynamic>[];
    if (unsetRaw is! List ||
        unsetRaw.any((key) => key is! String || key.isEmpty))
      invalid('unset must contain property names.');
    final unset = unsetRaw.cast<String>().map(normalizeNfc).toSet();
    if (set.length + unsetRaw.length > 100 || set.isEmpty && unset.isEmpty)
      invalid('Update needs 1..100 field operations.');
    if (set.keys.any(unset.contains))
      invalid('A property cannot be both set and unset.');
    final key = _targetKey(input['target']);
    if (input['source'] != null && input['source'] is! String)
      invalid('source must be a relative source path.');
    if (input['declarationLine'] != null &&
        (input['declarationLine'] is! int || input['declarationLine'] < 1))
      invalid('declarationLine must be positive.');
    final physical = Directory(root).resolveSymbolicLinksSync();
    final lock = File(p.join(physical, '.cepheus-update.lock'));
    final kind = FileSystemEntity.typeSync(lock.path, followLinks: false);
    if (kind != FileSystemEntityType.notFound &&
        kind != FileSystemEntityType.file) {
      throw ModelError(
          'UPDATE_SCOPE', 'Update lock must be a regular project file.');
    }
    RandomAccessFile? handle;
    var locked = false;
    try {
      handle = lock.openSync(mode: FileMode.append);
      if (FileSystemEntity.typeSync(lock.path, followLinks: false) !=
          FileSystemEntityType.file) {
        throw ModelError('UPDATE_SCOPE', 'Update lock changed while opening.');
      }
      try {
        handle.lockSync(FileLock.exclusive);
        locked = true;
      } on FileSystemException {
        throw ModelError('UPDATE_BUSY', 'Another update is in progress.');
      }
      refresh();
      final state = store.status();
      if (state['stale'] == true || state['indexState'] != 'ready') {
        throw ModelError(
            'MODEL_NOT_CURRENT',
            'Repair source errors before updating.',
            {'diagnostics': state['diagnostics']});
      }
      if (input['atRevision'] != null &&
          input['atRevision'] != store.revision) {
        throw ModelError('REVISION_CHANGED', 'Model revision changed.');
      }
      final record = store.record(key);
      if (record == null)
        throw ModelError('RECORD_NOT_FOUND', 'Update target does not exist.');
      final candidates = (record['sources'] as List)
          .map((origin) => origin['path'] as String)
          .toSet();
      final requested = input['source'] as String?;
      if (requested == null && candidates.length != 1) {
        throw ModelError(
            'UPDATE_AMBIGUOUS_SOURCE',
            'Specify source for a definition with multiple sources.',
            {'sources': candidates.toList()});
      }
      final source = requested ?? candidates.single;
      if (!candidates.contains(source))
        throw ModelError(
            'UPDATE_SOURCE', 'Source does not contribute this definition.');
      final file = _file(physical, source);
      final originalBytes = _read(file);
      final sourceHash = sha256.convert(originalBytes).toString();
      if (expected != null && sourceHash != expected ||
          sourceHash != store.knownHash(source)) {
        throw ModelError(
            'SOURCE_CHANGED',
            'Source changed; read or preview it again.',
            {'source': source, 'sourceHash': sourceHash});
      }
      final original = decodeModelSource(originalBytes);
      final newline = original.contains('\r\n') ? '\r\n' : '\n';
      if (original.replaceAll(newline, '').contains(RegExp(r'[\r\n]'))) {
        throw ModelError(
            'UPDATE_NEWLINES', 'Source needs uniform LF or CRLF line endings.');
      }
      final parser =
          ModelParser(source, original, sourceHash, captureEdits: true);
      final parsed = parser.parse();
      final declarations = parsed
          .where((value) =>
              value['key'] == key &&
              (input['declarationLine'] == null ||
                  value['origin']['line'] == input['declarationLine']))
          .toList();
      if (declarations.length != 1) {
        throw ModelError('UPDATE_AMBIGUOUS_DECLARATION',
            'Specify declarationLine to select one source definition.', {
          'lines': declarations.map((value) => value['origin']['line']).toList()
        });
      }
      final declaration = declarations.single;
      final unit = parser.unit ?? '  ',
          level = declaration['kind'] == 'edge' ? 3 : 1;
      final props = declaration['props'] as Json,
          ranges = declaration['editRanges'] as Json;
      final edits = <(int, int, String)>[], added = <String, dynamic>{};
      final changedSet = <String>[], changedUnset = <String>[];
      final typedSet = <String, dynamic>{};
      int afterLine(int end) => original.startsWith('\r\n', end)
          ? end + 2
          : original.startsWith('\n', end)
              ? end + 1
              : end;
      String comments(int start, int end) {
        final result = StringBuffer();
        for (final at in parser.commentOffsets
            .where((at) => at >= start && at < end)
            .toList()
          ..sort()) {
          final next = original.indexOf('\n', at);
          result.write(
              '${unit * level}${original.substring(at, next < 0 ? original.length : next + 1).trimLeft()}');
          if (next < 0) result.write(newline);
        }
        return result.toString();
      }

      for (final entry in set.entries) {
        final valueSource =
            encodeCepFields({entry.key: entry.value}, modelValues: true);
        final typed = ModelParser('<update>', 'Value Payload\n$valueSource', '')
            .parse()
            .single['props'][entry.key];
        typedSet[entry.key] = typed;
        if (props.containsKey(entry.key) &&
            canonical(props[entry.key]) == canonical(typed)) continue;
        changedSet.add(entry.key);
        if (!props.containsKey(entry.key)) {
          added[entry.key] = entry.value;
          continue;
        }
        final range = ranges[entry.key] as Json,
            start = range['start'] as int,
            end = range['end'] as int;
        final endWithNewline = afterLine(end);
        var replacement = encodeCepFields({entry.key: entry.value},
                unit: unit, level: level, modelValues: true)
            .replaceAll('\n', newline);
        if (endWithNewline == end)
          replacement =
              replacement.substring(0, replacement.length - newline.length);
        edits.add(
            (start, endWithNewline, '${comments(start, end)}$replacement'));
      }
      if (record['kind'] == 'object' && typedSet.isNotEmpty) {
        ModelContract(store).checkObject(record['type'] as String, typedSet);
      }
      for (final field in unset) {
        final other = (record['origins'][field] as List? ?? [])
            .any((origin) => origin['path'] != source);
        if (other)
          throw ModelError('UPDATE_MULTIPLE_SOURCES',
              'Property $field also exists in another source.');
        if (!props.containsKey(field)) continue;
        changedUnset.add(field);
        final range = ranges[field] as Json,
            start = range['start'] as int,
            end = range['end'] as int;
        edits.add((start, afterLine(end), comments(start, end)));
      }
      if (added.isNotEmpty) {
        final headerEnd = declaration['origin']['endUtf16Offset'] as int;
        final insertion = afterLine(headerEnd);
        final prefix = insertion == headerEnd ? newline : '';
        edits.add((
          insertion,
          insertion,
          '$prefix${encodeCepFields(added, unit: unit, level: level, modelValues: true).replaceAll('\n', newline)}'
        ));
      }
      var next = original;
      edits.sort(
          (a, b) => a.$1 == b.$1 ? b.$2.compareTo(a.$2) : b.$1.compareTo(a.$1));
      for (final edit in edits)
        next = next.replaceRange(edit.$1, edit.$2, edit.$3);
      final changed = next != original,
          nextHash = sha256.convert(utf8.encode(next)).toString();
      final reparsed = ModelParser(source, next, nextHash).parse();
      if (reparsed.length != parsed.length)
        throw ModelError(
            'UPDATE_PATCH_FAILED', 'Update changed the declaration structure.');
      for (var index = 0; index < parsed.length; index++) {
        final before = parsed[index];
        final wanted = identical(before, declaration)
            ? ({...props, ...typedSet}
              ..removeWhere((key, value) => unset.contains(key)))
            : before['props'];
        if (before['key'] != reparsed[index]['key'] ||
            canonical(wanted) != canonical(reparsed[index]['props'])) {
          throw ModelError(
              'UPDATE_PATCH_FAILED', 'Update changed an unrelated value.');
        }
      }
      final snapshot = store.knownSources();
      final candidate = changed ? store.fork().apply({source: next}) : state;
      if (candidate['stale'] == true || candidate['indexState'] != 'ready') {
        throw ModelError(
            'UPDATE_INVALID',
            'Update would make the model invalid.',
            {'diagnostics': candidate['diagnostics']});
      }
      final result = <String, dynamic>{
        'ok': true,
        'preview': preview,
        'changed': changed,
        'target': input['target'],
        'source': source,
        'declarationLine': declaration['origin']['line'],
        'sourceHash': sourceHash,
        'nextSourceHash': nextHash,
        'set': changedSet,
        'unset': changedUnset,
        'session': store.session,
        'revision': store.revision
      };
      if (preview || !changed) return result;
      // Reconcile all dependencies again after validation, then recheck the file
      // immediately before replacing it. Failed validation never touches disk.
      refresh();
      if (store.status()['stale'] == true ||
          canonical(snapshot) != canonical(store.knownSources()) ||
          sha256.convert(_read(_file(physical, source))).toString() !=
              sourceHash) {
        throw ModelError(
            'SOURCE_CHANGED', 'Project changed while preparing the update.');
      }
      final temporary = file.parent.createTempSync('.cepheus-write-');
      final staged = File(p.join(temporary.path, 'source.tmp'));
      try {
        staged.writeAsBytesSync(utf8.encode(next), flush: true);
        _file(physical, source);
        if (sha256.convert(_read(file)).toString() != sourceHash)
          throw ModelError(
              'SOURCE_CHANGED', 'Source changed before replacement.');
        staged.renameSync(file.path);
      } finally {
        if (p.isWithin(physical, temporary.resolveSymbolicLinksSync()))
          temporary.deleteSync(recursive: true);
      }
      final published = refresh();
      return {
        ...result,
        'previousSourceHash': sourceHash,
        'sourceHash': nextHash,
        'revision': published['revision'],
        'stale': published['stale'],
        if (published['stale'] == true) 'diagnostics': published['diagnostics']
      };
    } on FileSystemException catch (error) {
      throw ModelError('UPDATE_IO', 'Cannot write the source file.',
          {'message': error.message});
    } finally {
      if (locked) handle?.unlockSync();
      handle?.closeSync();
    }
  }

  Never invalid(String message) => throw ModelError('INVALID_UPDATE', message);
  Json _fields(dynamic raw) {
    if (raw is! Map || raw.keys.any((key) => key is! String || key.isEmpty))
      invalid('set must be a property mapping.');
    final result = <String, dynamic>{};
    for (final entry in raw.entries) {
      final name = normalizeNfc(entry.key as String);
      if (result.containsKey(name))
        invalid('Duplicate normalized property name.');
      result[name] = entry.value;
    }
    return result;
  }

  String _targetKey(dynamic target) {
    if (target is String && validIdentifier(normalizeNfc(target)))
      return entityKey(normalizeNfc(target));
    if (target is Map && target.length == 1 && target['id'] is String)
      return _targetKey(target['id']);
    if (target is Map &&
        target.length == 2 &&
        target['source'] is String &&
        target['target'] is String &&
        validIdentifier(normalizeNfc(target['source'])) &&
        validIdentifier(normalizeNfc(target['target']))) {
      return edgeKey(
          normalizeNfc(target['source']), normalizeNfc(target['target']));
    }
    invalid('target must be an object/group ID or a source/target pair.');
  }

  File _file(String physical, String source) {
    final prefix = sourcePrefix.isEmpty ? '' : '$sourcePrefix/';
    if (!source.startsWith(prefix))
      throw ModelError(
          'UPDATE_SCOPE', 'Source is outside the selected project.');
    final relative = source.substring(prefix.length);
    if (p.isAbsolute(relative) || !relative.endsWith('.cep'))
      throw ModelError('UPDATE_SCOPE', 'Expected a project .cep source.');
    final target = p.normalize(p.join(physical, relative));
    if (!p.isWithin(physical, target))
      throw ModelError('UPDATE_SCOPE', 'Source escaped the selected project.');
    var current = physical;
    final segments = p.split(p.relative(target, from: physical));
    for (var n = 0; n < segments.length; n++) {
      current = p.join(current, segments[n]);
      final expected = n == segments.length - 1
          ? FileSystemEntityType.file
          : FileSystemEntityType.directory;
      if (FileSystemEntity.typeSync(current, followLinks: false) != expected)
        throw ModelError('UPDATE_SCOPE',
            'Source links and non-regular files cannot be updated.');
    }
    return File(target);
  }

  List<int> _read(File file) {
    final handle = file.openSync();
    try {
      final bytes = handle.readSync(1024 * 1024 + 1);
      if (bytes.length > 1024 * 1024)
        throw ModelError('SOURCE_TOO_LARGE', 'Source exceeds 1 MiB.');
      return bytes;
    } finally {
      handle.closeSync();
    }
  }
}
