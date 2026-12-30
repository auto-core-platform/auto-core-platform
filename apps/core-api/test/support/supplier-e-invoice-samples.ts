/** Small received invoices for the AUT-4301 specs: only the fields that ACP reads. */
export const ZUGFERD_GUIDELINE = 'urn:cen.eu:en16931:2017';
export const XRECHNUNG_GUIDELINE =
  'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0';

/** The issue date in every sample; nothing compares it with today. */
export const SAMPLE_ISSUE_DATE = '2027-01-15';

export type SampleInvoice = {
  number?: string;
  guideline?: string;
  sellerName?: string;
  sellerVatId?: string;
  buyerName?: string;
  buyerVatId?: string;
  /** Any text; it only changes the bytes. */
  note?: string;
};

const DEFAULTS = {
  number: 'RE-2027-0815',
  sellerName: 'Teile Groß &amp; Söhne GmbH',
  sellerVatId: 'DE123456789',
  buyerName: 'Autohaus Muster GmbH',
  buyerVatId: '',
  note: '',
};

const CII = 'urn:un:unece:uncefact:data:standard';
const UBL = 'urn:oasis:names:specification:ubl:schema:xsd';

export function ciiInvoice(sample: SampleInvoice = {}): Buffer {
  const it = { ...DEFAULTS, guideline: ZUGFERD_GUIDELINE, ...sample };
  const vat = (id: string) =>
    id &&
    `<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${id}</ram:ID></ram:SpecifiedTaxRegistration>`;
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<!-- ${it.note} -->
<rsm:CrossIndustryInvoice xmlns:rsm="${CII}:CrossIndustryInvoice:100" xmlns:ram="${CII}:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="${CII}:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext>
    <ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${it.guideline}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument>
    <ram:ID>${it.number}</ram:ID>
    <ram:TypeCode>380</ram:TypeCode>
    <ram:IssueDateTime><udt:DateTimeString format="102">${SAMPLE_ISSUE_DATE.replaceAll('-', '')}</udt:DateTimeString></ram:IssueDateTime>
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:ApplicableHeaderTradeAgreement>
      <ram:SellerTradeParty>
        <ram:Name>${it.sellerName}</ram:Name>
        <ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">12/345/67890</ram:ID></ram:SpecifiedTaxRegistration>
        ${vat(it.sellerVatId)}
      </ram:SellerTradeParty>
      <ram:BuyerTradeParty><ram:Name>${it.buyerName}</ram:Name>${vat(it.buyerVatId)}</ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:GrandTotalAmount>119.00</ram:GrandTotalAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`);
}

export function ublInvoice(
  sample: SampleInvoice = {},
  root: 'Invoice' | 'CreditNote' = 'Invoice',
): Buffer {
  const it = { ...DEFAULTS, guideline: XRECHNUNG_GUIDELINE, ...sample };
  const tax = (id: string, scheme: string) =>
    id &&
    `<cac:PartyTaxScheme><cbc:CompanyID>${id}</cbc:CompanyID><cac:TaxScheme><cbc:ID>${scheme}</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>`;
  const party = (name: string, schemes: string) =>
    `<cac:Party>${schemes}<cac:PartyLegalEntity><cbc:RegistrationName>${name}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party>`;
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<!-- ${it.note} -->
<${root} xmlns="${UBL}:${root}-2" xmlns:cac="${UBL}:CommonAggregateComponents-2" xmlns:cbc="${UBL}:CommonBasicComponents-2">
  <cbc:CustomizationID>${it.guideline}</cbc:CustomizationID>
  <cbc:ID>${it.number}</cbc:ID>
  <cbc:IssueDate>${SAMPLE_ISSUE_DATE}</cbc:IssueDate>
  <cbc:${root}TypeCode>${root === 'Invoice' ? '380' : '381'}</cbc:${root}TypeCode>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty>${party(it.sellerName, tax('12/345/67890', 'FC') + tax(it.sellerVatId, 'VAT'))}</cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>${party(it.buyerName, tax(it.buyerVatId, 'VAT'))}</cac:AccountingCustomerParty>
  <cac:LegalMonetaryTotal><cbc:TaxInclusiveAmount currencyID="EUR">119.00</cbc:TaxInclusiveAmount></cac:LegalMonetaryTotal>
</${root}>`);
}

export type SampleAttachment = { name: string; content: Buffer };

/** A one-page PDF with the given files embedded. */
export function pdfWithAttachments(
  attachments: SampleAttachment[] = [],
  options: { encrypted?: boolean } = {},
): Buffer {
  const names = attachments
    .map(({ name }, index) => `(${name}) ${4 + index * 2} 0 R`)
    .join(' ');
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles << /Names [${names}] >> >> >>`,
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> >>',
    ...attachments.flatMap(({ name, content }, index) => [
      `<< /Type /Filespec /F (${name}) /EF << /F ${5 + index * 2} 0 R >> >>`,
      `<< /Type /EmbeddedFile /Length ${content.length} >>\nstream\n${content.toString('latin1')}\nendstream`,
    ]),
  ];
  if (options.encrypted) {
    objects.push(
      `<< /Filter /Standard /V 1 /R 2 /O <${'00'.repeat(32)}> /U <${'00'.repeat(32)}> /P -4 >>`,
    );
  }

  let file = '%PDF-1.7\n';
  const offsets = objects.map((object, index) => {
    const offset = file.length;
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  const size = objects.length + 1;
  const encrypt = options.encrypted ? ` /Encrypt ${objects.length} 0 R` : '';
  const trailer = `trailer\n<< /Size ${size} /Root 1 0 R${encrypt} >>\nstartxref\n${file.length}\n%%EOF`;
  file += `xref\n0 ${size}\n0000000000 65535 f \n${offsets.join('')}${trailer}`;
  return Buffer.from(file, 'latin1');
}
