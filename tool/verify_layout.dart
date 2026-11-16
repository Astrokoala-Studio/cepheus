import 'dart:convert';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:cepheus/src/presentation_layout.dart';
import 'package:path/path.dart' as p;
import 'verify.dart' show check;

Future<void> main() async {
  final root = Directory.systemTemp.createTempSync('cepheus-layout-');
  final host = ProjectHost(root), client = HttpClient();
  final server = PresentationServer(host, port: 0);
  final vm = File(p.join(root.path, 'flow.cepv'));
  const original =
      '\ufeff# authored header\r\nViewModel 布局\r\n\tpresentation: flow\r\n\tnodes:\r\n\t\ttype: Step\r\n\tlabel: label\r\n\t# keep this explanation\r\n\toptions:\r\n\t\treferenceFields: [next]\r\n';
  File(p.join(root.path, 'facts.cep')).writeAsStringSync(
      'Step 一\n  label: First\n  next: @二\n\nStep 二\n  label: Second\n');
  vm.writeAsBytesSync(utf8.encode(original));
  Json save(Json change, [String? revision]) => savePresentationLayout(root, {
        'presentation': 'flow.cepv',
        'expectedRevision':
            revision ?? PresentationDocument.load(root, 'flow.cepv').revision,
        ...change,
      });
  void rejects(Json input, String code) {
    try {
      save(input);
      throw StateError('Accepted invalid layout');
    } on ModelError catch (error) {
      check(error.code == code, 'Rejected $code');
    }
  }

  try {
    final before = PresentationDocument.load(root, 'flow.cepv');
    final first = save({
      'positions': {
        '一': {'x': -100, 'y': 200},
        '二': {'x': 400, 'y': 0}
      }
    });
    final moved = PresentationDocument.load(root, 'flow.cepv');
    check(
        moved.revision != before.revision &&
            moved.definitionRevision == before.definitionRevision,
        'Spatial edits change file revision without remounting definition');
    check(decodeModelSourceForTest(vm).startsWith(original),
        'BOM, CRLF, tabs, comments and authored bindings preserved');
    check(
        moved.spec['views'].single['options']['layout']['positions']['一']
                ['x'] ==
            -100,
        'Positions survive fresh document loading');
    check(
        host.status()['sourceCount'] == 1 && host.status()['recordCount'] == 2,
        'View layout never becomes a knowledge fact');
    save({
      'positions': {
        '一': {'x': 50, 'y': 70}
      }
    });
    check(
        PresentationDocument.load(root, 'flow.cepv')
                .spec['views']
                .single['options']['layout']['positions']['二']['x'] ==
            400,
        'A move preserves other saved positions');
    final unchanged = vm.readAsBytesSync();
    try {
      save({
        'positions': {'二': null}
      }, first['revision']);
      throw StateError('Accepted stale save');
    } on ModelError catch (error) {
      check(error.code == 'PRESENTATION_CHANGED', 'Stale save rejected');
    }
    check(base64Encode(vm.readAsBytesSync()) == base64Encode(unchanged),
        'Stale save leaves file unchanged');
    for (final invalid in [
      {
        'positions': {
          '一': {'x': double.nan, 'y': 1}
        }
      },
      {
        'positions': {
          '一': {'x': 0, 'y': 1, 'z': 2}
        }
      },
      {
        'positions': {
          '一': {'x': 1000001, 'y': 1}
        }
      },
      {
        'positions': {'': null}
      },
      {'clear': true, 'positions': {}},
      {'clear': 'yes'},
    ]) {
      rejects(invalid, 'INVALID_LAYOUT');
    }
    save({
      'positions': {'一': null}
    });
    check(
        !PresentationDocument.load(root, 'flow.cepv')
            .spec['views']
            .single['options']['layout']['positions']
            .containsKey('一'),
        'Reset removes only one override');
    save({'clear': true});
    check(decodeModelSourceForTest(vm) == original,
        'Reset all removes the layout block and restores authored source exactly');
    // Edits remain scoped even when layout is followed by more authored fields.
    vm.writeAsBytesSync(utf8.encode(
        '$original\tlayout:\r\n\t\tpositions:\r\n\t\t\t一:\r\n\t\t\t\tx: 1\r\n\t\t\t\ty: 2\r\n\tpurpose: Preserve me\r\n'));
    save({
      'positions': {
        '二': {'x': 3, 'y': 4}
      }
    });
    check(decodeModelSourceForTest(vm).endsWith('\tpurpose: Preserve me\r\n'),
        'Fields after layout retain exact text');
    save({'clear': true});
    await server.start();
    Future<(int, Json)> request(String method, String path,
        [Json? input, String? origin]) async {
      final req =
          await client.openUrl(method, Uri.parse(server.url).resolve(path));
      if (origin != null) req.headers.set('origin', origin);
      if (input != null) {
        req.headers.contentType = ContentType.json;
        req.write(jsonEncode(input));
      }
      final response = await req.close();
      return (
        response.statusCode,
        jsonDecode(await utf8.decoder.bind(response).join()) as Json
      );
    }

    final scene =
        (await request('GET', 'api/scene?presentation=flow.cepv')).$2['scene'];
    final revision = scene['presentation']['revision'];
    final body = <String, dynamic>{
      'presentation': 'flow.cepv',
      'expectedRevision': revision,
      'positions': {
        '一': {'x': 90, 'y': 100}
      }
    };
    check(
        (await request('POST', 'api/layout', body, 'https://unrelated.example'))
                .$1 ==
            403,
        'Cross-origin writes rejected');
    check((await request('POST', 'api/layout', body)).$1 == 200,
        'HTTP writes layout');
    check((await request('POST', 'api/layout', body)).$1 == 409,
        'HTTP stale writes report conflict');
    final reloaded =
        (await request('GET', 'api/scene?presentation=flow.cepv')).$2['scene'];
    check(
        reloaded['views'].single['options']['layout']['positions']['一']['x'] ==
                90 &&
            reloaded['presentation']['definitionRevision'] ==
                scene['presentation']['definitionRevision'],
        'HTTP scene round trips positions without changing render definition');
    final reset = await request('POST', 'api/layout', {
      'presentation': 'flow.cepv',
      'expectedRevision': reloaded['presentation']['revision'],
      'clear': true
    });
    check(reset.$1 == 200 && reset.$2['result']['layout']['positions'].isEmpty,
        'HTTP reset all persists');
    check((await request('GET', 'api/layout')).$1 == 405,
        'Layout writes require POST');
    try {
      savePresentationLayout(root, {
        'presentation': '../outside.cepv',
        'expectedRevision': revision,
        'clear': true
      });
      throw StateError('Accepted path escape');
    } on ModelError catch (error) {
      check(error.code == 'ASSET_SCOPE', 'Project scope enforced');
    }
    stdout.writeln(
        'Layout verification: OK (saved/reloaded positions, per-node/all reset, preserved bindings/BOM/CRLF/tabs/comments, stale-write conflicts, model isolation, HTTP and origin/project scope)');
  } finally {
    client.close(force: true);
    await server.close();
    await host.close();
    check(
        p.isWithin(Directory.systemTemp.resolveSymbolicLinksSync(),
            root.resolveSymbolicLinksSync()),
        'Scoped cleanup');
    await root.delete(recursive: true);
  }
}

String decodeModelSourceForTest(File file) {
  final bytes = file.readAsBytesSync(), text = utf8.decode(bytes);
  return bytes.length >= 3 &&
          bytes[0] == 239 &&
          bytes[1] == 187 &&
          bytes[2] == 191
      ? '\ufeff$text'
      : text;
}
