import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import 'core/parser.dart';
import 'version.dart';

/// On-demand, cached name lookup. Results are derived display data, never facts.
/// A configurable Photon endpoint avoids coupling presentations to a provider.
class PlaceGeocoder {
  PlaceGeocoder(
      {Uri? endpoint,
      Directory? cacheDirectory,
      this.minimumInterval = const Duration(seconds: 1),
      this.timeout = const Duration(seconds: 15),
      bool? enabled})
      : endpoint = endpoint ??
            Uri.parse(Platform.environment['CEPHEUS_GEOCODER_URL'] ??
                'https://photon.komoot.io/api/'),
        enabled =
            enabled ?? Platform.environment['CEPHEUS_GEOCODER_URL'] != 'off',
        cacheDirectory = cacheDirectory ??
            Directory(Platform.environment['CEPHEUS_GEOCODER_CACHE'] ??
                p.join(
                    Platform.environment['LOCALAPPDATA'] ??
                        Platform.environment['XDG_CACHE_HOME'] ??
                        p.join(
                            Platform.environment['HOME'] ??
                                Directory.systemTemp.path,
                            '.cache'),
                    'Cepheus',
                    'geocoding'));

  final Uri endpoint;
  final Directory cacheDirectory;
  final Duration minimumInterval, timeout;
  final bool enabled;
  final _inflight = <String, Future<Json>>{};
  final _memory = <String, Json>{};
  Future<void> _tail = Future.value();

  String _key(String name, String region, String? country) => sha256
      .convert(utf8.encode(jsonEncode([
        2,
        endpoint.toString(),
        name.trim(),
        region.trim(),
        country?.toUpperCase()
      ])))
      .toString();

  Json? cached(String name, {String region = '', String? country}) =>
      enabled ? _read(_key(name, region, country)) : {'status': 'disabled'};

  Future<Json> search(String name,
      {String region = '', String? country}) async {
    name = name.trim();
    region = region.trim();
    country = country?.toUpperCase();
    if (!enabled) return {'status': 'disabled'};
    if (name.isEmpty ||
        name.length > 160 ||
        region.length > 160 ||
        country != null && !RegExp(r'^[A-Z]{2}$').hasMatch(country)) {
      return {'status': 'not_found'};
    }
    final key = _key(name, region, country);
    final saved = _read(key);
    if (saved != null) return saved;
    return _inflight.putIfAbsent(key, () async {
      final previous = _tail, done = Completer<void>();
      _tail = done.future;
      await previous;
      try {
        return await _lookup(key, name, region, country);
      } finally {
        _inflight.remove(key);
        done.complete();
      }
    });
  }

  Json? _read(String key) {
    try {
      final value = _memory[key] ??
          jsonDecode(File(p.join(cacheDirectory.path, '$key.json'))
              .readAsStringSync()) as Json;
      if ((value['expires'] as num) <= DateTime.now().millisecondsSinceEpoch)
        return null;
      return Map<String, dynamic>.from(value['result'] as Map);
    } on Object {
      return null;
    }
  }

