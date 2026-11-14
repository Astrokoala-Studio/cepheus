import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:path/path.dart' as p;

import 'core/parser.dart';
import 'project_host.dart';

/// Serves the presentation shell and a small JSON API over the live model.
///
/// The page is intentionally dependency-free: the server owns data access, the
/// browser owns rendering. Future built-in views can replace `web/` without
/// changing the API.
class PresentationServer {
  PresentationServer(
    this.host, {
    this.port = 8787,
    this.address = '127.0.0.1',
  });

  final ProjectHost host;
  final int port;
  final String address;
  HttpServer? _server;

  Future<void> start() async {
    _server = await HttpServer.bind(address, port);
    await for (final request in _server!) {
      unawaited(_handle(request));
    }
  }

  String get url => 'http://$address:$port/';

  Future<void> _handle(HttpRequest request) async {
    try {
      final path = request.uri.path;
      if (path.startsWith('/api/')) {
        await _api(request);
        return;
      }
      await _static(request);
    } on ModelError catch (error) {
      await _json(request, {'ok': false, 'error': error.toJson()}, 400);
    } on Object catch (error) {
      await _json(
        request,
        {'ok': false, 'error': {'code': 'SERVER_ERROR', 'message': '$error'}},
        500,
      );
    }
  }

  Future<void> _api(HttpRequest request) async {
    final path = request.uri.path;
    final project = request.uri.queryParameters['project'];
    switch (path) {
      case '/api/health':
        await _json(request, {'ok': true, 'service': 'cepheus', 'version': '0.1.0'});
      case '/api/status':
        final status = host.status(project: project);
        await _json(request, {'ok': true, 'project': host.projectName(project), 'status': status});
      case '/api/schema':
        final type = request.uri.queryParameters['type'];
        final section = request.uri.queryParameters['section'] ?? 'schema';
        final result = host.describe(
          section,
          project: project,
          type: type,
          limit: 200,
        );
        await _json(request, {'ok': true, 'project': host.projectName(project), 'result': result});
      case '/api/graph':
        await _json(request, {
          'ok': true,
          'project': host.projectName(project),
          ..._graph(project: project),
        });
      case '/api/query':
        if (request.method != 'POST') {
          await _json(request, {'ok': false, 'error': 'Use POST.'}, 405);
          return;
        }
        final body = await utf8.decoder.bind(request).join();
        final decoded = jsonDecode(body);
        if (decoded is! Map) throw ModelError('INVALID_QUERY', 'Expected a JSON object.');
        final result = host.query(Map<String, dynamic>.from(decoded), project: project);
        await _json(request, {'ok': true, 'result': result});
      default:
        await _json(request, {'ok': false, 'error': 'Unknown API route.'}, 404);
    }
  }

  Json _graph({String? project}) {
    final objects = host.query({
      'from': 'objects',
      'select': [r'$id', r'$type'],
    }, project: project);
    final relations = host.query({
      'from': 'relations',
      'select': [r'$source', r'$target'],
    }, project: project);
    final nodes = <Json>[];
    for (final row in (objects['rows'] as List? ?? const [])) {
      if (row is! List || row.length < 2) continue;
      nodes.add({'id': row[0], 'type': row[1]});
    }
    final edges = <Json>[];
    for (final row in (relations['rows'] as List? ?? const [])) {
      if (row is! List || row.length < 2) continue;
      edges.add({'source': row[0], 'target': row[1]});
    }
    return {
      'revision': objects['revision'],
      'nodes': nodes,
      'edges': edges,
      'columns': {
        'objects': objects['columns'],
        'relations': relations['columns'],
      },
    };
  }

  Future<void> _static(HttpRequest request) async {
    final relative = request.uri.path == '/' ? 'index.html' : request.uri.path.substring(1);
    if (relative.contains('..')) {
      await _json(request, {'ok': false, 'error': 'Not found.'}, 404);
      return;
    }
    final root = _webRoot();
    final file = File(p.join(root.path, relative));
    if (!file.existsSync()) {
      await _json(request, {'ok': false, 'error': 'Not found.'}, 404);
      return;
    }
    request.response.headers.contentType = _contentType(file.path);
    request.response.add(await file.readAsBytes());
    await request.response.close();
  }

  Directory _webRoot() {
    final configured = Platform.environment['CEPHES_WEB_DIR'];
    if (configured != null && Directory(configured).existsSync()) {
      return Directory(configured);
    }
    final candidates = [
      p.join(Directory.current.path, 'web'),
      p.join(p.dirname(p.dirname(Platform.script.toFilePath())), 'web'),
    ];
    for (final candidate in candidates) {
      if (Directory(candidate).existsSync()) return Directory(candidate);
    }
    return Directory(p.join(Directory.current.path, 'web'));
  }

  ContentType _contentType(String path) {
    return switch (p.extension(path)) {
      '.html' => ContentType.html,
      '.css' => ContentType('text', 'css', charset: 'utf-8'),
      '.js' => ContentType('text', 'javascript', charset: 'utf-8'),
      '.json' => ContentType.json,
      '.svg' => ContentType('image', 'svg+xml'),
      '.png' => ContentType('image', 'png'),
      _ => ContentType.text,
    };
  }

  Future<void> _json(HttpRequest request, Object body, [int status = 200]) async {
    request.response.statusCode = status;
    request.response.headers.contentType = ContentType.json;
    request.response.write(jsonEncode(body));
    await request.response.close();
  }
}
