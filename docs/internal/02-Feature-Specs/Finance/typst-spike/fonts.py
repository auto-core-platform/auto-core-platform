from pathlib import Path
import json, hashlib
from fontTools.ttLib import TTFont

base = Path('../../apps/core-api/src/document-branding/assets')
manifest = json.loads((base/'font-manifest.json').read_bytes())
Path('fonts').mkdir(exist_ok=True)
for face in ('Regular','Bold'):
    source = base/f'NotoSans-{face}.woff2'
    assert manifest['files'][source.name] == 'sha256:'+hashlib.sha256(source.read_bytes()).hexdigest()
    font = TTFont(source, recalcTimestamp=False)
    font.flavor = None
    font.save(f'fonts/{face}.ttf')
