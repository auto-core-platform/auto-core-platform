import json,pathlib
from lxml import etree as e
ns={k:'urn:un:unece:uncefact:data:standard:'+v+':100' for k,v in [('rsm','CrossIndustryInvoice'),('ram','ReusableAggregateBusinessInformationEntity'),('udt','UnqualifiedDataType')]}
def el(p,n,v=None,**a):
 k,_,tag=n.rpartition(':')
 x=e.SubElement(p,'{'+ns[k or 'ram']+'}'+tag,**a)
 if v!=None:x.text=str(v)
 return x
def date(p,n,d):el(el(p,n),'udt:DateTimeString',d[:10].replace('-',''),format='102')
for kind in ['invoice','credit']:
 d=json.load(open(kind+'.json',encoding='utf8'))
 root=e.Element('{'+ns['rsm']+'}CrossIndustryInvoice',nsmap=ns)
 el(el(el(root,'rsm:ExchangedDocumentContext'),'GuidelineSpecifiedDocumentContextParameter'),'ID','urn:cen.eu:en16931:2017')
 h=el(root,'rsm:ExchangedDocument')
 el(h,'ID',d['invoice_number']);el(h,'TypeCode',380 if kind=='invoice' else 381);date(h,'IssueDateTime',d['date'])
 tr=el(root,'rsm:SupplyChainTradeTransaction')
 for i,it in enumerate(d['items'],1):
  l=el(tr,'IncludedSupplyChainTradeLineItem')
  el(el(l,'AssociatedDocumentLineDocument'),'LineID',i)
  el(el(l,'SpecifiedTradeProduct'),'Name',it['description'].strip())
  el(el(el(l,'SpecifiedLineTradeAgreement'),'NetPriceProductTradePrice'),'ChargeAmount',it['unit_price'])
  el(el(l,'SpecifiedLineTradeDelivery'),'BilledQuantity',it['quantity'],unitCode='H87')
  s=el(l,'SpecifiedLineTradeSettlement')
  t=el(s,'ApplicableTradeTax');el(t,'TypeCode','VAT');el(t,'CategoryCode','S');el(t,'RateApplicablePercent',it['tax_rate'])
  el(el(s,'SpecifiedTradeSettlementLineMonetarySummation'),'LineTotalAmount',it['line_total'])
 a=el(tr,'ApplicableHeaderTradeAgreement')
 for side,b in [('Seller',d['seller']),('Buyer',d['customer'])]:
  p=el(a,side+'TradeParty');el(p,'Name',b.get('name') or b['company_name'])
  z=el(p,'PostalTradeAddress')
  for tag,val in [('PostcodeCode',b['address_zip']),('LineOne',b['address_street']),('CityName',b['address_city']),('CountryID','DE')]:el(z,tag,val)
  el(el(p,'SpecifiedTaxRegistration'),'ID',b['vat_id'],schemeID='VA')
 el(tr,'ApplicableHeaderTradeDelivery')
 s=el(tr,'ApplicableHeaderTradeSettlement');el(s,'InvoiceCurrencyCode','EUR')
 t=el(s,'ApplicableTradeTax');el(t,'CalculatedAmount',d['total_tax']);el(t,'TypeCode','VAT');el(t,'BasisAmount',d['total_net']);el(t,'CategoryCode','S');el(t,'RateApplicablePercent','19')
 per=el(s,'BillingSpecifiedPeriod');date(per,'StartDateTime',d['supply_date_from']);date(per,'EndDateTime',d['supply_date_to'])
 date(el(s,'SpecifiedTradePaymentTerms'),'DueDateDateTime',d['due_date'])
 m=el(s,'SpecifiedTradeSettlementHeaderMonetarySummation')
 el(m,'LineTotalAmount',d['total_net']);el(m,'TaxBasisTotalAmount',d['total_net']);el(m,'TaxTotalAmount',d['total_tax'],currencyID='EUR');el(m,'GrandTotalAmount',d['total_gross']);el(m,'DuePayableAmount',d['total_gross'])
 if kind=='credit':
  o=d['original_document'];r=el(s,'InvoiceReferencedDocument');el(r,'IssuerAssignedID',o['number'])
  q='urn:un:unece:uncefact:data:standard:QualifiedDataType:100'
  e.SubElement(el(r,'FormattedIssueDateTime'),'{'+q+'}DateTimeString',nsmap={'qdt':q},format='102').text=o['date'].replace('-','')
 xml=e.tostring(root,xml_declaration=True,encoding='UTF-8')
 pathlib.Path(kind+'.xml').write_bytes(xml)
 if kind=='invoice':pathlib.Path('invalid.xml').write_bytes(xml.replace(b'unitCode="H87"',b'unitCode="XXX"',1))
