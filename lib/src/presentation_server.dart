import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'presentation_layout.dart';

import 'package:path/path.dart' as p;

import 'bundled_assets.dart';
import 'codec.dart';
import 'core/parser.dart';
import 'core/query.dart';
import 'presentation.dart';
import 'presentation_index.dart';
import 'project_host.dart';
import 'info_card.dart';
import 'version.dart';
import 'model_browser.dart';

/// Standalone HTTP host. Built-in assets are embedded in the executable.
class PresentationServer {
  PresentationServer(this.host,
      {this.port = 8787, this.address = '127.0.0.1', this.presentation});
  final ProjectHost host;
  final int port;
  final String address;
  final String? presentation;
  late final _infoCards = InfoCardService(host);
  late final _presentations = PresentationIndex(host);
  HttpServer? _server;
  Future<void> Function()? _releaseWatch;
  final _done = Completer<void>();

  Future<void> start() async {
    if (_server != null || _done.isCompleted)
      throw StateError('Server already started or closed.');
    if (presentation != null)
      PresentationDocument.load(host.projectDirectory(), presentation!);
    _server = await HttpServer.bind(address, port);
    try {
      _releaseWatch = await host.watch();
    } catch (_) {
      await _server!.close(force: true);
      _server = null;
      rethrow;
    }
    _server!.listen(
      (request) => unawaited(_handle(request)),
      onDone: () {
        if (!_done.isCompleted) _done.complete();
      },
      onError: (Object error, StackTrace stack) {
        if (!_done.isCompleted) _done.completeError(error, stack);
      },
    );
  }

  Future<void> get done => _done.future;
  Future<void> close() async {
    await _server?.close(force: true);
    final release = _releaseWatch;
    _releaseWatch = null;
    await release?.call();
    if (!_done.isCompleted) _done.complete();
  }

  String get url =>
      Uri(scheme: 'http', host: address, port: _server?.port ?? port, path: '/')
          .toString();

  Future<void> _handle(HttpRequest request) async {
    try {
      final path = request.uri.path;
      if (path.startsWith('/api/')) {
        await _api(request);
      } else if (request.method != 'GET' && request.method != 'HEAD') {
        await _json(request, {'ok': false, 'error': 'Use GET.'}, 405);
      } else if (path == '/' && presentation != null) {
        await request.response.redirect(
            Uri.parse(presentationUrl(host.defaultProject, presentation!)));
      } else if (path.startsWith('/p/')) {
        await _projectAsset(request);
      } else {
        await _static(request);
      }
    } on ModelError catch (error) {
      await _json(
          request,
          {'ok': false, 'error': error.toJson()},
          error.code == 'ASSET_NOT_FOUND' ||
                  error.code == 'PROJECT_NOT_FOUND' ||
                  error.code == 'RECORD_NOT_FOUND'
              ? 404
              : ['PRESENTATION_CHANGED', 'SOURCE_CHANGED', 'REVISION_CHANGED']
                      .contains(error.code)
                  ? 409
                  : 400);
    } on FormatException {
      await _json(
          request,
          {
            'ok': false,
            'error': {
              'code': 'INVALID_JSON',
              'message': 'Invalid JSON or URL encoding.'
            }
          },
          400);
    } on Object catch (error) {
      stderr.writeln('Cepheus HTTP: $error');
      await _json(
          request,
          {
            'ok': false,
            'error': {'code': 'SERVER_ERROR', 'message': 'Request failed.'}
          },
          500);
    }
  }

