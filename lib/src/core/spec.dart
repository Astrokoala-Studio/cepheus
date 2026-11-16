import 'parser.dart';
import 'store.dart';

/// 校验 `.cepv`（呈现文件）。compile 阶段只回答一个问题：这份呈现现在还能不能用。
///
/// 只对照模型的结构（类型、属性、ID 名字），不执行查询、不看数据；查出来 0 条不是错误。
class SpecValidator {
  SpecValidator(this.store) : _props = _collectProps(store);

  final ModelStore store;
  final Map<String, Set<String>> _props;

  static const _queryKeys = ['from', 'type', 'where', 'select', 'sort', 'aggregate'];
  static const _kinds = {'objects': 'object', 'relations': 'edge', 'groups': 'group'};

  static Map<String, Set<String>> _collectProps(ModelStore store) {
    final map = <String, Set<String>>{};
    for (final record in store.records) {
      if (record['kind'] != 'object') continue;
      final type = record['type'] as String;
      final names = (record['props'] as Map).keys.whereType<String>();
      (map[type] ??= <String>{}).addAll(names);
    }
    return map;
  }

  Set<String> get types => _props.keys.toSet();

  /// 一份 `.cepv` 的全部诊断；返回空列表表示这份呈现还能用。
  List<Json> validate(String path, List<Json> declarations) {
    final diagnostics = <Json>[];
    for (final declaration in declarations) {
      final type = declaration['type'] as String;
      final id = declaration['id'] as String;
      final props = _plain(declaration['props']) as Map;
      final origins = declaration['origins'] as Map?;
      final context =
          (origins?['查'] as Json?) ?? (declaration['origin'] as Json);

      void report(String code, String message, {String hint = ''}) {
        diagnostics.add({
          'code': code,
          'message': message,
          'path': path,
          'subject': id,
          'context': context,
          if (hint.isNotEmpty) 'hint': hint,
        });
      }

      if (type != '呈现') {
        report(
          'E_SPEC_TYPE',
          '呈现文件里只能写 `呈现 <名字>`，这里写的是 `$type`。',
          hint: '把 `$type` 改成 `呈现`，或者把它挪到 .cep 文件里。',
        );
        continue;
      }
      if (!props.containsKey('查')) {
        report(
          'E_SPEC_NO_QUERY',
          '`$id` 里没有 `查`，没有查询就画不出东西。',
          hint: '在 `呈现 $id` 下面加 `查`，里面放一个查询对象。',
        );
        continue;
      }
      final queries = _queries(props['查']);
      if (queries == null) {
        report(
          'E_SPEC_QUERY_SHAPE',
          '`$id` 的 `查` 既不是查询对象，也不是查询对象的列表。',
          hint: '写成映射（每个键一个查询）或用 `-` 列成列表，每一项都要是 `从`/`类型` 这样的映射。',
        );
      } else {
        for (var index = 0; index < queries.length; index++) {
          _checkQuery(report, '$id 第 ${index + 1} 个查询', queries[index]);
        }
      }
      final step = props['走一步'];
      if (step != null && (step is! int || step < 0 || step > 3)) {
        report(
          'E_SPEC_STEP',
          '`走一步` 只能是 0 到 3 的整数，这里是 `${_shown(step)}`。',
          hint: '改成 0、1、2 或 3。',
        );
      }
    }
    return diagnostics;
  }

  /// `查` 允许两种写法：映射（每个键一个查询）或列表。
  List<Json>? _queries(dynamic raw) {
    if (raw is List) {
      return raw.every((item) => item is Map) ? raw.cast<Json>() : null;
    }
    if (raw is Map) {
      final values = raw.values.toList();
      if (values.every((item) => item is Map)) return values.cast<Json>();
      return null;
    }
    return null;
  }

  /// 解析出来的嵌套映射包在 `{'$map': {...}}` 里；引用保留 `$ref` 原样。
  static dynamic _plain(dynamic value) {
    if (value is Map) {
      if (value.length == 1 && value.containsKey(r'$ref')) return value;
      final inner = value.length == 1 && value.containsKey(r'$map')
          ? value[r'$map'] as Map
          : value;
      return <String, dynamic>{
        for (final entry in inner.entries)
          entry.key as String: _plain(entry.value),
      };
    }
    if (value is List) return value.map(_plain).toList();
    return value;
  }

