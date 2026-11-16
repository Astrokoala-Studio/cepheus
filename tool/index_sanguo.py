"""Ground candidate names in the imported novel and project explicit relations.

Run after import_sanguo.py. Candidate roster prose is never copied into records.
Literal name hits are retrieval evidence, not claims of participation or identity.
"""
from __future__ import annotations
from collections import Counter, defaultdict
import json
from pathlib import Path
import re
import sys

from import_sanguo import ROOT, DEST, CACHE, BASE, CONVERT, fetch, quoted
from bs4 import BeautifulSoup

AMBIGUOUS = {
    '张温': {'张温_汉': [8], '张温_吴': [38, 43, 86]},
    '张虎': {'张虎_黄祖': [7], '张虎_魏': [98, 100, 102, 103, 106]},
    '张南': {'张南_袁': [33, 41, 48], '张南_蜀': [81, 82, 83, 84, 85]},
    '马忠': {'马忠_吴': list(range(75, 86)), '马忠_蜀': list(range(87, 121))},
    '刘岱': {'刘岱_兖州': [5], '刘岱_曹将': [22]},
    '李丰': {'李丰_袁术': [17], '李丰_蜀': [94, 101], '李丰_魏': [109, 110]},
    '邓贤': {'邓贤_刘璋': [60, 61, 62], '邓贤_孟达': [94, 95]},
    '许昌': {'许昌_会稽': [2]},
    # The appendix duplicates these rows without enough identity evidence.
    '王颀': {}, '蔡勋': {},
    '刘氏': {}, '曹氏': {}, '王氏': {}, '李氏': {}, '杨氏': {}, '徐氏': {},
    '郭夫人': {},
}
ALIASES = {
    '汉灵帝': ['灵帝'], '汉少帝': ['少帝'], '刘协': ['刘协', '献帝', '汉献帝'],
    '刘备': ['刘备', '玄德'], '关羽': ['关羽', '云长'], '张飞': ['张飞', '翼德'],
    '曹操': ['曹操', '孟德'], '诸葛亮': ['诸葛亮', '孔明'], '赵云': ['赵云', '子龙'],
    '徐庶': ['徐庶', '单福', '元直'], '庞统': ['庞统', '士元'],
    '曹叡': ['曹叡', '曹睿'], '朱隽': ['朱隽', '朱儁', '朱俊'],
    '孙夫人': ['孙夫人'], '糜竺': ['糜竺', '麋竺'], '糜芳': ['糜芳', '麋芳'],
    '糜夫人': ['糜夫人', '麋夫人'], '钟会': ['钟会', '锺会'], '钟繇': ['钟繇', '锺繇'],
}
CANONICAL = {'刘宏': '汉灵帝', '刘辩': '汉少帝', '孙仁': '孙夫人',
             '麋竺': '糜竺', '麋芳': '糜芳', '麋夫人': '糜夫人', '朱儁': '朱隽',
             '朱俊': '朱隽', '曹睿': '曹叡', '杨弘': '杨大将'}
RARE_FORMS = {'𬘭': '綝', '𫖮': '顗', '𬘘': '紞', '𪻺': '璋', '锺': '钟'}


def canonical(value):
    for old, new in RARE_FORMS.items():
        value = value.replace(old, new)
    return CANONICAL.get(value, value)


def catalog(include_index=False):
    records = {}
    for file in sorted(DEST.rglob('*.cep')):
        if '索引' in file.parts and not include_index:
            continue
        if file.name.startswith('语义关系-'):
            continue
        current = None
        for line in file.read_text(encoding='utf-8').splitlines():
            if line.lstrip().startswith('#'):
                continue
            head = re.fullmatch(r'(\S+) (\S+)', line)
            if head:
                kind, name = head.groups()
                item = records.setdefault(name, {'type': kind, 'props': {}, 'refs': defaultdict(set)})
                if kind != item['type']:
                    raise ValueError(f'Category collision for {name}')
                current = item
            elif current is not None and re.match(r'^  [^ ]', line) and ': ' in line:
                field, value = line.strip().split(': ', 1)
                if value.startswith('[') or value.startswith('@'):
                    current['refs'][field].update(re.findall(r'@([^\s,\]]+)', value))
                try:
                    current['props'][field] = json.loads(value)
                except (ValueError, TypeError):
                    current['props'][field] = value
    return records


