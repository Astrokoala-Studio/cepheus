import 'dart:convert';
import 'dart:io';

import 'package:cepheus/cepheus.dart';
import 'package:cepheus/src/model_browser.dart';
import 'package:path/path.dart' as p;
import 'verify.dart' show check, expectError;

Future<void> main() async {
  final root =
      await Directory.systemTemp.createTemp('cepheus-local-relations-');
  final host = ProjectHost(root);
  try {
    final file = File(p.join(root.path, 'facts.cep'));
    const facts = '''Faction F0
  name: Zero
Faction F1
  name: One
Faction F2
  name: Two
Person P0
  affiliations: [@F0, @F1]
Person P1
  affiliations: @F0
Person P2
  affiliations: [@F0, @F0]
Person P3
  affiliations: "@F0"
Person P4
  affiliations: null
  team:
    home: @F1
  "literal.dot": @F2
''';
    file.writeAsStringSync(facts);
    final browser = ModelBrowser(host);
    final rule = <String, dynamic>{
      'id': 'people',
      'name': 'Related people',
      'targetType': 'Person',
      'property': ['affiliations'],
      'display': 'list'
    };
    final rules = jsonEncode([rule]);
    final columns = jsonEncode([
      ['name'],
      {'relation': 'people'}
    ]);
    final initial = host.status(), revision = initial['revision'];
    final options =
        browser.read({'mode': 'relation-options', 'type': 'Faction'});
    check(
        options['targetType'] == 'Person' &&
            options['fields'][0]['property'][0] == 'affiliations' &&
            options['fields'][0]['matchesSource'] == true,
        'Discovery suggests incoming types and reference fields matching the selected type');
    final result = browser.read({
      'type': 'Faction',
      'relations': rules,
      'columns': columns,
      'scroll': '1'
    });
    final rows = (result['items'] as List).cast<Json>();
    final first =
        rows.singleWhere((record) => record['id'] == 'F0')['values'][1];
    check(
        first['matchCount'] == 3 &&
            first['value'].length == 3 &&
            first['value'][0][r'$ref'] == 'P0',
        'Reverse relations combine scalar and list references and deduplicate each person');
    check(
        rows.singleWhere((record) => record['id'] == 'F2')['values'][1]
                ['matchCount'] ==
            0,
        'Plain @text and null do not create relations');
    check(
        result['columns'][1]['relation'] == 'people' &&
            result['columns'][1]['coverageRate'] == 2 / 3,
        'Virtual columns retain their own identity and observed coverage');
    final schema = browser.read({
      'mode': 'schema',
      'type': 'Faction',
      'relations': rules,
      'columns': columns
    });
    final profile = (schema['fields'] as List).singleWhere(
        (field) => field['relation'] == 'people',
        orElse: () => <String, dynamic>{});
    check(
        profile['name'] == 'Related people' &&
            profile['references']['targets'][0]['type'] == 'Person',
        'Virtual schema fields expose typed reference profiles without factual property paths');
    final countRule = {...rule, 'display': 'count'};
    final counts = browser.read({
      'mode': 'schema',
      'type': 'Faction',
      'relations': jsonEncode([countRule]),
      'columns': columns
    });
    final countProfile = (counts['fields'] as List)
        .singleWhere((field) => field['relation'] == 'people');
    check(
        (countProfile['numeric']['mean'] - 4 / 3).abs() < 1e-9 &&
            countProfile['numeric']['min'] == 0,
        'Count display includes zero matches and supports numeric statistics');
    final sorted = browser.read({
      'type': 'Faction',
      'relations': rules,
      'columns': columns,
      'sort': jsonEncode({
        'field': {'relation': 'people'},
        'direction': -1
      })
    });
    check(
        canonical(
                (sorted['items'] as List).map((item) => item['id']).toList()) ==
            canonical(['F0', 'F1', 'F2']),
        'Related list columns sort by full relation count');
    final filtered = browser.read({
      'type': 'Person',
      'related': jsonEncode({
        'property': ['affiliations'],
        'id': 'F0'
      })
    });
    check(filtered['total'] == 3,
        'Related-count drill-down returns exactly the matching targets');
    for (final entry in [
      (['team', 'home'], 'F1'),
      (['literal.dot'], 'F2')
    ]) {
      final nested = browser.read({
        'type': 'Faction',
        'relations': jsonEncode([
          {...rule, 'property': entry.$1}
        ]),
        'columns': columns
      });
      check(
          (nested['items'] as List).singleWhere(
                      (record) => record['id'] == entry.$2)['values'][1]
                  ['matchCount'] ==
              1,
          'Local relation matching preserves nested and literal dotted paths');
    }
    expectError('INVALID_QUERY',
        () => browser.read({'columns': '[{"relation":"unknown"}]'}));
    expectError(
        'INVALID_QUERY',
        () => browser.read({
              'relations': jsonEncode([rule, rule])
            }));
    check(
        host.status()['revision'] == revision &&
            file.readAsStringSync() == facts,
        'Relation evaluation never writes facts or creates a model revision');
    stdout.writeln(
        'Local browser relations: OK (discovery, reverse references, counts, schema, sorting, drill-down, path identity, read-only model)');
  } finally {
    await host.close();
    await root.delete(recursive: true);
  }
}