  void _checkQuery(
    void Function(String code, String message, {String hint}) report,
    String label,
    Json query,
  ) {
    for (final key in query.keys) {
      if (!_queryKeys.contains(key)) {
        report(
          'E_SPEC_QUERY_KEY',
          '$label 里有不认识的参数 `$key`。',
          hint: '查询只认 ${_queryKeys.join('、')}。',
        );
        return;
      }
    }
    final from = query['from'] ?? 'objects';
    if (from is! String || !_kinds.containsKey(from)) {
      report(
        'E_SPEC_FROM',
        '$label 的 `从` 只能是 objects、relations 或 groups，这里是 `${_shown(from)}`。',
        hint: '改成 objects、relations 或 groups。',
      );
      return;
    }
    final kind = _kinds[from];
    final type = query['type'];
    if (type != null) {
      if (kind != 'object') {
        report('E_SPEC_TYPE_SCOPE', '$label 只有查 objects 时才能带 `类型`。');
      } else if (type is! String) {
        report('E_SPEC_TYPE_SHAPE', '$label 的 `类型` 必须是名字。');
      } else if (!_props.containsKey(type)) {
        final near = _nearest(type, _props.keys);
        report(
          'E_SPEC_UNKNOWN_TYPE',
          '$label 要的 `$type` 现在已经没有这个类型了。',
          hint: near == null ? '换一个存在的类型，或先补上这个类型。' : '最像的是 `$near`。',
        );
        return;
      }
    }
    if (kind == 'object' && type is String) {
      final known = _props[type] ?? const <String>{};
      _checkWhere(report, label, query['where'], known);
      _checkSelect(report, label, query['select'], known);
    }
  }

  void _checkWhere(
    void Function(String code, String message, {String hint}) report,
    String label,
    dynamic where,
    Set<String> known,
  ) {
    if (where == null) return;
    if (where is! Map) {
      report('E_SPEC_WHERE_SHAPE', '$label 的 `where` 必须是映射。');
      return;
    }
    for (final key in where.keys.whereType<String>()) {
      if (key == r'$and' || key == r'$or') {
        final items = where[key];
        if (items is List) {
          for (final item in items) {
            _checkWhere(report, label, item, known);
          }
        }
        continue;
      }
      if (key == r'$not') {
        _checkWhere(report, label, where[key], known);
        continue;
      }
      if (key.startsWith(r'$')) {
        report('E_SPEC_WHERE_KEY', '$label 的 `where` 里有不认识的 `$key`。');
        continue;
      }
      if (!known.contains(key)) {
        final near = _nearest(key, known);
        report(
          'E_SPEC_UNKNOWN_PROPERTY',
          '$label 用到了属性 `$key`，但这个类型现在没有这个属性。',
          hint: near == null ? '换成这个类型现有的属性。' : '最像的是 `$near`。',
        );
      }
    }
  }

  void _checkSelect(
    void Function(String code, String message, {String hint}) report,
    String label,
    dynamic select,
    Set<String> known,
  ) {
    if (select == null) return;
    if (select is! List) {
      report('E_SPEC_SELECT_SHAPE', '$label 的 `select` 必须是列表。');
      return;
    }
    for (final field in select) {
      if (field is! String) {
        report('E_SPEC_SELECT_SHAPE', '$label 的 `select` 里每项都必须是字段名。');
        continue;
      }
      if (field.startsWith(r'$') || field.contains('.')) continue;
      if (!known.contains(field)) {
        final near = _nearest(field, known);
        report(
          'E_SPEC_UNKNOWN_PROPERTY',
          '$label 要取 `$field`，但这个类型现在没有这个属性。',
          hint: near == null ? '换成现有属性，或用 `\$id` 之类的元字段。' : '最像的是 `$near`。',
        );
      }
    }
  }

  static String _shown(dynamic value) =>
      value is String ? value : (value?.toString() ?? 'null');

  /// 猜一个"最像"的名字，帮 agent 一次就改对。
  /// 只认同字面上有共同字符的候选，避免两字中文名互相乱猜。
  String? _nearest(String name, Iterable<String> pool) {
    final runes = name.runes.toSet();
    String? hit;
    var best = 1 << 30;
    for (final candidate in pool) {
      if (!candidate.runes.any(runes.contains)) continue;
      final distance = _distance(name, candidate);
      if (distance < best) {
        best = distance;
        hit = candidate;
      }
    }
    final limit = name.runes.length <= 4 ? 2 : 3;
    return best <= limit ? hit : null;
  }

  static int _distance(String a, String b) {
    if (a == b) return 0;
    final left = a.runes.toList(), right = b.runes.toList();
    if (left.length > 64 || right.length > 64) return 1 << 20;
    var previous = List<int>.generate(right.length + 1, (i) => i);
    for (var i = 1; i <= left.length; i++) {
      final current = List<int>.filled(right.length + 1, 0)..[0] = i;
      for (var j = 1; j <= right.length; j++) {
        final cost = left[i - 1] == right[j - 1] ? 0 : 1;
        final deletion = previous[j] + 1;
        final insertion = current[j - 1] + 1;
        final substitution = previous[j - 1] + cost;
        var best = deletion < insertion ? deletion : insertion;
        if (substitution < best) best = substitution;
        current[j] = best;
      }
      previous = current;
    }
    return previous[right.length];
  }
}
