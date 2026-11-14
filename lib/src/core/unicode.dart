import 'unicode_data.dart';
export 'unicode_data.dart' show modelUnicodeVersion;

bool _inRanges(int code, List<int> ranges) {
  var lo = 0, hi = ranges.length ~/ 2;
  while (lo < hi) {
    final mid = (lo + hi) ~/ 2;
    if (code < ranges[mid * 2]) {
      hi = mid;
    } else if (code > ranges[mid * 2 + 1]) {
      lo = mid + 1;
    } else {
      return true;
    }
  }
  return false;
}

bool validIdentifier(String name) {
  final codes = name.runes.toList();
  return codes.isNotEmpty &&
      _inRanges(codes.first, xidStart) &&
      codes.skip(1).every((code) => _inRanges(code, xidContinue));
}

String normalizeNfc(String text) {
  final decomposed = <int>[];
  void add(int code) {
    final hangul = code - 0xac00;
    if (hangul >= 0 && hangul < 11172) {
      decomposed.add(0x1100 + hangul ~/ 588);
      decomposed.add(0x1161 + (hangul % 588) ~/ 28);
      if (hangul % 28 != 0) decomposed.add(0x11a7 + hangul % 28);
    } else if (unicodeDecomp.containsKey(code)) {
      for (final part in unicodeDecomp[code]!) {
        add(part);
      }
    } else {
      decomposed.add(code);
    }
  }

  for (final code in text.runes) {
    add(code);
  }
  for (var i = 1; i < decomposed.length; i++) {
    final cc = unicodeCombining[decomposed[i]] ?? 0;
    if (cc == 0) continue;
    var j = i;
    while (j > 0 && (unicodeCombining[decomposed[j - 1]] ?? 0) > cc) {
      final prior = decomposed[j - 1];
      decomposed[j - 1] = decomposed[j];
      decomposed[j] = prior;
      j--;
    }
  }
  if (decomposed.isEmpty) return '';
  final result = <int>[decomposed.first];
  var starter = 0, lastClass = unicodeCombining[decomposed.first] ?? 0;
  for (final code in decomposed.skip(1)) {
    final cc = unicodeCombining[code] ?? 0, first = result[starter];
    int? composed;
    if (first >= 0x1100 && first < 0x1113 && code >= 0x1161 && code < 0x1176) {
      composed = 0xac00 + (first - 0x1100) * 588 + (code - 0x1161) * 28;
    } else if (first >= 0xac00 &&
        first < 0xd7a4 &&
        (first - 0xac00) % 28 == 0 &&
        code > 0x11a7 &&
        code < 0x11c3) {
      composed = first + code - 0x11a7;
    } else {
      composed = unicodeCompose[first * 0x110000 + code];
    }
    if (composed != null && (lastClass == 0 || lastClass < cc)) {
      result[starter] = composed;
    } else {
      if (cc == 0) starter = result.length;
      result.add(code);
      lastClass = cc;
    }
  }
  return String.fromCharCodes(result);
}