  Future<void> _api(HttpRequest request) async {
    final path = request.uri.path;
    final post = path == '/api/query' ||
        path == '/api/layout' ||
        path == '/api/update' ||
        path == '/api/create';
    if (request.method != (post ? 'POST' : 'GET')) {
      await _json(request,
          {'ok': false, 'error': post ? 'Use POST.' : 'Use GET.'}, 405);
      return;
    }
    final parameters = request.uri.queryParameters;
    final project = parameters['project'];
    switch (path) {
      case '/api/layout':
      case '/api/update':
      case '/api/create':
        final updating = path == '/api/update';
        final creating = path == '/api/create';
        final changing = updating || creating;
        final origin = request.headers.value('origin');
        final authority = request.headers.value('host');
        if (request.headers.value('sec-fetch-site') == 'cross-site' ||
            origin != null && origin != 'http://$authority') {
          await _json(
              request,
              {
                'ok': false,
                'error': {
                  'code': creating
                      ? 'CREATE_ORIGIN'
                      : updating
                          ? 'UPDATE_ORIGIN'
                          : 'LAYOUT_ORIGIN',
                  'message': 'Save changes from this presentation server.'
                }
              },
              403);
          return;
        }
        if (!(changing
            ? ['application/json', 'text/plain', 'text/cep']
                .contains(request.headers.contentType?.mimeType)
            : request.headers.contentType?.mimeType == 'application/json')) {
          await _json(
              request, {'ok': false, 'error': 'Use application/json.'}, 415);
          return;
        }
        final bytes = <int>[];
        await for (final chunk in request) {
          if (bytes.length + chunk.length > 65536) {
            await _json(request,
                {'ok': false, 'error': 'Save request exceeds 64 KiB.'}, 413);
            return;
          }
          bytes.addAll(chunk);
        }
        final input = changing
            ? decodeDocument(utf8.decode(bytes))
            : jsonDecode(utf8.decode(bytes));
        if (input is! Map<String, dynamic>)
          throw ModelError(
              creating
                  ? 'INVALID_CREATE'
                  : updating
                      ? 'INVALID_UPDATE'
                      : 'INVALID_LAYOUT',
              changing
                  ? 'Expected a change object.'
                  : 'Expected a layout object.');
        if (changing &&
            input.containsKey('project') &&
            input['project'] != (project ?? host.defaultProject)) {
          throw ModelError('PROJECT_SCOPE',
              'Change project must match the selected project.');
        }
        await _json(request, {
          'ok': true,
          'result': creating
              ? host.run('model_create', {...input}..remove('project'),
                  project: project)
              : updating
                  ? host.run('model_update', {...input}..remove('project'),
                      project: project)
                  : savePresentationLayout(
                      host.projectDirectory(project), input)
        });
      case '/api/health':
        await _json(request,
            {'ok': true, 'service': 'cepheus', 'version': cepheusVersion});
      case '/api/status':
        await _json(request, {
          'ok': true,
          'project': host.projectName(project),
          'status': host.status(project: project)
        });
      case '/api/browser':
        await _json(request,
            {'ok': true, 'result': ModelBrowser(host).read(parameters)});
      case '/api/schema':
        final result = host.describe(parameters['section'] ?? 'schema',
            project: project, type: parameters['type']);
        await _json(request, {
          'ok': true,
          'project': host.projectName(project),
          'result': result
        });
      case '/api/graph':
        await _json(request, {
          'ok': true,
          'project': host.projectName(project),
          'projectPath': project ?? host.defaultProject,
          ..._graph(project: project)
        });
      case '/api/presentations':
        await _json(request, {
          'ok': true,
          ..._presentations.list(project: project),
        });
      case '/api/scene':
        final presentation = parameters['presentation'];
        if (presentation == null)
          throw ModelError(
              'INVALID_PRESENTATION', 'Missing presentation path.');
        await _json(request, {
          'ok': true,
          'scene': PresentationService(host).scene(presentation,
              project: project,
              requireFresh: parameters['requireFresh'] == 'true'),
        });
      case '/api/info':
        final id = parameters['id'];
        if (id == null)
          throw ModelError('INVALID_QUERY', 'Missing reference ID.');
        await _json(request, {
          'ok': true,
          'scene': _infoCards.scene(id,
              project: project, locale: parameters['locale'])
        });
      case '/api/location':
        final id = parameters['id'];
        if (id == null)
          throw ModelError('INVALID_QUERY', 'Missing reference ID.');
        await _json(request, {
          'ok': true,
          'scene': await _infoCards.locationScene(id,
              project: project, locale: parameters['locale'])
        });
      case '/api/query':
        final bytes = <int>[];
        await for (final chunk in request) {
          if (bytes.length + chunk.length > 65536) {
            await _json(request,
                {'ok': false, 'error': 'Query body exceeds 64 KiB.'}, 413);
            return;
          }
          bytes.addAll(chunk);
        }
        final decoded = jsonDecode(utf8.decode(bytes));
        if (decoded is! Map)
          throw ModelError('INVALID_QUERY', 'Expected a JSON object.');
        final body = Map<String, dynamic>.from(decoded);
        // A bare query keeps the historical fixed 200-row page. A wrapper adds
        // the paging controls a view needs to continue a bounded table.
        final paged = body['query'] is Map;
        if (paged &&
            body.keys.any((key) =>
                !const ['query', 'limit', 'cursor', 'sources'].contains(key))) {
          throw ModelError('INVALID_QUERY',
              'A paged query request accepts query, limit, cursor and sources.');
        }
        await _json(request, {
          'ok': true,
          'result': paged
              ? host.run('model_query', body, project: project)
              : host.query(body, project: project)
        });
      default:
        await _json(request, {'ok': false, 'error': 'Unknown API route.'}, 404);
    }
  }

