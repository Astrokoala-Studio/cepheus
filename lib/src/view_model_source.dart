import 'core/parser.dart';

Json cepProperties(Json declaration) => _plain(declaration['props']) as Json;

Json presentationLayout(dynamic value) {
  Never invalid() => throw ModelError('INVALID_LAYOUT',
      'Layout needs positions keyed by node ID, with finite x/y coordinates.');
  if (value is! Map || value.keys.any((key) => key != 'positions')) invalid();
  final positions = value['positions'] ?? <String, dynamic>{};
  if (positions is! Map || positions.length > 4096) invalid();
  final checked = <String, dynamic>{};
  for (final entry in positions.entries) {
    final point = entry.value;
    if (entry.key is! String ||
        entry.key.isEmpty ||
        entry.key.length > 256 ||
        point is! Map ||
        point.length != 2 ||
        !['x', 'y'].every((key) =>
            point[key] is num &&
            (point[key] as num).isFinite &&
            (point[key] as num).abs() <= 1000000)) invalid();
    checked[entry.key as String] = {'x': point['x'], 'y': point['y']};
  }
  return {'positions': checked};
}

/// CEP syntax with presentation semantics; it never publishes model records.
Json compileViewModelSource(String path, String source, String hash) {
  final declarations = ModelParser(path, source, hash).parse();
  if (declarations.length != 1 ||
      declarations.single['kind'] != 'object' ||
      declarations.single['type'] != 'ViewModel') {
    throw ModelError('INVALID_PRESENTATION',
        'A .cepv file needs exactly one ViewModel declaration.');
  }
  final declaration = declarations.single;
  Never invalid(String message, [String? field]) =>
      throw ModelError('INVALID_PRESENTATION', message, {
        'source': declaration['origins'][field] ?? declaration['origin'],
      });
  Json object(dynamic value, String name) {
    if (value is! Map<String, dynamic>)
      invalid('$name must be a mapping.', name);
    return Map<String, dynamic>.from(value);
  }

  final input = cepProperties(declaration);
  const roles = [
    'items',
    'nodes',
    'edges',
    'groups',
    'rows',
    'records',
    'places'
  ];
  const mappings = {
    'label': 'labelField',
    'summary': 'summaryField',
    'date': 'dateField',
    'end': 'endField',
    'order': 'orderField',
    'group': 'groupField',
    'details': 'detailFields',
    'links': 'linkField',
    'latitude': 'latitudeField',
    'longitude': 'longitudeField',
    'note': 'noteField',
    'sources': 'sourceField',
  };
  const common = ['locale', 'caption', 'compact', 'showTitle'];
  const metadata = ['presentation', 'title', 'audience', 'purpose'];
  for (final key in input.keys) {
    if (![
      ...roles,
      ...mappings.keys,
      ...common,
      ...metadata,
      'data',
      'options',
      'layout'
    ].contains(key)) invalid('Unknown ViewModel field: $key', key);
  }
  final options = input.containsKey('options')
      ? object(input['options'], 'options')
      : <String, dynamic>{};
  for (final entry in mappings.entries) {
    if (!input.containsKey(entry.key)) continue;
    if (options.containsKey(entry.value)) {
      invalid(
          'Use ${entry.key} or options.${entry.value}, not both.', entry.key);
    }
    final value = input[entry.key];
    if (entry.key == 'details') {
      if (value is Map<String, dynamic>) {
        if (value.values.any((label) => label is! String || label.isEmpty)) {
          invalid('Detail labels must be nonempty text.', 'details');
        }
        options[entry.value] = [
          for (final detail in value.entries)
            {'field': detail.key, 'label': detail.value},
        ];
      } else if (value is List &&
          value.every((field) => field is String && field.isNotEmpty)) {
        options[entry.value] = value;
      } else {
        invalid('details must be a list of fields or a field-to-label mapping.',
            'details');
      }
    } else {
      if (value is! String || value.isEmpty)
        invalid('${entry.key} must name a field.', entry.key);
      options[entry.value] = value;
    }
  }
  for (final key in common) {
    if (!input.containsKey(key)) continue;
    if (options.containsKey(key)) invalid('Declare $key only once.', key);
    if (['locale', 'caption'].contains(key) && input[key] is! String) {
      invalid('$key must be text.', key);
    }
    options[key] = input[key];
  }
  final data = input.containsKey('data')
      ? object(input['data'], 'data')
      : <String, dynamic>{};
  for (final role in roles) {
    if (!input.containsKey(role)) continue;
    if (data.containsKey(role)) invalid('Declare $role only once.', role);
    final selector = object(input[role], role);
    for (final key in selector.keys) {
      if (!['ids', 'type', 'from', 'where', 'sort', 'fields', 'limit', 'query']
          .contains(key)) {
        invalid('Unknown $role selector field: $key', role);
      }
    }
    final query = selector.containsKey('query')
        ? object(selector['query'], '$role.query')
        : <String, dynamic>{
            'from': selector['from'] ??
                (role == 'edges'
                    ? 'relations'
                    : role == 'groups'
                        ? 'groups'
                        : 'objects'),
            for (final key in ['type', 'where'])
              if (selector.containsKey(key)) key: selector[key],
          };
    if (selector.containsKey('query') &&
        selector.keys.any((key) => !['query', 'limit'].contains(key))) {
      invalid('Use $role.query or selector shorthand, not both.', role);
    }
    final from = query['from'];
    if (selector.containsKey('ids')) {
      final ids = selector['ids'];
      if (from == 'relations' ||
          ids is! List ||
          ids.length > 100 ||
          ids.any((id) =>
              !(id is String && id.isNotEmpty) &&
              !(id is Map && id.length == 1 && id[r'$ref'] is String))) {
        invalid(
            '$role.ids must be a list of at most 100 object/group IDs or @references.',
            role);
      }
      final filter = ids.isEmpty
          ? {
              r'$id': {r'$exists': false}
            }
          : {
              r'$id': {
                r'$in': [for (final id in ids) id is String ? id : id[r'$ref']]
              }
            };
      query['where'] = query.containsKey('where')
          ? {
              r'$and': [query['where'], filter]
            }
          : filter;
    }
    if (selector.containsKey('sort')) {
      final sort = selector['sort'];
      final Json sorting;
      if (sort is String && sort.isNotEmpty) {
        sorting = {sort: 1};
      } else if (sort is List &&
          sort.isNotEmpty &&
          sort.every((field) => field is String && field.isNotEmpty)) {
        sorting = {for (final field in sort) field as String: 1};
      } else if (sort is Map<String, dynamic>) {
        sorting = {...sort};
      } else {
        invalid(
            '$role.sort must be a field, list of fields or direction mapping.',
            role);
      }
      if (from != 'relations' && sorting.length < 4)
        sorting.putIfAbsent(r'$id', () => 1);
      query['sort'] = sorting;
    }
    if (!query.containsKey('select') && !query.containsKey('aggregate')) {
      final fields =
          _inferredFields(role, from, input['presentation'], options);
      if (selector.containsKey('fields')) {
        final extra = selector['fields'];
        if (extra is! List ||
            extra.any((field) => field is! String || field.isEmpty)) {
          invalid('$role.fields must be a list of field names.', role);
        }
        fields.addAll(extra.cast<String>());
      }
      // Table/card can intentionally retrieve complete bounded records.
      if (!['rows', 'records'].contains(role) ||
          selector.containsKey('fields')) {
        query['select'] = fields.toList();
      }
    }
    data[role] = {
      'query': query,
      if (selector.containsKey('limit')) 'limit': selector['limit']
    };
  }
  return {
    'format': 'cepheus.viewmodel',
    'version': 1,
    'title': declaration['id'],
    for (final key in metadata)
      if (input.containsKey(key)) key: input[key],
    'data': data,
    'options': options,
    if (input.containsKey('layout'))
      'layout': presentationLayout(input['layout']),
  };
}

