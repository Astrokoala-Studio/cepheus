import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'core/parser.dart';
import 'bundled_assets.dart';
import 'presentation.dart';
import 'project_host.dart';
import 'version.dart';
import 'codec.dart';

/// Minimal MCP stdio server. Newline-delimited JSON-RPC 2.0 on stdin/stdout.
/// Diagnostics and process logs must stay on stderr so stdout remains a clean
/// protocol channel.
class McpServer {
  McpServer(this.host, {this.defaultFormat = 'cep'});
  final ProjectHost host;
  final String defaultFormat;
  final Utf8Encoder _encoder = const Utf8Encoder();

  Future<void> serve() async {
    final release = await host.watch();
    try {
      stderr.writeln(
        'Cepheus MCP server: root=${host.root.absolute.path} '
        'project=${host.defaultProject}',
      );
      await for (final line in stdin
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
        if (message is! Map) {
          _error(null, -32600, 'Invalid Request');
          continue;
        }
        await _handle(Map<String, dynamic>.from(message));
      }
    } finally {
      await release();
    }
  }

  Future<void> _handle(Json request) async {
    final id = request['id'];
    final method = request['method'];
    if (request['jsonrpc'] != '2.0' ||
        method is! String ||
        (id != null && id is! String && id is! num)) {
      _error(null, -32600, 'Invalid Request');
      return;
    }
    if (!request.containsKey('id')) {
      // Notifications, including notifications/initialized, need no response.
      return;
    }
    var format = defaultFormat;
    try {
      switch (method) {
        case 'initialize':
          _result(id, {
            'protocolVersion': '2024-11-05',
            'capabilities': {
              'tools': {'listChanged': false},
            },
            'serverInfo': {'name': 'cepheus', 'version': cepheusVersion},
          });
        case 'ping':
          _result(id, {});
        case 'tools/list':
          _result(id, {'tools': _tools});
        case 'tools/call':
          final params = request['params'];
          if (params is! Map) throw ArgumentError('Missing params.');
          final name = params['name'];
          final arguments = params['arguments'] ?? <String, dynamic>{};
          if (name is! String || arguments is! Map) {
            throw ArgumentError('Tool call requires name and arguments.');
          }
          final supplied = Map<String, dynamic>.from(arguments);
          format = outputFormat(supplied.remove('format') ?? defaultFormat);
          Json input = supplied;
          if (supplied.containsKey('input')) {
            final text = supplied.remove('input');
            if (text is! String || supplied.isNotEmpty)
              throw ModelError('INVALID_INPUT',
                  'Pass either input text or structured arguments.');
            final decoded = decodeDocument(text);
            if (decoded is! Map<String, dynamic>)
              throw ModelError(
                  'INVALID_INPUT', 'Tool input needs a request mapping.');
            input = decoded;
          }
          final result = _callTool(name, input);
          _result(id, {
            'content': [
              {'type': 'text', 'text': encodeDocument(result, format: format)},
            ],
            'isError': false,
          });
        default:
          _error(id, -32601, 'Method not found: $method');
      }
    } on ModelError catch (error) {
      _result(id, {
        'content': [
          {
            'type': 'text',
            'text': encodeDocument(error.toJson(), format: format)
          },
        ],
        'isError': true,
      });
    } on FormatException catch (error) {
      _result(id, {
        'content': [
          {
            'type': 'text',
            'text': encodeDocument(
                {'code': 'INVALID_INPUT', 'message': error.message},
                format: format)
          }
        ],
        'isError': true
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
      'cepheus_create' => host.run('model_create', input, project: project),
      'cepheus_update' => host.run('model_update', input, project: project),
      'cepheus_scene' => PresentationService(host).scene(
          arguments['presentation'] as String,
          project: project,
          requireFresh: arguments['requireFresh'] == true,
        ),
      'cepheus_guide' =>
        _guide(arguments['topic'] as String? ?? 'presentations'),
      _ => throw ModelError('UNKNOWN_TOOL', 'Unknown tool: $name'),
    };
  }

  Json _guide(String topic) {
    final text = bundledSkillAssets['references/$topic.md'];
    if (text == null) throw ModelError('UNKNOWN_GUIDE', 'Unknown guide topic.');
    return {'topic': topic, 'text': text};
  }

  static const _revision = {'type': 'integer', 'minimum': 1};
  static const _fresh = {
    'type': 'boolean',
    'description': 'Reject a stale published model.'
  };

  static const _project = {
    'type': 'string',
    'description':
        'Optional project path below the authorized root. Defaults to the '
            'server project.',
  };

  List<Json> get _tools => [
        for (final tool in _definitions)
          {
            ...tool,
            'inputSchema': {
              ...tool['inputSchema'] as Map,
              'properties': {
                ...tool['inputSchema']['properties'] as Map,
                'input': {
                  'type': 'string',
                  'description':
                      'Complete request as CEP or JSON text, detected automatically. Use instead of the other request fields.'
                },
                'format': {
                  'type': 'string',
                  'enum': ['cep', 'json'],
                  'default': defaultFormat,
                  'description': 'Text response format; defaults to CEP.'
                },
              },
              if (tool['inputSchema']['required'] != null) ...{
                'required': <String>[],
                'anyOf': [
                  {'required': tool['inputSchema']['required']},
                  {
                    'required': ['input']
                  }
                ],
              },
            },
          }
      ];

  static const List<Json> _definitions = [
    {
      'name': 'cepheus_create',
      'description':
          'Create one object in an existing category. A category cannot be invented; fields already observed on that category keep their value type, while new fields may be added. The declaration is appended to a discovered .cep source and a new revision is published.',
      'annotations': {
        'readOnlyHint': false,
        'destructiveHint': true,
        'idempotentHint': false,
        'openWorldHint': false
      },
      'inputSchema': {
        'type': 'object',
        'additionalProperties': false,
        'properties': {
          'project': _project,
          'type': {
            'type': 'string',
            'description': 'Existing object category, for example 人物.'
          },
          'id': {'type': 'string'},
          'set': {
            'type': 'object',
            'description':
                'Initial properties. New fields are allowed; existing field types are enforced.'
          },
          'source': {
            'type': 'string',
            'description':
                'Optional discovered .cep source. Defaults to the file declaring most records of this category.'
          },
          'preview': {'type': 'boolean'},
          'atRevision': _revision,
        },
        'required': ['type', 'id']
      },
    },
    {
      'name': 'cepheus_update',
      'description':
          'Set/add or unset properties on one source definition, validate, and write its .cep file. Use preview to inspect the target and obtain expectedSourceHash before writing. References, conflicts and concurrent source edits are checked.',
      'annotations': {
        'readOnlyHint': false,
        'destructiveHint': true,
        'idempotentHint': false,
        'openWorldHint': false
      },
      'inputSchema': {
        'type': 'object',
        'additionalProperties': false,
        'properties': {
          'project': _project,
          'target': {
            'oneOf': [
              {'type': 'string'},
              {'type': 'object'}
            ]
          },
          'set': {'type': 'object'},
          'unset': {
            'type': 'array',
            'items': {'type': 'string'}
          },
          'source': {'type': 'string'},
          'declarationLine': {'type': 'integer', 'minimum': 1},
          'expectedSourceHash': {'type': 'string'},
          'preview': {'type': 'boolean'},
          'atRevision': _revision,
        },
        'required': ['target']
      },
    },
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
          'diagnosticCursor': {'type': 'string'},
        },
      },
    },
    {
      'name': 'cepheus_describe',
      'description':
          'List categories, observed properties, or field coverage statistics. '
              'Schema reports presence/coverage, numeric mean/median/range and typical values for planning views.',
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
          'cursor': {'type': 'string'},
          'atRevision': _revision,
          'requireFresh': _fresh,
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
          'atRevision': _revision,
          'requireFresh': _fresh,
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
          'targets': {
            'type': 'array',
            'items': {'type': 'object'}
          },
          'select': {'type': 'array'},
          'sources': {'type': 'boolean'},
          'atRevision': _revision,
          'requireFresh': _fresh,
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
          'ids': {
            'type': 'array',
            'items': {'type': 'string'}
          },
          'direction': {
            'type': 'string',
            'enum': ['in', 'out', 'both']
          },
          'includeGroups': {'type': 'boolean'},
          'depth': {'type': 'integer', 'minimum': 1, 'maximum': 3},
          'nodeLimit': {'type': 'integer', 'minimum': 1, 'maximum': 200},
          'edgeLimit': {'type': 'integer', 'minimum': 1, 'maximum': 500},
          'edgeWhere': {'type': 'object'},
          'groupWhere': {'type': 'object'},
          'groupLimit': {'type': 'integer', 'minimum': 1, 'maximum': 50},
          'membershipLimit': {'type': 'integer', 'minimum': 1, 'maximum': 500},
          'atRevision': _revision,
          'requireFresh': _fresh,
        },
        'required': ['ids'],
      },
    },
    {
      'name': 'cepheus_scene',
      'description':
          'Evaluate a compact .cepv ViewModel (also supports JSON or advanced HTML) using one runtime model revision. Query and bind data without writing UI code.',
      'inputSchema': {
        'type': 'object',
        'additionalProperties': false,
        'properties': {
          'project': _project,
          'presentation': {
            'type': 'string',
            'description':
                '.cepv ViewModel path (also accepts JSON or advanced HTML) relative to the selected project.'
          },
          'requireFresh': _fresh,
        },
        'required': ['presentation'],
      },
    },
    {
      'name': 'cepheus_guide',
      'description':
          'Read Cepheus context: minimal model syntax, runtime queries, compact communication through a ViewModel, or reusable views. Read presentations before choosing a presentation and writing its ViewModel.',
      'inputSchema': {
        'type': 'object',
        'additionalProperties': false,
        'properties': {
          'topic': {
            'type': 'string',
            'enum': ['model', 'queries', 'presentations', 'views']
          },
        },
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
