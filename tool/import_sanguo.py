"""Import the public-domain 120-chapter novel; never synthesize missing text.

pip install -r tool/sanguo-requirements.txt
python tool/import_sanguo.py
The downloaded HTML cache stays in .dart_tool; source metadata accompanies .cep.
"""

from __future__ import annotations

import concurrent.futures
import hashlib
import json
from pathlib import Path
import re
import sys
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.dart_tool/sanguo-python'))
from bs4 import BeautifulSoup
from opencc import OpenCC
import requests

CACHE = ROOT / '.dart_tool/sanguo-source'
DEST = ROOT / 'examples/三国演义'
BASE = 'https://zh.wikisource.org/zh-hans/三國演義'
CONVERT = OpenCC('t2s')
HEADERS = {'User-Agent': 'CepheusKnowledgeExample/0.2 (public-domain literature import)'}


def fetch(key: str, url: str) -> str:
    file = CACHE / (key + '.html')
    if not file.exists():
        response = requests.get(url, timeout=60, headers=HEADERS)
        response.raise_for_status()
        response.encoding = 'utf-8'
        if 'mw-parser-output' not in response.text:
            raise ValueError(f'Missing source content: {url}')
        file.write_text(response.text, encoding='utf-8')
    return file.read_text(encoding='utf-8')


def chapter(number: int, label: str) -> dict:
    url = f'{BASE}/第{number:03d}回'
    html = fetch(f'{number:03d}', url)
    body = BeautifulSoup(html, 'html.parser').select_one('#mw-content-text .mw-parser-output')
    # Some chapters wrap the same paragraph stream in Wikisource's prose div.
    for wrapper in body.select('div.prose'):
        wrapper.unwrap()
    paragraphs = []
    for node in body.children:
        if node.name in ('p', 'dl', 'blockquote') or (
            node.name == 'div' and 'poem' in node.get('class', [])
        ):
            # Exclude template/navigation text; retain narrative and verse.
            for note in node.select('.reference, .mw-editsection, .noprint'):
                note.decompose()
            text = node.get_text('\n' if node.name == 'dl' else '', strip=False)
            text = CONVERT.convert(text).strip()
            if text:
                paragraphs.append(text)
    text = '\n'.join(line if line.strip() else '' for line in '\n\n'.join(paragraphs).splitlines())
    if len(text) < 2000:
        raise ValueError(f'Chapter {number} is incomplete: {len(text)} characters')
    revision = re.search(r'"wgRevisionId":(\d+)', html)
    return {
        'number': number, 'title': CONVERT.convert(label), 'url': url,
        'revision': int(revision[1]) if revision else None,
        'text': text, 'characters': len(text),
        'sha256': hashlib.sha256(text.encode('utf-8')).hexdigest(),
    }


def quoted(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def main() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    (DEST / '回目').mkdir(parents=True, exist_ok=True)
    index = BeautifulSoup(fetch('index', BASE), 'html.parser')
    labels = {}
    for link in index.select('.mw-parser-output a'):
        match = re.search(r'第(\d{3})回', link.get('title', ''))
        if match:
            labels[int(match[1])] = link.parent.get_text(' ', strip=True)
    if sorted(labels) != list(range(1, 121)):
        raise ValueError('Source table of contents must contain exactly chapters 1–120')
    chapters = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        pending = [pool.submit(chapter, number, labels[number]) for number in range(1, 121)]
        for completed in concurrent.futures.as_completed(pending):
            result = completed.result()
            chapters.append(result)
            if len(chapters) % 20 == 0:
                print(f'Fetched {len(chapters)}/120 chapters', flush=True)
    chapters.sort(key=lambda value: value['number'])
    for entry in chapters:
        number = entry['number']
        lines = [f'回目 回目{number:03d}', f'  序号: {number}',
                 f'  名称: {quoted(entry["title"])}', '  所属作品: @三国演义',
                 '  版本: 毛纶毛宗岗评改一百二十回本',
                 f'  来源链接: {quoted(entry["url"])}',
                 f'  文本校验: {quoted(entry["sha256"])}',
                 f'  正文字数: {entry["characters"]}']
        if entry['revision']:
            lines.append(f'  来源修订号: {entry["revision"]}')
        if number > 1:
            lines.append(f'  上一回: @回目{number-1:03d}')
        if number < 120:
            lines.append(f'  下一回: @回目{number+1:03d}')
        lines.extend(['  正文: |', *['    ' + line for line in entry['text'].splitlines()]])
        (DEST / '回目' / f'{number:03d}.cep').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    manifest = {
        'work': '三国演义', 'source': BASE,
        'edition': '毛纶毛宗岗评改一百二十回本',
        'fetchedAt': datetime.now(timezone.utc).isoformat(),
        'textRights': 'Ancient novel text is public domain; site templates and modern appendix prose are excluded.',
        'normalization': 'Wikisource zh-hans rendering, OpenCC t2s, outer paragraph whitespace trimmed and whitespace-only lines cleared for Cepheus block strings; source HTML cached separately.',
        'chapterCount': len(chapters), 'totalCharacters': sum(c['characters'] for c in chapters),
        'chapters': [{key: value for key, value in c.items() if key != 'text'} for c in chapters],
    }
    (DEST / 'source-manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (CACHE / 'chapters.json').write_text(json.dumps(chapters, ensure_ascii=False), encoding='utf-8')
    print(f'Imported {len(chapters)} full chapters, {manifest["totalCharacters"]} characters', flush=True)


if __name__ == '__main__':
    main()
