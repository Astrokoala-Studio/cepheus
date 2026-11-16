/// Rule set parsed from a project's `.cepignore`.
///
/// The format is a trimmed-down gitignore: blank lines and `#` comments are
/// skipped, `*` matches within one path segment, `**` crosses segments, `?`
/// matches one character, a trailing `/` restricts a rule to directories, and
/// a rule containing a `/` (or starting with one) is anchored to the project
/// root. A rule without any slash matches an entry name at any depth.
/// Negation with `!` is not supported.
///
/// Ignored directories are never traversed, so their whole subtree leaves
/// compilation and stops contributing to `sourceCount`.
class CepIgnore {
  const CepIgnore._(this.rules);

  static const empty = CepIgnore._([]);

  final List<_IgnoreRule> rules;

  factory CepIgnore.parse(String text) {
    final rules = <_IgnoreRule>[];
    for (final raw in text.split('\n')) {
      final line = raw.trim();
      if (line.isEmpty || line.startsWith('#')) continue;
      rules.add(_IgnoreRule(line));
    }
    return CepIgnore._(rules);
  }

  bool get isEmpty => rules.isEmpty;

  /// [relativePath] uses `/` separators and is relative to the project root.
  bool ignores(String relativePath, {required bool isDirectory}) {
    for (final rule in rules) {
      if (rule.matches(relativePath, isDirectory: isDirectory)) return true;
    }
    return false;
  }
}

class _IgnoreRule {
  _IgnoreRule(String pattern) {
    var text = pattern;
    _directoryOnly = text.endsWith('/');
    if (_directoryOnly) text = text.substring(0, text.length - 1);
    _anchored = text.startsWith('/') || text.contains('/');
    if (text.startsWith('/')) text = text.substring(1);
    _regex = RegExp(_translate(text));
  }

  late final bool _directoryOnly;
  late final bool _anchored;
  late final RegExp _regex;

  bool matches(String relativePath, {required bool isDirectory}) {
    if (_directoryOnly && !isDirectory) return false;
    final subject = _anchored ? relativePath : _basename(relativePath);
    return _regex.hasMatch(subject);
  }
}

String _basename(String path) {
  final slash = path.lastIndexOf('/');
  return slash < 0 ? path : path.substring(slash + 1);
}

String _translate(String pattern) {
  final buffer = StringBuffer('^');
  for (var i = 0; i < pattern.length; i += 1) {
    final char = pattern[i];
    if (char == '*') {
      if (i + 1 < pattern.length && pattern[i + 1] == '*') {
        i += 1;
        if (i + 1 < pattern.length && pattern[i + 1] == '/') {
          i += 1;
          buffer.write(r'(?:[^/]+/)*');
        } else {
          buffer.write('.*');
        }
      } else {
        buffer.write(r'[^/]*');
      }
      continue;
    }
    if (char == '?') {
      buffer.write(r'[^/]');
      continue;
    }
    buffer.write(RegExp.escape(char));
  }
  buffer.write(r'$');
  return buffer.toString();
}