dynamic _plain(dynamic value) {
  if (value is Map) {
    // Remove one parser wrapper; a query can itself contain a literal $map key.
    final mapping = value.length == 1 && value[r'$map'] is Map
        ? value[r'$map'] as Map
        : value;
    return <String, dynamic>{
      for (final entry in mapping.entries)
        entry.key as String: _plain(entry.value)
    };
  }
  if (value is List) return [for (final entry in value) _plain(entry)];
  return value;
}

Set<String> _inferredFields(
    String role, dynamic from, dynamic preset, Json options) {
  final fields = <String>{
    if (from == 'relations') ...[
      r'$source',
      r'$target'
    ] else ...[
      r'$id',
      if (from == 'groups') r'$members'
    ],
  };
  void add(dynamic value) {
    if (value is String && value.isNotEmpty) fields.add(value);
  }

  if (role == 'edges') {
    add(options['sourceField']);
    add(options['targetField']);
    add(options['edgeLabelField'] ?? (preset == 'star-map' ? '语义类型' : 'label'));
    if (preset == 'flow') {
      add(options['edgeSummaryField'] ?? 'summary');
      add(options['edgeLinkField']);
      final details = options['edgeDetailFields'];
      if (details is List) {
        for (final detail in details)
          add(detail is Map ? detail['field'] : detail);
      }
    }
  } else if (!['groups', 'rows', 'records'].contains(role)) {
    if (preset == 'star-map' && from == 'objects') fields.add(r'$type');
    add(options['idField']);
    add(options['labelField'] ?? (preset == 'star-map' ? '名称' : 'label'));
    add(options['summaryField'] ?? (preset == 'star-map' ? '简介' : 'summary'));
    for (final key in ['groupField', 'selectionMembersField', 'clusterField'])
      add(options[key]);
    if (role == 'places') {
      add(options['latitudeField'] ?? 'latitude');
      add(options['longitudeField'] ?? 'longitude');
      add(options['noteField']);
      add(options['sourceField']);
    }
    if (role == 'items') {
      add(options['dateField'] ?? 'start');
      add(options['endField'] ?? 'end');
      add(options['orderField']);
    }
    if (role == 'items' || preset == 'flow' && role == 'nodes') {
      add(options['linkField']);
      final details = options['detailFields'];
      if (details is List) {
        for (final detail in details)
          add(detail is Map ? detail['field'] : detail);
      }
    }
    final references = options['referenceFields'];
    if (references is List) {
      for (final field in references) add(field);
    }
  }
  return fields;
}