  Future<Json> _lookup(
      String key, String name, String region, String? country) async {
    RandomAccessFile? lock;
    File? rateStamp;
    var attempted = false;
    final client = HttpClient()..connectionTimeout = timeout;
    client.findProxy = (uri) =>
        ['localhost', '127.0.0.1', '::1'].contains(uri.host)
            ? 'DIRECT'
            : HttpClient.findProxyFromEnvironment(uri);
    Json result;
    try {
      await cacheDirectory.create(recursive: true);
      // A shared lock/rate timestamp also serializes different Cepheus servers
      // using this cache. No autocomplete, polling searches or bulk geocoding.
      final provider =
          sha256.convert(utf8.encode(endpoint.toString())).toString();
      lock = await File(p.join(cacheDirectory.path, '$provider.lock'))
          .open(mode: FileMode.append);
      await lock.lock(FileLock.blockingExclusive).timeout(timeout);
      final cached = _read(key);
      if (cached != null) return cached;
      final stamp = File(p.join(cacheDirectory.path, '$provider.last'));
      rateStamp = stamp;
      final previous =
          stamp.existsSync() ? int.tryParse(stamp.readAsStringSync()) ?? 0 : 0;
      final delay = previous +
          minimumInterval.inMilliseconds -
          DateTime.now().millisecondsSinceEpoch;
      if (delay > 0) await Future<void>.delayed(Duration(milliseconds: delay));
      await stamp.writeAsString('${DateTime.now().millisecondsSinceEpoch}');
      final uri = endpoint.replace(queryParameters: {
        ...endpoint.queryParameters,
        'q': [name, region].where((part) => part.isNotEmpty).join(' '),
        'limit': '5',
        if (country != null) 'countrycode': country,
      });
      attempted = true;
      final request = await client.getUrl(uri).timeout(timeout);
      request.followRedirects = false;
      request.headers.set(HttpHeaders.userAgentHeader,
          'Cepheus/$cepheusVersion (on-demand place info)');
      request.headers.set(HttpHeaders.acceptHeader, 'application/json');
      final response = await request.close().timeout(timeout);
      if (response.statusCode != 200)
        throw const HttpException('Geocoder unavailable');
      final bytes = <int>[];
      await for (final chunk in response.timeout(timeout)) {
        if (bytes.length + chunk.length > 256 * 1024)
          throw const FormatException('Geocoder response too large');
        bytes.addAll(chunk);
      }
      final body = jsonDecode(utf8.decode(bytes));
      if (body is! Map || body['features'] is! List)
        throw const FormatException('Invalid geocoder response');
      final candidates = <Json>[];
      for (final feature in (body['features'] as List).take(10)) {
        if (feature is! Map) continue;
        final props = feature['properties'], geometry = feature['geometry'];
        if (props is! Map || geometry is! Map || geometry['type'] != 'Point')
          continue;
        final point = geometry['coordinates'];
        if (point is! List ||
            point.length < 2 ||
            !validCoordinates(point[1], point[0]) ||
            !['city', 'county', 'district', 'locality', 'state', 'country']
                .contains(props['type']) ||
            country != null &&
                props['countrycode']?.toString().toUpperCase() != country)
          continue;
        final label = props['name'];
        if (label is! String || label.isEmpty || label.length > 240) continue;
        final sourceType =
            {'N': 'node', 'W': 'way', 'R': 'relation'}[props['osm_type']];
        final sourceId = props['osm_id'];
        if (sourceType == null || sourceId is! int || sourceId <= 0) continue;
        final description = [
          label,
          props['city'],
          props['county'],
          props['state'],
          props['country']
        ]
            .whereType<String>()
            .where((value) => value.isNotEmpty)
            .toSet()
            .join(' · ');
        final extent = props['extent'];
        final bounds = extent is List &&
                extent.length == 4 &&
                extent.every((value) => value is num && value.isFinite)
            ? extent
            : null;
        bool contains(dynamic box, num lat, num lon) =>
            box is List &&
            lon >= box[0] &&
            lon <= box[2] &&
            lat >= box[3] &&
            lat <= box[1];
        if (candidates.any((item) =>
            item['name'] == label &&
            item['description'] == description &&
            (((item['latitude'] as num) - (point[1] as num)).abs() < .02 &&
                    ((item['longitude'] as num) - (point[0] as num)).abs() <
                        .02 ||
                contains(item['bounds'], point[1], point[0]) ||
                contains(bounds, item['latitude'], item['longitude']))))
          continue;
        candidates.add({
          'name': label,
          'description': description,
          'latitude': point[1],
          'longitude': point[0],
          'source': 'https://www.openstreetmap.org/$sourceType/$sourceId',
          if (bounds != null) 'bounds': bounds
        });
      }
      String normalized(String value) => value
          .toLowerCase()
          .replaceAll(RegExp(r'[\s·]'), '')
          .replaceFirst(RegExp(r'(市|县|区|镇|乡|郡)$'), '');
      final exact = candidates
          .where((candidate) =>
              normalized(candidate['name'] as String) == normalized(name))
          .toList();
      result = {
        'status': exact.length == 1
            ? 'matched'
            : candidates.isEmpty
                ? 'not_found'
                : 'ambiguous',
        'query': [name, region].where((part) => part.isNotEmpty).join(' '),
        'provider': 'Photon / OpenStreetMap',
        'attribution': '© OpenStreetMap contributors',
        'attributionUrl': 'https://www.openstreetmap.org/copyright',
        'fetchedAt': DateTime.now().toUtc().toIso8601String(),
        'candidates': candidates.take(3).toList(),
        if (exact.length == 1) 'match': exact.single
      };
      await _save(key, result);
    } on Object {
      result = {'status': 'unavailable', 'query': name};
      await _save(key, result);
    } finally {
      client.close(force: true);
      if (attempted && rateStamp != null) {
        try {
          await rateStamp
              .writeAsString('${DateTime.now().millisecondsSinceEpoch}');
        } on Object {/* Cache may have become read-only. */}
      }
      if (lock != null) {
        try {
          await lock.unlock();
        } on Object {/* Failed lock acquisition. */}
        await lock.close();
      }
    }
    return result;
  }

  Future<void> _save(String key, Json result) async {
    final ttl = result['status'] == 'matched' || result['status'] == 'ambiguous'
        ? const Duration(days: 30)
        : result['status'] == 'not_found'
            ? const Duration(days: 1)
            : const Duration(minutes: 1);
    final entry = {
      'expires': DateTime.now().add(ttl).millisecondsSinceEpoch,
      'result': result
    };
    _memory.remove(key);
    _memory[key] = entry;
    if (_memory.length > 128) _memory.remove(_memory.keys.first);
    try {
      await File(p.join(cacheDirectory.path, '$key.json'))
          .writeAsString(jsonEncode(entry));
    } on Object {/* Read-only cache still works in memory. */}
  }
}

bool validCoordinates(dynamic latitude, dynamic longitude) =>
    latitude is num &&
    longitude is num &&
    latitude.isFinite &&
    longitude.isFinite &&
    latitude.abs() <= 85.05112878 &&
    longitude.abs() <= 180;
