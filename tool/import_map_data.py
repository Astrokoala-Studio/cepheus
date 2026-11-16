"""Build the small, offline physical basemap. No tiles or political boundaries.

Natural Earth data is public domain. The pinned upstream revision and download
checksums are retained in the generated file for reproducibility.
"""
import hashlib
import json
import math
from pathlib import Path
import urllib.request

REVISION = 'ca96624a56bd078437bca8184e78163e5039ad19'
ROOT = Path(__file__).resolve().parents[1]


def simplify(points, tolerance=0.025):
    if len(points) <= 2:
        return points
    ax, ay = points[0]
    bx, by = points[-1]
    dx, dy = bx - ax, by - ay
    length = dx * dx + dy * dy
    maximum, index = 0, 0
    for i, (x, y, *_) in enumerate(points[1:-1], 1):
        t = min(1, max(0, ((x - ax) * dx + (y - ay) * dy) / length)) if length else 0
        distance = math.hypot(x - ax - t * dx, y - ay - t * dy)
        if distance > maximum:
            maximum, index = distance, i
    if maximum <= tolerance:
        return [points[0], points[-1]]
    return simplify(points[:index + 1], tolerance)[:-1] + simplify(points[index:], tolerance)


def coordinates(value):
    if not value:
        return []
    if isinstance(value[0][0], (int, float)):
        result = simplify(value)
        if value[0] == value[-1] and len(result) < 4:
            result = value
        return [[round(p[0], 3), round(p[1], 3)] for p in result]
    return [coordinates(child) for child in value]


result = {'source': 'Natural Earth', 'revision': REVISION,
          'license': 'Public domain', 'scale': '1:50m; simplified to 0.025 degrees',
          'url': 'https://www.naturalearthdata.com/about/terms-of-use/', 'downloads': {}}
for key, filename in [('land', 'ne_50m_land'), ('rivers', 'ne_50m_rivers_lake_centerlines')]:
    url = f'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/{REVISION}/geojson/{filename}.geojson'
    raw = urllib.request.urlopen(url, timeout=60).read()
    result['downloads'][key] = {'url': url, 'sha256': hashlib.sha256(raw).hexdigest()}
    features = json.loads(raw)['features']
    result[key] = {'type': 'GeometryCollection', 'geometries': [
        {'type': feature['geometry']['type'], 'coordinates': coordinates(feature['geometry']['coordinates'])}
        for feature in features]}
target = ROOT / 'ui/src/map-basemap.json'
target.write_text(json.dumps(result, separators=(',', ':')) + '\n', encoding='utf-8')
print(f'{target}: {target.stat().st_size:,} bytes')
