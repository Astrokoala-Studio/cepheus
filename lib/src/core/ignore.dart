import 'dart:convert';
import 'dart:io';

import 'package:path/path.dart' as p;

import 'parser.dart';

/// Project-local gitignore syntax, shared by model and InfoCard discovery.
/// Ancestors outside the explicitly selected root are never consulted.
class CepIgnore {
  CepIgnore(String root) : root = p.normalize(p.absolute(root));
  final String root;
  int _bytes = 0, _rules = 0;
  static const excludedDirectories = {'.git', '.dart_tool', 'node_modules'};

  List<CepIgnoreRule> load(Directory directory,
      [List<CepIgnoreRule> inherited = const []]) {
    final file = File(p.join(directory.path, '.cepignore'));
    final kind = FileSystemEntity.typeSync(file.path, followLinks: false);
    if (kind == FileSystemEntityType.notFound) return inherited;
    if (kind != FileSystemEntityType.file) {
      throw ModelError('IGNORE_READ_FAILED',
          '.cepignore must be a regular file.', {'path': _relative(file.path)});
    }
    try {
      final before = file.statSync();
      if (before.size > 65536 || (_bytes += before.size) > 1024 * 1024) {
        throw ModelError('IGNORE_BUDGET_EXCEEDED',
            '.cepignore sources exceed their size budget.');
      }
      final handle = file.openSync();
      late List<int> data;
      try {
        data = handle.readSync(65537);
      } finally {
        handle.closeSync();
      }
      final after = file.statSync();
      if (data.length > 65536 ||
          before.size != after.size ||
          before.modified != after.modified ||
          FileSystemEntity.typeSync(file.path, followLinks: false) !=
              FileSystemEntityType.file) {
        throw ModelError(
            'IGNORE_READ_FAILED',
            '.cepignore changed while reading.',
            {'path': _relative(file.path)});
      }
      final base = _relative(directory.path);
      final own = <CepIgnoreRule>[];
      var source = utf8.decode(data);
      if (source.startsWith('\ufeff')) source = source.substring(1);
      for (final line in const LineSplitter().convert(source)) {
        final rule = CepIgnoreRule.parse(base, line);
        if (rule == null) continue;
        if (++_rules > 10000)
          throw ModelError(
              'IGNORE_BUDGET_EXCEEDED', 'Too many .cepignore patterns.');
        own.add(rule);
      }
      return own.isEmpty ? inherited : [...inherited, ...own];
    } on FileSystemException {
      throw ModelError('IGNORE_READ_FAILED', 'Cannot read .cepignore.',
          {'path': _relative(file.path)});
    } on FormatException {
      throw ModelError('IGNORE_ENCODING', '.cepignore must be UTF-8.',
          {'path': _relative(file.path)});
    }
  }

  bool excludes(FileSystemEntity entry, List<CepIgnoreRule> rules,
      {required bool directory}) {
    if (directory && excludedDirectories.contains(p.basename(entry.path)))
      return true;
    final relative = _relative(entry.path);
    var ignored = false;
    for (final rule in rules) {
      if (rule.matches(relative, directory: directory)) ignored = !rule.negated;
    }
    return ignored;
  }

  String _relative(String path) {
    final value =
        p.relative(p.absolute(path), from: root).split(p.separator).join('/');
    return value == '.' ? '' : value;
  }
}

/// Matching is byte-oriented like Git wildmatch. The walker prunes ignored
/// directories, so a child cannot be re-included until its parents are included.
class CepIgnoreRule {
  CepIgnoreRule._(
      this.base, this.negated, this.directoryOnly, this.anchored, this.tokens);
  final String base;
  final bool negated, directoryOnly, anchored;
  final List<_Token> tokens;

