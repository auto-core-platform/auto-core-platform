from pathlib import Path
import json, hashlib, shutil
from PIL import Image
fixtures=json.loads(Path('fixtures.json').read_bytes())
for name in ('invoice','credit'):
    data=fixtures[name]
    item=data.pop('sample')
    data['items']=[dict(item,description=item['description'].replace('001',f'{i:03}')) for i in range(1,101)]
    Path(name+'.json').write_text(json.dumps(data,ensure_ascii=False),encoding='utf8')
for k in ('invoice','credit','margin'):
    root=Path(k)
    root.mkdir(exist_ok=True)
    src='credit' if k=='credit' else 'invoice'
    d=json.loads(Path(src+'.json').read_bytes())
    logo=Path('logo.png').read_bytes()
    assert hashlib.sha256(logo).hexdigest()==d['branding']['logo']['sha256']
    assert Image.open('logo.png').getchannel('A').getextrema()[0]==0
    (root/'logo.png').write_bytes(logo)
    d['notes']+='\n#panic("STOP") $ @ [ ] \\ #read("secret")\nLiteral zweite Zeile'
    if k=='margin':
        d.update(tax_mode='MARGIN_SCHEME',invoice_number='RE-MARGIN-100',total_gross='10000.00',total_net=None,total_tax=None,tax_breakdown=[])
        for item in d['items']:
            item['tax_rate']=None
    (root/'snapshot.json').write_text(json.dumps(d,ensure_ascii=False),encoding='utf8')
    shutil.copy('standard-v1.typ',root/'main.typ')
