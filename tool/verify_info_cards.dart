import 'dart:convert';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:cepheus/src/info_card.dart';
import 'package:path/path.dart' as p;

import 'verify.dart' show check, expectError;
import 'verify_presentations.dart' show records;

Future<void> main() async {
  final temporary = await Directory.systemTemp.createTemp('cepheus-info-');
  try {
    final facts = File(p.join(temporary.path, 'facts.cep'));
    facts.writeAsStringSync('''Person Ada
  label: Ada
  summary: A concise biography
  alternate: An alternate description
  team: @Lab
  sources: ["https://example.org/ada", "javascript:alert(1)"]
Place Lab
  label: Research lab
  note: A shared workplace
  lat: 33.1
  lon: 107.0
  geoNote: Approximate reference point
  geoSources: ["https://example.org/location"]
  large: "${'x' * 70000}"
''');
    final registration = File(p.join(temporary.path, 'cards.cepv'));
    const original = '''InfoCard Person
  label: label
  summary: summary
  details:
    team: Workplace
  links: sources
''';
    registration.writeAsStringSync(original);
    final host = ProjectHost(temporary), cards = InfoCardService(host);
    final before = host.status();
    final card = cards.scene('Ada');
    check(
        card['info']['type'] == 'Person' &&
            card['info']['registered'] &&
            card['views'].single['moduleUrl'] == '/cepheus/views/card.js',
        'Registered type automatically chooses the shared card view');
    final row = records(card['datasets']['records']).single;
    check(
        row['summary'] == 'A concise biography' &&
            row['team'][r'$ref'] == 'Lab',
        'Info queries preserve typed references and requested facts');
    check(
        card['model']['revision'] == card['datasets']['records']['revision'] &&
            card['model']['session'] == card['datasets']['records']['session'],
        'Type lookup and card fields use one model publication');
    check(!row.containsKey('alternate') && !row.containsKey('large'),
        'Only the registered card projection is queried');
    final fallback = cards.scene('Lab');
    check(
        !fallback['info']['registered'] &&
            !records(fallback['datasets']['records'])
                .single
                .containsKey('large'),
        'Unregistered types use a bounded generic card without long bodies');
    registration.writeAsStringSync('''$original
InfoCard Place
  label: label
  summary: note
  details: [label]
  map:
    style: dark
    latitude: lat
    longitude: lon
    note: geoNote
    sources: geoSources
''');
    final place = cards.scene('Lab');
    check(
        place['info']['registered'] &&
            place['presentation']['title'] == 'Research lab' &&
            records(place['datasets']['records']).single['note'] ==
                'A shared workplace',
        'Place types use their own registered projection and summary');
    final mapped = records(place['datasets']['records']).single;
    check(
        mapped['lat'] == 33.1 &&
            mapped['lon'] == 107.0 &&
            mapped['geoNote'] == 'Approximate reference point' &&
            !mapped.containsKey('large') &&
            place['views'].single['options']['map']['latitudeField'] == 'lat',
        'Map mappings infer only location fields without loading large bodies');
    check(
        place['views'].single['options']['map']['mapStyle'] == 'dark' &&
            !mapped.containsKey('dark'),
        'Map style is rendering configuration, not a queried model property');
    check(
        records(place['datasets']['places']).single[r'$id'] == 'Lab' &&
            place['datasets']['places']['revision'] ==
                place['model']['revision'] &&
            place['datasets']['places']['session'] == place['model']['session'],
        'Location peers and the requested card share one publication');
    registration.writeAsStringSync(
        original.replaceFirst('summary: summary', 'summary: alternate'));
    final changed = cards.scene('Ada');
    check(
        changed['presentation']['revision'] !=
                card['presentation']['revision'] &&
            changed['model']['revision'] == before['revision'] &&
            records(changed['datasets']['records']).single['alternate'] ==
                'An alternate description',
        'Registration edits update cards without recompiling facts');
    facts.writeAsStringSync(facts
        .readAsStringSync()
        .replaceFirst('A concise biography', 'Updated biography'));
    registration.writeAsStringSync(original);
    final updated = cards.scene('Ada');
    check(
        updated['model']['revision'] != card['model']['revision'] &&
            records(updated['datasets']['records']).single['summary'] ==
                'Updated biography',
        'Info queries read new model publications');
    expectError('RECORD_NOT_FOUND', () => cards.scene('Missing'));
    expectError(
        'PROJECT_SCOPE', () => cards.scene('Ada', project: '../outside'));
    for (final source in [
      '$original\n$original',
      'InfoCard Person\n  extra: true\n',
      'InfoCard Person\n  details: wrong\n',
      'InfoCard Person\n  details:\n    team: 3\n',
      'InfoCard Person\n  summary: 3\n',
      'InfoCard Person\n  module: unknown\n',
      'InfoCard Person\n  map: wrong\n',
      'InfoCard Person\n  map:\n    latitude: lat\n',
      'InfoCard Person\n  map:\n    latitude: lat\n    longitude: 3\n',
      'InfoCard Person\n  map:\n    latitude: lat\n    longitude: lon\n    extra: wrong\n',
      'InfoCard Person\n  map:\n    latitude: lat\n    longitude: lon\n    style: unknown\n',
      '$original\nViewModel Wrong\n',
    ]) {
      registration.writeAsStringSync(source);
      expectError('INVALID_INFO_CARD', () => cards.scene('Ada'));
      check(!host.status()['stale'],
          'Invalid presentation defaults never stale the fact model');
    }
    registration
        .writeAsStringSync('InfoCard Person\n  module: ../outside.js\n');
    expectError('ASSET_SCOPE', () => cards.scene('Ada'));
    File(p.join(temporary.path, 'custom.js')).writeAsStringSync(
        'throw new Error("Compiler must not execute this");');
    registration.writeAsStringSync('InfoCard Person\n  module: custom.js\n');
    check(
        cards.scene('Ada')['views'].single['moduleUrl'].endsWith('/custom.js'),
        'Custom card modules resolve within their project without execution');
    registration.writeAsStringSync(original);
    check(
        host.status()['sourceCount'] == 1 && host.status()['recordCount'] == 2,
        'InfoCard registrations do not enter the model');

    final server = PresentationServer(host, port: 0), client = HttpClient();
    try {
      await server.start();
      final response =
          await (await client.getUrl(Uri.parse('${server.url}api/info?id=Ada')))
              .close();
      final payload = jsonDecode(await utf8.decoder.bind(response).join());
      check(
          response.statusCode == 200 &&
              payload['ok'] &&
              payload['scene']['info']['id'] == 'Ada',
          'HTTP resolves reference info on demand');
      final missing = await (await client
              .getUrl(Uri.parse('${server.url}api/info?id=Missing')))
          .close();
      check(missing.statusCode == 404,
          'Deleted or unknown references return a missing state');
      await missing.drain<void>();
    } finally {
      client.close(force: true);
      await server.close();
    }
    stdout.writeln(
        'Info card verification: OK (type defaults, bounded fields, live edits, model isolation, scope, custom views, HTTP)');
  } finally {
    check(
        p.isWithin(Directory.systemTemp.absolute.path, temporary.absolute.path),
        'Scoped cleanup');
    await temporary.delete(recursive: true);
  }
}
