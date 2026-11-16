import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:cepheus/src/geocoding.dart';
import 'package:cepheus/src/info_card.dart';
import 'package:path/path.dart' as p;

import 'verify.dart' show check;
import 'verify_presentations.dart' show records;

Future<void> main() async {
  final temporary = await Directory.systemTemp.createTemp('cepheus-geocoder-');
  final provider = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
  final calls = <String>[], times = <int>[];
  final oldRequested = Completer<void>(), releaseOld = Completer<void>();
  Map<String, dynamic> feature(String name,
          {String type = 'city',
          double lat = 30.1,
          double lon = 112.2,
          int id = 42,
          String country = 'CN'}) =>
      {
        'type': 'Feature',
        'properties': {
          'name': name,
          'type': type,
          'state': '湖北省',
          'country': '中国',
          'countrycode': country,
          'osm_type': 'R',
          'osm_id': id
        },
        'geometry': {
          'type': 'Point',
          'coordinates': [lon, lat]
        }
      };
  provider.listen((request) async {
    final name = request.uri.queryParameters['q'] ?? '';
    calls.add(name);
    times.add(DateTime.now().millisecondsSinceEpoch);
    check(
        request.headers
            .value(HttpHeaders.userAgentHeader)!
            .startsWith('Cepheus/'),
        'Provider requests identify the application');
    check(request.uri.queryParameters['limit'] == '5',
        'Lookup keeps provider results bounded');
    if (name == 'Oldtown') {
      oldRequested.complete();
      await releaseOld.future;
    }
    if (name == 'Offline') {
      request.response.statusCode = 503;
      await request.response.close();
      return;
    }
    if (name == 'Malformed') {
      request.response.write('not json');
      await request.response.close();
      return;
    }
    final values = switch (name) {
      '江陵' => [feature('江陵县')],
      'Same' => [feature('Same', id: 1), feature('Same', id: 2, lat: 40)],
      'Duplicates' => [
          {
            ...feature('Duplicates'),
            'properties': {
              ...feature('Duplicates')['properties'],
              'extent': [112.0, 30.3, 112.5, 30.0]
            }
          },
          feature('Duplicates', id: 43, lat: 30.18, lon: 112.25)
        ],
      'POI' => [feature('POI', type: 'house')],
      'WrongCountry' => [feature('WrongCountry', country: 'US')],
      'Invalid' => [feature('Invalid', lat: 100)],
      'Fuzzy' => [feature('Different city')],
      'Empty' => <dynamic>[],
      _ => [feature(name)],
    };
    request.response.headers.contentType = ContentType.json;
    request.response.write(jsonEncode({'features': values}));
    await request.response.close();
  });
  final uri = Uri.parse('http://127.0.0.1:${provider.port}/api/');
  final cache = Directory(p.join(temporary.path, 'cache'));
  PlaceGeocoder geocoder() => PlaceGeocoder(
      endpoint: uri,
      cacheDirectory: cache,
      minimumInterval: const Duration(milliseconds: 40));
  try {
    final lookup = geocoder();
    final match = await Future.wait([
      lookup.search('江陵', country: 'CN'),
      lookup.search('江陵', country: 'CN')
    ]);
    check(
        match.every((value) => value['status'] == 'matched') &&
            calls.length == 1,
        'Concurrent same-name requests coalesce into one lookup');
    check(
        match.first['match']['latitude'] == 30.1 &&
            match.first['match']['longitude'] == 112.2 &&
            match.first['match']['source'] ==
                'https://www.openstreetmap.org/relation/42',
        'Photon longitude/latitude order and attribution source are preserved');
    await geocoder().search('江陵', country: 'CN');
    check(calls.length == 1, 'Persisted results survive resolver instances');
    check((await lookup.search('Same'))['status'] == 'ambiguous',
        'Distinct same-name cities are not arbitrarily selected');
    check((await lookup.search('Duplicates'))['status'] == 'matched',
        'An administrative boundary and its same-name center are deduplicated using containment and address');
    check((await lookup.search('Fuzzy'))['status'] == 'ambiguous',
        'A lone fuzzy candidate is not asserted as an exact location');
    for (final name in ['POI', 'WrongCountry', 'Invalid', 'Empty']) {
      check((await lookup.search(name, country: 'CN'))['status'] == 'not_found',
          'Invalid, wrong-country and nongeographic results are excluded: $name');
    }
    final beforeNegative = calls.length;
    await lookup.search('Empty', country: 'CN');
    check(calls.length == beforeNegative, 'Negative results are cached');
    check(
        (await lookup.search('Offline'))['status'] == 'unavailable' &&
            (await lookup.search('Malformed'))['status'] == 'unavailable',
        'Provider failures have a bounded unavailable state');
    final beforeFailure = calls.length;
    await lookup.search('Offline');
    check(calls.length == beforeFailure,
        'Failures back off rather than hammering the provider');
    for (var i = 1; i < times.length; i++)
      check(times[i] - times[i - 1] >= 35,
          'Different requests obey the configured rate interval');
    final beforeDisabled = calls.length;
    check(
        (await PlaceGeocoder(
                        endpoint: uri, enabled: false, cacheDirectory: cache)
                    .search('Anything'))['status'] ==
                'disabled' &&
            calls.length == beforeDisabled,
        'Offline mode performs no provider request');

    final project = Directory(p.join(temporary.path, 'project'))..createSync();
    final facts = File(p.join(project.path, 'facts.cep'))
      ..writeAsStringSync('''Place riverTown
  label: 江陵
  description: Text appears before name lookup.
Place fixed
  label: Fixed
  latitude: 0
  longitude: 0
''');
    File(p.join(project.path, 'cards.cepv')).writeAsStringSync('''InfoCard Place
  label: label
  summary: description
  map:
    latitude: latitude
    longitude: longitude
    country: CN
''');
    final host = ProjectHost(project),
        cards = InfoCardService(host, geocoder: lookup);
    final before = host.status();
    final fixed = await cards.locationScene('fixed');
    check(
        fixed['info']['location']['status'] == 'model' &&
            !fixed['datasets'].containsKey('location'),
        'Explicit coordinates, including zero, take priority');
    final resolved = await cards.locationScene('riverTown');
    check(
        resolved['info']['location']['status'] == 'matched' &&
            resolved['datasets']['location']['derived'] == true,
        'Registered location types resolve without changes to their presentation');
    check(
        records(resolved['datasets']['records']).single['latitude']
                    [r'$missing'] ==
                true &&
            records(resolved['datasets']['location']).single['latitude'] ==
                30.1,
        'Lookup coordinates are separate from model facts');
    check(
        resolved['datasets']['location']['origin'] == 'geocoder' &&
            host.status()['revision'] == before['revision'] &&
            host.status()['recordCount'] == 2,
        'Lookup never writes or republishes model facts');
    check(cards.scene('riverTown')['info']['location']['status'] == 'matched',
        'Polling immediately reuses the resolved scene without a loading flicker');

    facts.writeAsStringSync(
        facts.readAsStringSync().replaceFirst('江陵', 'Oldtown'));
    final inFlight = cards.locationScene('riverTown');
    await oldRequested.future;
    facts.writeAsStringSync(
        facts.readAsStringSync().replaceFirst('Oldtown', 'Newtown'));
    releaseOld.complete();
    final changed = await inFlight;
    check(
        changed['info']['location']['name'] == 'Newtown' &&
            !changed['datasets'].containsKey('location'),
        'An edit during lookup never attaches an old name location to new facts');
    final fresh = await cards.locationScene('riverTown');
    check(
        fresh['info']['location']['status'] == 'matched' &&
            fresh['info']['location']['match']['name'] == 'Newtown',
        'Edited names resolve under a new cache identity');
    final offlineCards = InfoCardService(host,
        geocoder: PlaceGeocoder(enabled: false, cacheDirectory: cache));
    check(
        offlineCards.scene('riverTown')['info']['location']['status'] ==
            'disabled',
        'Cards expose the configured offline state');
    stdout.writeln(
        'Geocoding verification: OK (exact/ambiguous/empty/error results, cache, deduplication, rate, source isolation, zero coordinates, live edits, offline mode)');
  } finally {
    if (!releaseOld.isCompleted) releaseOld.complete();
    await provider.close(force: true);
    check(
        p.isWithin(Directory.systemTemp.absolute.path, temporary.absolute.path),
        'Scoped test cleanup');
    await temporary.delete(recursive: true);
  }
}
