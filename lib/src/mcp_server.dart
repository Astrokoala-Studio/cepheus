import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'core/parser.dart';
import 'project_host.dart';

/// Minimal MCP stdio server. Newline-delimited JSON-RPC 2.0 on stdin/stdout.
/// Diagnostics and process logs must stay on stderr so stdout remains a clean
/// protocol channel.
class McpServer {
  McpServer(this.host);
  final ProjectHost host;
  final Utf8Encoder _encoder = const Utf8Encoder();

  Future<void> serve() async {
    stderr.writeln(
      'Cepheus MCP server: root=${host.root.absolute.path} '
      'project=${host.defaultProject}',
    );
    await for (final line
        in stdin
            .transform(utf8.decoder)
            .transform(const LineSplitter())
            .where((line) => line.trim().isNotEmpty)) {
      Object? message;
      try {
        message = jsonDecode(line);
      } on FormatException {
        _write({
          'jsonrpc': '2.0',
          'id': null,
          'error': {'code': -32700, 'message': 'Parse error'},
        });
        continue;
      }
      if (message is! Map) continue;
      await _handle(Map<String, dynamic>.from(message));
    }
  }

  Future<void> _handle(Json request) async {
    final id = request['id'];
    final method = request['method'];
    if (id == null) {
      // Notifications, including notifications/initialized, need no response.
      return;
    }
    try {
      switch (method) {
        case 'initialize':
          _result(id, {
            'protocolVersion': '2024-11-05',
            'capabilities': {
              'tools': {'listChanged': false},
            },
            'serverInfo': {'name': 'cepheus', 'version': '0.1.0'},
          });
        case 'ping':
          _result(id, {});
        case 'tools/list':
          _result(id, {'tools': _tools});
        case 'tools/call':
          final params = request['params'];
          if (params is! Map) throw ArgumentError('Missing params.');
          final name = params['name'];
          final arguments = params['arguments'];
          if (name is! String || arguments is! Map) {
            throw ArgumentError('Tool call requires name and arguments.');
          }
          final result = _callTool(name, Map<String, dynamic>.from(arguments));
          _result(id, {
            'content': [
              {'type': 'text', 'text': const JsonEncoder.withIndent('  ').convert(result)},
            ],
            'isError': false,
          });
        default:
          _error(id, -32601, 'Method not found: $method');
      }
    } on ModelError catch (error) {
      _result(id, {
        'content': [
          {'type': 'text', 'text': jsonEncode(error.toJson())},
        ],
        'isError': true,
      });
    } on Object catch (error) {
      _error(id, -32602, error.toString());
    }
  }

  Json _callTool(String name, Json arguments) {
    final project = arguments['project'] as String?;
    final input = {...arguments};
    input.remove('project');
    return switch (name) {
      'cepheus_status' => host.run('model_status', input, project: project),
      'cepheus_describe' => host.run(
        'model_describe',
        input,
        project: project,
      ),
      'cepheus_query' => host.run('model_query', input, project: project),
      'cepheus_get' => host.run('model_get', input, project: project),
      'cepheus_neighbors' => host.run(
        'model_neighbors',
        input,
        project: project,
      ),
      _ => throw ModelError('UNKNOWN_TOOL', 'Unknown tool: $name'),
    };
  }

  static const _project = {
    'type': 'string',
    'description':
        'Optional project path below the authorized root. Defaults to the '
        'server project.',
  };

  static const _tools = [
    {
      'name': 'cepheus_status',
      'description':
          'Check compilation status, revision, counts, and diagnostics for a '
          'Cepheus project.',
      'inputSchema': {
        'type': 'object',
        'additionalProperties': false,
        'properties': {
          'project': _project,
          'limit': {'type': 'integer', 'minimum': 1, 'maximum': 200},
        },
      },
    },
    {
      'name': 'cepheus_describe',
      'description':
          'List categories, observed properties, or field coverage statistics. '
          'Schema reports presenceRate and coverageRate for planning views.',
      'inputSchema': {
        'type': 'object',
        'additionalProperties': false,
        'properties': {
          'project': _project,
          'section': {
            'type': 'string',
            'enum': ['types', 'properties', 'schema'],
          },
          'from': {
            'type': 'string',
            'enum': ['objects', 'relations', 'groups'],
          },
          'type': {'type': 'string'},
          'where': {'type': 'object'},
          'limit': {'type': 'integer', 'minimum': 1, 'maximum': 200},
        },
      },
    },
    {
      'name': 'cepheus_query',
      'description':
          'Query Cepheus objects, directed relations, or groups with NoSQL-style '
          'filters. Results are bound to a model revision.',
      'inputSchema': {
        'type': 'object',
        'additionalProperties': false,
        'properties': {
          'project': _project,
          'query': {'type': 'object'},
          'sources': {'type': 'boolean'},
          'limit': {'type': 'integer', 'minimum': 1, 'maximum': 200},
          'cursor': {'type': 'string'},
        },
        'required': ['query'],
      },
    },
    {
      'name': 'cepheus_get',
      'description':
          'Read specific objects or directed relations by target ID/source.',
      'inputSchema': {
        'type': 'object',
        'additionalProperties': false,
        'properties': {
          'project': _project,
          'targets': {'type': 'array', 'items': {'type': 'object'}},
          'select': {'type': 'array'},
          'sources': {'type': 'boolean'},
        },
        'required': ['targets'],
      },
    },
    {
      'name': 'cepheus_neighbors',
      'description':
          'Explore directed relations and group memberships up to three hops. '
          'Groups are not expanded into pairwise edges.',
      'inputSchema': {
        'type': 'object',
        'additionalProperties': false,
        'properties': {
          'project': _project,
          'ids': {'type': 'array', 'items': {'type': 'string'}},
          'direction': {'type': 'string', 'enum': ['in', 'out', 'both']},
          'includeGroups': {'type': 'boolean'},
          'depth': {'type': 'integer', 'minimum': 1, 'maximum': 3},
          'nodeLimit': {'type': 'integer', 'minimum': 1, 'maximum': 200},
          'edgeLimit': {'type': 'integer', 'minimum': 1, 'maximum': 500},
        },
        'required': ['ids'],
      },
    },
  ];

  void _result(Object? id, Object? result) => _write({
    'jsonrpc': '2.0',
    'id': id,
    'result': result,
  });

  void _error(Object? id, int code, String message) => _write({
    'jsonrpc': '2.0',
    'id': id,
    'error': {'code': code, 'message': message},
  });

  void _write(Object? message) {
    stdout.add(_encoder.convert('${jsonEncode(message)}\n'));
  }
}