def write_chunks(prefix, blocks):
    directory = DEST / '索引'
    directory.mkdir(exist_ok=True)
    for old in directory.glob(prefix + '-*.cep'):
        if DEST.resolve() not in old.resolve().parents:
            raise ValueError('Index cleanup escaped project')
        old.unlink()
    chunks, pending, size = [], [], 0
    for block in blocks:
        block_size = len(block.encode('utf-8'))
        if pending and size + block_size > 600000:
            chunks.append(''.join(pending)); pending, size = [], 0
        pending.append(block); size += block_size
    if pending:
        chunks.append(''.join(pending))
    for number, content in enumerate(chunks, 1):
        (directory / f'{prefix}-{number:03d}.cep').write_text(content, encoding='utf-8')


def main():
    chapters = json.loads((CACHE / 'chapters.json').read_text(encoding='utf-8'))
    all_text = ''.join(chapter['text'] for chapter in chapters)
    existing = catalog()
    names = {name: {name, obj['props'].get('名称', name)}
             for name, obj in existing.items() if obj['type'] == '人物'}
    for name, variants in names.items():
        cited = existing[name]['props'].get('原文称呼', [])
        if isinstance(cited, str):
            cited = [cited]
        variants.update(value for value in cited if isinstance(value, str))
    html = fetch('people', BASE + '/附錄4')
    soup = BeautifulSoup(html, 'html.parser')
    rejected = set()
    candidates = set()
    for table in soup.select('#mw-content-text table'):
        first = table.find('tr')
        if not first or not first.get_text(strip=True).startswith('姓名'):
            continue
        for row in table.find_all('tr')[1:]:
            cells = row.find_all(['td', 'th'], recursive=False)
            if not cells:
                continue
            raw = CONVERT.convert(cells[0].get_text(' ', strip=True))
            label = re.split(r'[ （(]', raw)[0]
            name = canonical(label)
            candidates.add(name)
            if name in AMBIGUOUS:
                continue
            variants = {label, name, CONVERT.convert(name)} | set(ALIASES.get(name, []))
            if any(variant in chapter['text'] for variant in variants for chapter in chapters):
                names.setdefault(name, set()).update(variants)
            else:
                rejected.add(name)
    for name, variants in ALIASES.items():
        if name in names:
            names[name].update(variants)
    for label, actors in AMBIGUOUS.items():
        names.pop(label, None)
        for actor in actors:
            if actor in existing:
                names[actor] = {label}
    profiles_without_hits, blocks, indexed = [], [], {}
    for name, variants in sorted(names.items()):
        allowed = None
        if '_' in name:
            if name.split('_')[0] in AMBIGUOUS and name in AMBIGUOUS[name.split('_')[0]]:
                allowed = AMBIGUOUS[name.split('_')[0]][name]
            else:
                allowed = [int(chapter[-3:]) for chapter in existing[name]['refs'].get('相关回目', [])]
        if name == '汉少帝':
            allowed = list(range(1, 6)) # Later '少帝' can denote other rulers.
        if name not in all_text and existing.get(name, {}).get('props', {}).get('原文称呼'):
            allowed = [int(chapter[-3:]) for chapter in existing[name]['refs'].get('相关回目', [])]
        hits, total, excerpt, matched = [], 0, None, set()
        for chapter in chapters:
            if allowed is not None and chapter['number'] not in allowed:
                continue
            chapter_count = 0
            for variant in sorted(variants, key=len, reverse=True):
                if not variant or variant not in chapter['text']:
                    continue
                matched.add(variant)
                chapter_count += chapter['text'].count(variant)
                if excerpt is None:
                    position = chapter['text'].index(variant)
                    excerpt = chapter['text'][max(0, position-30):position+len(variant)+65].replace('\n', '')
            if chapter_count:
                hits.append(chapter['number']); total += chapter_count
        if not hits:
            profiles_without_hits.append(name); continue
        indexed[name] = hits
        lines = [f'人物 {name}']
        if name not in existing or '名称' not in existing[name]['props']:
            lines.extend([f'  名称: {quoted(name)}', '  建模层级: 原文姓名索引'])
        lines.extend([
            '  全文姓名命中回目: [' + ', '.join(f'@回目{n:03d}' for n in hits) + ']',
            f'  首次姓名命中回目: @回目{hits[0]:03d}',
            f'  索引匹配称呼: {json.dumps(sorted(matched), ensure_ascii=False)}',
            f'  索引原文例句: {quoted(excerpt)}',
            f'  索引原文链接: {quoted(f"{BASE}/第{hits[0]:03d}回")}',
        ])
        if allowed is not None:
            lines.append('  同名检索说明: 姓名相同但身份不同，仅在已核实的身份回目中匹配')
        blocks.append('\n'.join(lines) + '\n\n')
    for label, actors in AMBIGUOUS.items():
        hits = [c['number'] for c in chapters if label in c['text']]
        if not hits:
            continue
        lines = [f'人名索引 人名_{label}', f'  称呼: {label}',
                 '  姓名消歧: 字面同名或人地同形不自动合并为同一对象，需结合回目与语境',
                 '  全文命中回目: [' + ', '.join(f'@回目{n:03d}' for n in hits) + ']']
        known = [actor for actor in actors if actor in existing]
        if known:
            lines.append('  对应人物: [' + ', '.join('@' + actor for actor in known) + ']')
        blocks.append('\n'.join(lines) + '\n\n')
    write_chunks('人物姓名索引', blocks)

    records = catalog(include_index=True)
    edges = defaultdict(set)
    for source, record in records.items():
        if record['type'] == '关系':
            continue # Groups remain explicit memberships, never pairwise edges.
        for field, targets in record['refs'].items():
            for target in targets:
                if target not in records or records[target]['type'] == '关系':
                    continue
                edges[(source, target)].add(field)
                if records[target]['type'] == '回目' and field in ('回目', '相关回目'):
                    edges[(target, source)].add('本回关联' + record['type'])
                elif records[target]['type'] == '回目' and field == '全文姓名命中回目':
                    edges[(target, source)].add('原文提及姓名')
    by_source = defaultdict(list)
    for (source, target), meanings in sorted(edges.items()):
        by_source[source].append((target, sorted(meanings)))
    relation_blocks = []
    for source, targets in sorted(by_source.items()):
        lines = [f'{records[source]["type"]} {source}', '  关系']
        for target, meanings in targets:
            lines.extend(['    @' + target, '      语义类型: ' + json.dumps(meanings, ensure_ascii=False)])
        relation_blocks.append('\n'.join(lines) + '\n\n')
    write_chunks('语义关系', relation_blocks)
    coverage = {
        'edition': '毛评本一百二十回', 'fullTextChapters': len(chapters),
        'fullTextCharacters': sum(c['characters'] for c in chapters),
        'enrichedPeople': sum(r['type'] == '人物' and isinstance(r['props'].get('简介'), str) for r in existing.values()),
        'indexedPeople': len(indexed), 'candidateNames': len(candidates),
        'candidateRoster': BASE + '/附錄4',
        'candidatePolicy': 'Candidate names only; no appendix biographies imported. Inclusion requires a literal primary-text name or documented alias hit.',
        'literalHitSemantics': 'A name occurrence is not evidence of attendance, first appearance, a unique identity, or historical truth. Alias counts may overlap.',
        'sameNamePolicy': 'Qualified character IDs use audited chapter ranges; neutral name-index objects retain ambiguous spelling without merging people.',
        'unmatchedCandidatesNotImported': sorted(rejected),
        'profilesWithoutLiteralHits': profiles_without_hits,
        'entityCounts': dict(sorted(Counter(r['type'] for r in records.values()).items())),
        'directedRelations': len(edges),
    }
    (DEST / 'coverage.json').write_text(json.dumps(coverage, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({key: value for key, value in coverage.items() if key not in ('unmatchedCandidatesNotImported',)}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