  Json _graph({String? project}) {
    final runtime = host.runtime(project);
    runtime.run('model_status', {});
    Json query(Json q) => ModelQuery(runtime.store)
        .run('model_query', {'query': q, 'limit': 200});
    final objects = query({
      'from': 'objects',
      'select': [r'$id', r'$type']
    });
    final relations = query({
      'from': 'relations',
      'select': [r'$source', r'$target']
    });
    final groups = query({
      'from': 'groups',
      'select': [r'$id', r'$members']
    });
    return {
      'session': objects['session'],
      'revision': objects['revision'],
      'stale': objects['stale'],
      'truncated': [objects, relations, groups]
          .any((result) => result['truncated'] == true),
      'nodes': [
        for (final row in objects['rows']) {'id': row[0], 'type': row[1]}
      ],
      'edges': [
        for (final row in relations['rows'])
          {'source': row[0], 'target': row[1]}
      ],
      'groups': [
        for (final row in groups['rows']) {'id': row[0], 'members': row[1]}
      ],
    };
  }

  Future<void> _projectAsset(HttpRequest request) async {
    final segments = request.uri.pathSegments;
    if (segments.length < 3)
      throw ModelError('ASSET_SCOPE', 'Missing project asset path.');
    final project =
        utf8.decode(base64Url.decode(base64Url.normalize(segments[1])));
    final relative = segments.skip(2).join('/');
    final file = projectFile(host.projectDirectory(project), relative);
    if (![
      '.html',
      '.js',
      '.css',
      '.json',
      '.cepv',
      '.svg',
      '.png',
      '.jpg',
      '.jpeg',
      '.webp',
      '.gif',
      '.woff2',
      '.mp4',
      '.webm',
      '.mp3'
    ].contains(p.extension(file.path).toLowerCase())) {
      throw ModelError(
          'ASSET_SCOPE', 'This file type is not a presentation asset.');
    }
    request.response.headers.contentType = _contentType(file.path);
    request.response.headers.set('X-Content-Type-Options', 'nosniff');
    request.response.headers.set('Cache-Control', 'no-cache');
    if (request.method == 'HEAD') {
      await request.response.close();
    } else {
      await request.response.addStream(file.openRead());
      await request.response.close();
    }
  }

  Future<void> _static(HttpRequest request) async {
    final path = request.uri.path;
    // The project home is the model browser; the star map is a secondary view.
    final relative = path == '/'
        ? 'browser.html'
        : path.startsWith('/cepheus/')
            ? path.substring('/cepheus/'.length)
            : path.substring(1);
    String? content = bundledWebAssets[relative];
    final configured = Platform.environment['CEPHEUS_WEB_DIR'] ??
        Platform.environment['CEPHES_WEB_DIR'];
    if (configured != null) {
      try {
        content =
            projectFile(Directory(configured), relative).readAsStringSync();
      } on ModelError {
        content = null;
      }
    }
    if (content == null) {
      await _json(request, {'ok': false, 'error': 'Not found.'}, 404);
      return;
    }
    request.response.headers.contentType = _contentType(relative);
    request.response.headers.set('X-Content-Type-Options', 'nosniff');
    request.response.headers.set('Cache-Control', 'no-cache');
    // The runtime-owned presentation surface is intended for embedded communication.
    if (relative == 'present.html') {
      request.response.headers.removeAll('X-Frame-Options');
    }
    if (request.method != 'HEAD') request.response.add(utf8.encode(content));
    await request.response.close();
  }

  ContentType _contentType(String path) =>
      switch (p.extension(path).toLowerCase()) {
        '.html' => ContentType.html,
        '.css' => ContentType('text', 'css', charset: 'utf-8'),
        '.txt' => ContentType.text,
        '.cepv' => ContentType('text', 'plain', charset: 'utf-8'),
        '.js' => ContentType('text', 'javascript', charset: 'utf-8'),
        '.json' => ContentType.json,
        '.svg' => ContentType('image', 'svg+xml'),
        '.png' => ContentType('image', 'png'),
        '.jpg' || '.jpeg' => ContentType('image', 'jpeg'),
        '.webp' => ContentType('image', 'webp'),
        '.gif' => ContentType('image', 'gif'),
        '.woff2' => ContentType('font', 'woff2'),
        '.mp4' => ContentType('video', 'mp4'),
        '.webm' => ContentType('video', 'webm'),
        '.mp3' => ContentType('audio', 'mpeg'),
        _ => ContentType.binary,
      };

  Future<void> _json(HttpRequest request, Object body,
      [int status = 200]) async {
    request.response.statusCode = status;
    request.response.headers.contentType = ContentType.json;
    request.response.headers.set('Cache-Control', 'no-store');
    request.response.write(jsonEncode(body));
    await request.response.close();
  }
}
