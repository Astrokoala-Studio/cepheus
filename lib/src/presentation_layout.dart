import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import 'codec.dart';
import 'core/parser.dart';
import 'presentation.dart';
import 'view_model_source.dart';

/// Patches only a CEPV's spatial state, preserving its authored bindings/text.
Json savePresentationLayout(Directory project, Json input) {
  Never invalid(String message) => throw ModelError('INVALID_LAYOUT', message);
  if (input.keys.any((key) => ![
        'presentation',
        'expectedRevision',
        'positions',
        'clear'
      ].contains(key))) invalid('Unknown layout update field.');
  final path = input['presentation'], expected = input['expectedRevision'];
  if (path is! String || !path.endsWith('.cepv'))
    invalid('Saving layout requires a .cepv ViewModel.');
  if (expected is! String || !RegExp(r'^[a-f0-9]{64}$').hasMatch(expected))
    invalid('Saving layout requires the current presentation revision.');
  final patch = input['positions'];
  if (input.containsKey('clear') && input['clear'] is! bool)
    invalid('clear must be boolean.');
  final clear = input['clear'] == true;
  if (clear
      ? patch != null
      : patch is! Map || patch.isEmpty || patch.length > 200)
    invalid(
        'Provide positions to update (null resets a node), or clear: true.');
  if (!clear) {
    presentationLayout({
      'positions': {
        for (final entry in (patch as Map).entries)
          if (entry.value != null) entry.key: entry.value
      }
    });
    if (patch.keys
        .any((key) => key is! String || key.isEmpty || key.length > 256))
      invalid('Invalid node ID.');
  }
  final root = project.resolveSymbolicLinksSync();
  final lock = File(p.join(root, '.cepheus-update.lock'));
  final kind = FileSystemEntity.typeSync(lock.path, followLinks: false);
  if (kind != FileSystemEntityType.notFound &&
      kind != FileSystemEntityType.file)
    invalid('Update lock must be a regular project file.');
  RandomAccessFile? handle;
  var locked = false;
  try {
    handle = lock.openSync(mode: FileMode.append);
    handle.lockSync(FileLock.blockingExclusive);
    locked = true;
    final document = PresentationDocument.load(project, path);
    if (document.revision != expected)
      throw ModelError('PRESENTATION_CHANGED',
          'The ViewModel changed. Review the refreshed layout and try again.');
    if (document.spec['views'].single['module'] != 'builtin:flow')
      invalid('This presentation has no editable node layout.');
    final oldLayout =
        document.spec['views'].single['options']['layout'] as Map?;
    final positions = <String, dynamic>{
      if (!clear) ...?oldLayout?['positions'] as Map?
    };
    if (!clear)
      for (final entry in (patch as Map).entries) {
        if (entry.value == null) {
          positions.remove(entry.key);
        } else {
          positions[entry.key as String] = entry.value;
        }
      }
    final layout = presentationLayout({'positions': positions});
    final file = projectFile(project, path);
    final bytes = file.readAsBytesSync();
    if (sha256.convert(bytes).toString() != expected)
      throw ModelError(
          'PRESENTATION_CHANGED', 'The ViewModel changed before saving.');
    final original = decodeModelSource(bytes);
    final parser = ModelParser(path, original, expected, captureEdits: true);
    final declaration = parser.parse().single;
    final unit = parser.unit ?? '  ',
        newline = original.contains('\r\n') ? '\r\n' : '\n';
    final ranges = declaration['editRanges'] as Json;
    int afterLine(int end) => original.startsWith('\r\n', end)
        ? end + 2
        : original.startsWith('\n', end)
            ? end + 1
            : end;
    var replacement = positions.isEmpty
        ? ''
        : encodeCepFields({'layout': layout}, unit: unit)
            .replaceAll('\n', newline);
    late String next;
    if (ranges.containsKey('layout')) {
      final range = ranges['layout'] as Json,
          start = range['start'] as int,
          end = range['end'] as int;
      final comments = StringBuffer();
      for (final at in parser.commentOffsets
          .where((at) => at >= start && at < end)
          .toList()
        ..sort()) {
        final lineEnd = original.indexOf('\n', at);
        comments.write(
            '$unit${original.substring(at, lineEnd < 0 ? original.length : lineEnd + 1).trimLeft()}');
        if (lineEnd < 0) comments.write(newline);
      }
      if (replacement.isNotEmpty && afterLine(end) == end)
        replacement =
            replacement.substring(0, replacement.length - newline.length);
      next =
          original.replaceRange(start, afterLine(end), '$comments$replacement');
    } else if (positions.isNotEmpty) {
      next = '$original${original.endsWith('\n') ? '' : newline}$replacement';
    } else {
      next = original;
    }
    final nextRevision = sha256.convert(utf8.encode(next)).toString();
    if (utf8.encode(next).length > 1024 * 1024)
      invalid('Saving layout would exceed the 1 MiB ViewModel limit.');
    final candidate = compileViewModelSource(path, next, nextRevision);
    final before = compileViewModelSource(path, original, expected)
      ..remove('layout');
    final after = {...candidate}..remove('layout');
    if (canonical(before) != canonical(after))
      invalid('Layout edit changed ViewModel bindings.');
    if (next != original) {
      final temporary = file.parent.createTempSync('.cepheus-layout-');
      try {
        final staged = File(p.join(temporary.path, 'viewmodel.tmp'));
        staged.writeAsBytesSync(utf8.encode(next), flush: true);
        final current = projectFile(project, path);
        if (current.path != file.path ||
            sha256.convert(current.readAsBytesSync()).toString() != expected)
          throw ModelError('PRESENTATION_CHANGED',
              'The ViewModel changed before replacement.');
        staged.renameSync(file.path);
      } finally {
        if (p.isWithin(root, temporary.resolveSymbolicLinksSync()))
          temporary.deleteSync(recursive: true);
      }
    }
    return {
      'layout': layout,
      'revision': nextRevision,
      'changed': next != original
    };
  } on FileSystemException catch (error) {
    throw ModelError(
        'LAYOUT_IO', 'Cannot save the layout.', {'message': error.message});
  } finally {
    if (locked) handle?.unlockSync();
    handle?.closeSync();
  }
}
