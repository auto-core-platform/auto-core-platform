import pikepdf as p, facturx as fx, json, hashlib
from pathlib import Path
from lxml import etree as E
for kind in ['invoice','credit']:
 data=Path(kind+'.xml').read_bytes()
 d=json.loads(Path(kind+'.json').read_bytes())
 assert fx.xml_check_xsd(data)
 pdf=p.open('typst-'+kind+'.pdf')
 if '/Info' in pdf.trailer: del pdf.trailer.Info
 name='factur-x.xml'
 f=p.AttachedFileSpec(pdf,data,filename=name,mime_type='text/xml',description='Factur-X',relationship=p.Name.Alternative,mod_date='D:20261222120000Z')
 pdf.attachments[name]=f
 pdf.Root.AF=p.Array([f.obj])
 xmp=fx.generate_xmp_bytes('factur-x','en16931',None,{'title':d['invoice_number'],'author':d['seller']['name']})
 pdf.Root.Metadata=pdf.make_stream(xmp,Type=p.Name.Metadata,Subtype=p.Name.XML)
 path="typst-"+kind+'-fx.pdf'
 pdf.save(path,min_version="1.7",fix_metadata_version=False)
 with p.open(path) as a:
  assert a.Root.AF[0].AFRelationship==p.Name.Alternative
  assert list(a.attachments)==[name] and a.attachments[name].get_file().read_bytes()==data
  tree=E.fromstring(a.Root.Metadata.read_bytes())
  for key,val in dict(DocumentType='INVOICE',DocumentFileName=name,Version='1.0',ConformanceLevel='EN 16931').items():
   assert tree.xpath('string(//fx:'+key+')',namespaces={'fx':'urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#'})==val,key
  print(kind,len(a.pages),len(data),hashlib.sha256(data).hexdigest())
