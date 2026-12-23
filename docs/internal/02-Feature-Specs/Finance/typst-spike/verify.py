from pathlib import Path
import json, hashlib, re
from lxml import etree as E
import pikepdf as p
import pypdfium2 as f

def sha(b):
    return hashlib.sha256(b).hexdigest()

for k in ('invoice','credit','margin'):
    d=json.loads(Path(k,'snapshot.json').read_bytes())
    name='typst-'+k+('-fx' if k!='margin' else '')+'.pdf'
    a=p.open(name)
    pages=f.PdfDocument(name)
    content=[page.get_textpage().get_text_bounded() for page in pages]
    full='\n'.join(content)
    assert len(content)>1 and d['invoice_number'] in full
    for i,page in enumerate(content,1):
        assert f'Seite {i} von {len(content)}' in page, (i,ascii(page[-160:]))
        assert page.count('Beschreibung')==1 and 'Workshop & North' in page and 'Werkstatt Service' in page
        resources=a.pages[i-1].Resources
        assert any('/SMask' in obj for _,obj in resources.XObject.items())
        for _,font in resources.Font.items():
            assert 'NotoSans' in str(font.BaseFont)
    assert re.findall(r'Fixture line (\d{3})',full)==[f'{i:03}' for i in range(1,101)]
    assert full.count('protected')==600
    for line in d['notes'].splitlines():
        assert line in full
    assert sha(a.Root.OutputIntents[0].DestOutputProfile.read_bytes())=='c56e1685d888f5edb92fe07f2750f387f8fe8e91b32ff8fb0b56bfbbb9458353'
    if k=='margin':
        assert '§ 25a UStG' in full and 'Gesamtbetrag 10.000,00' in full
        assert all(t not in full for t in ('Netto','USt.','19,00 %','1.900,00','11.900,00'))
        assert not list(a.attachments) and '/AF' not in a.Root
    else:
        assert all(v in full for v in ('10.000,00','1.900,00','11.900,00','19,00 %'))
        attachment=a.attachments['factur-x.xml']
        assert a.Root.AF[0].objgen==attachment.obj.objgen
        xml=attachment.get_file().read_bytes()
        assert sha(xml)==sha(Path(k+'.xml').read_bytes())
        if k=='credit':
            o=d['original_document']
            assert 'Stornorechnung' in full and o['number'] in full and '20.09.2026' in full
            tree=E.fromstring(xml)
            assert tree.findtext('.//{*}ExchangedDocument/{*}TypeCode')=='381'
            ref=tree.find('.//{*}InvoiceReferencedDocument')
            assert ref.findtext('{*}IssuerAssignedID')==o['number']
            assert ref.findtext('.//{*}DateTimeString')==o['date'].replace('-','')
    print(name,len(content),Path(name).stat().st_size)
    pages[0].render(scale=.86).to_pil().save(k+'-first.png')
    pages[len(content)-1].render(scale=.86).to_pil().save(k+'-last.png')