  static CepIgnoreRule? parse(String base, String line) {
    while (line.endsWith(' ')) {
      var escapes = 0;
      for (var at = line.length - 2; at >= 0 && line[at] == r'\'; at--)
        escapes++;
      if (escapes.isOdd) break;
      line = line.substring(0, line.length - 1);
    }
    if (line.isEmpty || line.startsWith('#')) return null;
    final negated = line.startsWith('!');
    if (negated) line = line.substring(1);
    var anchored = line.startsWith('/');
    if (anchored) line = line.substring(1);
    final directoryOnly = line.endsWith('/');
    if (directoryOnly) line = line.substring(0, line.length - 1);
    if (line.isEmpty) return null;
    anchored = anchored || line.contains('/');
    line = latin1.decode(utf8.encode(line));
    final tokens = <_Token>[];
    for (var at = 0; at < line.length; at++) {
      final char = line[at];
      if (char == r'\') {
        if (++at == line.length) return null;
        tokens.add(_Token.literal(line.codeUnitAt(at)));
      } else if (char == '*') {
        final start = at;
        while (at + 1 < line.length && line[at + 1] == '*') at++;
        final boundary = start == 0 || line[start - 1] == '/';
        if (at > start &&
            boundary &&
            (at + 1 == line.length || line[at + 1] == '/')) {
          if (at + 1 < line.length) {
            tokens.add(const _Token('directories'));
            at++;
          } else {
            tokens.add(const _Token('all'));
          }
        } else {
          tokens.add(const _Token('star'));
        }
      } else if (char == '?') {
        tokens.add(const _Token('one'));
      } else if (char == '[') {
        final parsed = _characterClass(line, at);
        if (parsed == null) {
          return null;
        } else {
          tokens.add(_Token('class', pattern: parsed.$1));
          at = parsed.$2;
        }
      } else {
        tokens.add(_Token.literal(line.codeUnitAt(at)));
      }
    }
    return CepIgnoreRule._(base, negated, directoryOnly, anchored, tokens);
  }

  bool matches(String path, {required bool directory}) {
    if (directoryOnly && !directory) return false;
    if (base.isNotEmpty) {
      if (!path.startsWith('$base/')) return false;
      path = path.substring(base.length + 1);
    }
    if (!anchored) path = path.substring(path.lastIndexOf('/') + 1);
    // Bottom-up wildmatch: no regex backtracking or recursive path expansion.
    final input = utf8.encode(path), length = input.length;
    final slash = List<int>.filled(length + 1, length);
    for (var at = length - 1; at >= 0; at--) {
      slash[at] = input[at] == 47 ? at : slash[at + 1];
    }
    var next = List<bool>.filled(length + 1, false)..[length] = true;
    for (final rule in tokens.reversed) {
      final current = List<bool>.filled(length + 1, false);
      for (var at = length; at >= 0; at--) {
        final present = at < length, character = present ? input[at] : -1;
        current[at] = switch (rule.kind) {
          'all' => true,
          'directories' =>
            next[at] || slash[at] < length && current[slash[at] + 1],
          'star' => next[at] || present && character != 47 && current[at + 1],
          'one' => present && character != 47 && next[at + 1],
          'class' => present &&
              character != 47 &&
              rule.pattern!.hasMatch(String.fromCharCode(character)) &&
              next[at + 1],
          _ => present && character == rule.character && next[at + 1],
        };
      }
      next = current;
    }
    return next[0];
  }
}

class _Token {
  const _Token(this.kind, {this.pattern}) : character = null;
  const _Token.literal(int value)
      : kind = 'literal',
        character = value,
        pattern = null;
  final String kind;
  final int? character;
  final RegExp? pattern;
}

(RegExp, int)? _characterClass(String pattern, int start) {
  var at = start + 1;
  if (at == pattern.length) return null;
  final negate = pattern[at] == '!' || pattern[at] == '^';
  if (negate) at++;
  final body = StringBuffer();
  if (at < pattern.length && pattern[at] == ']') {
    body.write(r'\]');
    at++;
  }
  const posix = {
    'alnum': 'A-Za-z0-9',
    'alpha': 'A-Za-z',
    'blank': r' \t',
    'cntrl': r'\x00-\x1f\x7f',
    'digit': '0-9',
    'graph': r'\x21-\x7e',
    'lower': 'a-z',
    'print': r'\x20-\x7e',
    'punct': r'\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e',
    'space': r' \t\r\n\v\f',
    'upper': 'A-Z',
    'xdigit': '0-9A-Fa-f'
  };
  for (; at < pattern.length; at++) {
    if (pattern[at] == ']') {
      try {
        return (RegExp('^[${negate ? '^' : ''}$body]\$'), at);
      } on FormatException {
        return (RegExp(r'(?!)'), at);
      }
    }
    if (pattern.startsWith('[:', at)) {
      final end = pattern.indexOf(':]', at + 2);
      if (end >= 0) {
        final name = pattern.substring(at + 2, end), replacement = posix[name];
        if (replacement == null) return (RegExp(r'(?!)'), end + 1);
        body.write(replacement);
        at = end + 1;
        continue;
      }
    }
    if (pattern[at] == r'\') {
      if (++at == pattern.length) return null;
      body.write(pattern[at] == '-' ? r'\-' : RegExp.escape(pattern[at]));
    } else if (pattern[at] == '[' || pattern[at] == '^') {
      body.write('\\${pattern[at]}');
    } else {
      body.write(pattern[at]);
    }
  }
  return null;
}
