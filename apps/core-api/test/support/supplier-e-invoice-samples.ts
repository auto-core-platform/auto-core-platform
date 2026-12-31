/** Small received invoices for the AUT-4301 and AUT-4302 specs: only the fields that ACP reads. */
export const ZUGFERD_GUIDELINE = 'urn:cen.eu:en16931:2017';
export const XRECHNUNG_GUIDELINE =
  'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0';

/** The issue date in every sample; it only has to be plausible (5 years back, 1 year ahead). */
export const SAMPLE_ISSUE_DATE = '2027-01-15';

export type SampleLine = {
  name?: string;
  note?: string;
  sellerPartNo?: string;
  quantity?: string;
  unitCode?: string;
  net: string;
  taxCategory?: string;
  taxRate?: string;
  orderRef?: string;
  deliveryNoteRef?: string;
};

type SampleCharge = {
  isCharge: boolean;
  amount: string;
  reason?: string;
  reasonCode?: string;
};

export type SampleInvoice = {
  number?: string;
  guideline?: string;
  typeCode?: string;
  currency?: string;
  sellerName?: string;
  sellerVatId?: string;
  buyerName?: string;
  buyerVatId?: string;
  dueDate?: string;
  orderNumber?: string;
  deliveryNote?: string;
  iban?: string;
  prepaid?: string;
  lines?: SampleLine[];
  charges?: SampleCharge[];
  /** Any text; it only changes the bytes. */
  note?: string;
};

const DEFAULTS = {
  number: 'RE-2027-0815',
  typeCode: '',
  currency: 'EUR',
  sellerName: 'Teile Groß &amp; Söhne GmbH',
  sellerVatId: 'ATU12345678',
  buyerName: 'Autohaus Muster GmbH',
  buyerVatId: '',
  dueDate: '',
  orderNumber: '',
  deliveryNote: '',
  iban: '',
  prepaid: '0.00',
  lines: [{ net: '99.17' }] as SampleLine[],
  charges: [] as SampleCharge[],
  note: '',
};

const LINE_DEFAULTS = {
  name: 'Ölfilter',
  note: '',
  sellerPartNo: '',
  quantity: '1',
  unitCode: 'H87',
  taxCategory: 'S',
  taxRate: '20',
  orderRef: '',
  deliveryNoteRef: '',
};

const CII = 'urn:un:unece:uncefact:data:standard';
const UBL = 'urn:oasis:names:specification:ubl:schema:xsd';

const cents = (amount: string) => Math.round(Number(amount) * 100);
const money = (value: number) => (value / 100).toFixed(2);
const tag = (name: string, value: string) =>
  value && `<${name}>${value}</${name}>`;

/** Lines with their defaults, and the totals as EN 16931 adds them up: VAT once per group. */
function amountsOf(sample: SampleInvoice) {
  const lines = (sample.lines ?? DEFAULTS.lines).map((line) => ({
    ...LINE_DEFAULTS,
    ...line,
  }));
  const charges = (sample.charges ?? []).map((charge) => ({
    reason: '',
    reasonCode: '',
    ...charge,
  }));
  const groups = new Map<
    string,
    { category: string; rate: string; net: number }
  >();
  const add = (category: string, rate: string, net: number) => {
    const key = `${category}:${rate}`;
    const sum = groups.get(key)?.net ?? 0;
    groups.set(key, { category, rate, net: sum + net });
  };
  for (const line of lines)
    add(line.taxCategory, line.taxRate, cents(line.net));
  for (const { isCharge, amount } of charges) {
    add('S', '20', isCharge ? cents(amount) : -cents(amount));
  }
  const taxes = [...groups.values()].map((group) => ({
    ...group,
    tax: Math.round((group.net * Number(group.rate)) / 100),
  }));
  const net = taxes.reduce((sum, group) => sum + group.net, 0);
  const tax = taxes.reduce((sum, group) => sum + group.tax, 0);
  return {
    lines,
    charges,
    taxes: taxes.map((group) => ({
      ...group,
      net: money(group.net),
      tax: money(group.tax),
    })),
    net: money(net),
    tax: money(tax),
    grandTotal: money(net + tax),
    payable: money(net + tax - cents(sample.prepaid ?? '0')),
  };
}

type Amounts = ReturnType<typeof amountsOf>;

const ciiReference = (name: string, id: string) =>
  id &&
  `<ram:${name}><ram:IssuerAssignedID>${id}</ram:IssuerAssignedID></ram:${name}>`;

const ciiTax = (name: string, category: string, rate: string, amounts = '') =>
  `<ram:${name}>${amounts}<ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>${category}</ram:CategoryCode><ram:RateApplicablePercent>${rate}</ram:RateApplicablePercent></ram:${name}>`;

const ciiLine = (line: Amounts['lines'][number], index: number) =>
  `<ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument><ram:LineID>${index + 1}</ram:LineID>${line.note && `<ram:IncludedNote><ram:Content>${line.note}</ram:Content></ram:IncludedNote>`}</ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct>${tag('ram:SellerAssignedID', line.sellerPartNo)}<ram:Name>${line.name}</ram:Name></ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement>${ciiReference('BuyerOrderReferencedDocument', line.orderRef)}</ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="${line.unitCode}">${line.quantity}</ram:BilledQuantity>${ciiReference('DeliveryNoteReferencedDocument', line.deliveryNoteRef)}</ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement>${ciiTax('ApplicableTradeTax', line.taxCategory, line.taxRate)}<ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${line.net}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>`;

const ciiCharge = (charge: Amounts['charges'][number]) =>
  `<ram:SpecifiedTradeAllowanceCharge><ram:ChargeIndicator><udt:Indicator>${charge.isCharge}</udt:Indicator></ram:ChargeIndicator><ram:ActualAmount>${charge.amount}</ram:ActualAmount>${tag('ram:ReasonCode', charge.reasonCode)}${tag('ram:Reason', charge.reason)}${ciiTax('CategoryTradeTax', 'S', '20')}</ram:SpecifiedTradeAllowanceCharge>`;

export function ciiInvoice(sample: SampleInvoice = {}): Buffer {
  const it = { ...DEFAULTS, guideline: ZUGFERD_GUIDELINE, ...sample };
  const amounts = amountsOf(sample);
  const vat = (id: string) =>
    id &&
    `<ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${id}</ram:ID></ram:SpecifiedTaxRegistration>`;
  const date = (value: string) =>
    `<udt:DateTimeString format="102">${value.replaceAll('-', '')}</udt:DateTimeString>`;
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<!-- ${it.note} -->
<rsm:CrossIndustryInvoice xmlns:rsm="${CII}:CrossIndustryInvoice:100" xmlns:ram="${CII}:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="${CII}:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext>
    <ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${it.guideline}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument>
    <ram:ID>${it.number}</ram:ID>
    <ram:TypeCode>${it.typeCode || '380'}</ram:TypeCode>
    <ram:IssueDateTime>${date(SAMPLE_ISSUE_DATE)}</ram:IssueDateTime>
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    ${amounts.lines.map(ciiLine).join('\n    ')}
    <ram:ApplicableHeaderTradeAgreement>
      <ram:SellerTradeParty>
        <ram:Name>${it.sellerName}</ram:Name>
        <ram:PostalTradeAddress><ram:CountryID>AT</ram:CountryID></ram:PostalTradeAddress>
        <ram:SpecifiedTaxRegistration><ram:ID schemeID="FC">12/345/67890</ram:ID></ram:SpecifiedTaxRegistration>
        ${vat(it.sellerVatId)}
      </ram:SellerTradeParty>
      <ram:BuyerTradeParty><ram:Name>${it.buyerName}</ram:Name>${vat(it.buyerVatId)}</ram:BuyerTradeParty>
      ${ciiReference('BuyerOrderReferencedDocument', it.orderNumber)}
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeDelivery>${ciiReference('DespatchAdviceReferencedDocument', it.deliveryNote)}</ram:ApplicableHeaderTradeDelivery>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>${it.currency}</ram:InvoiceCurrencyCode>
      ${it.iban && `<ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode><ram:PayeePartyCreditorFinancialAccount><ram:IBANID>${it.iban}</ram:IBANID></ram:PayeePartyCreditorFinancialAccount></ram:SpecifiedTradeSettlementPaymentMeans>`}
      ${amounts.taxes.map((group) => ciiTax('ApplicableTradeTax', group.category, group.rate, `<ram:CalculatedAmount>${group.tax}</ram:CalculatedAmount><ram:BasisAmount>${group.net}</ram:BasisAmount>`)).join('')}
      ${amounts.charges.map(ciiCharge).join('')}
      ${it.dueDate && `<ram:SpecifiedTradePaymentTerms><ram:DueDateDateTime>${date(it.dueDate)}</ram:DueDateDateTime></ram:SpecifiedTradePaymentTerms>`}
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:TaxBasisTotalAmount>${amounts.net}</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="${it.currency}">${amounts.tax}</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>${amounts.grandTotal}</ram:GrandTotalAmount>
        <ram:TotalPrepaidAmount>${it.prepaid}</ram:TotalPrepaidAmount>
        <ram:DuePayableAmount>${amounts.payable}</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>`);
}

const ublReference = (name: string, id: string) =>
  id && `<cac:${name}><cbc:ID>${id}</cbc:ID></cac:${name}>`;

const ublTax = (name: string, category: string, rate: string) =>
  `<cac:${name}><cbc:ID>${category}</cbc:ID><cbc:Percent>${rate}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:${name}>`;

const ublLine = (line: Amounts['lines'][number], index: number) =>
  `<cac:InvoiceLine>
    <cbc:ID>${index + 1}</cbc:ID>${tag('cbc:Note', line.note)}
    <cbc:InvoicedQuantity unitCode="${line.unitCode}">${line.quantity}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="EUR">${line.net}</cbc:LineExtensionAmount>
    ${line.orderRef && `<cac:OrderLineReference><cbc:LineID>1</cbc:LineID>${ublReference('OrderReference', line.orderRef)}</cac:OrderLineReference>`}
    ${line.deliveryNoteRef && `<cac:DespatchLineReference><cbc:LineID>1</cbc:LineID>${ublReference('DocumentReference', line.deliveryNoteRef)}</cac:DespatchLineReference>`}
    <cac:Item><cbc:Name>${line.name}</cbc:Name>${ublReference('SellersItemIdentification', line.sellerPartNo)}${ublTax('ClassifiedTaxCategory', line.taxCategory, line.taxRate)}</cac:Item>
  </cac:InvoiceLine>`;

const ublCharge = (charge: Amounts['charges'][number]) =>
  `<cac:AllowanceCharge><cbc:ChargeIndicator>${charge.isCharge}</cbc:ChargeIndicator>${tag('cbc:AllowanceChargeReasonCode', charge.reasonCode)}${tag('cbc:AllowanceChargeReason', charge.reason)}<cbc:Amount currencyID="EUR">${charge.amount}</cbc:Amount>${ublTax('TaxCategory', 'S', '20')}</cac:AllowanceCharge>`;

export function ublInvoice(
  sample: SampleInvoice = {},
  root: 'Invoice' | 'CreditNote' = 'Invoice',
): Buffer {
  const it = { ...DEFAULTS, guideline: XRECHNUNG_GUIDELINE, ...sample };
  const amounts = amountsOf(sample);
  const typeCode = it.typeCode || (root === 'Invoice' ? '380' : '381');
  const tax = (id: string, scheme: string) =>
    id &&
    `<cac:PartyTaxScheme><cbc:CompanyID>${id}</cbc:CompanyID><cac:TaxScheme><cbc:ID>${scheme}</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>`;
  const party = (name: string, schemes: string) =>
    `<cac:Party><cac:PostalAddress><cac:Country><cbc:IdentificationCode>AT</cbc:IdentificationCode></cac:Country></cac:PostalAddress>${schemes}<cac:PartyLegalEntity><cbc:RegistrationName>${name}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party>`;
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<!-- ${it.note} -->
<${root} xmlns="${UBL}:${root}-2" xmlns:cac="${UBL}:CommonAggregateComponents-2" xmlns:cbc="${UBL}:CommonBasicComponents-2">
  <cbc:CustomizationID>${it.guideline}</cbc:CustomizationID>
  <cbc:ID>${it.number}</cbc:ID>
  <cbc:IssueDate>${SAMPLE_ISSUE_DATE}</cbc:IssueDate>
  ${tag('cbc:DueDate', it.dueDate)}
  <cbc:${root}TypeCode>${typeCode}</cbc:${root}TypeCode>
  <cbc:DocumentCurrencyCode>${it.currency}</cbc:DocumentCurrencyCode>
  ${ublReference('OrderReference', it.orderNumber)}
  ${ublReference('DespatchDocumentReference', it.deliveryNote)}
  <cac:AccountingSupplierParty>${party(it.sellerName, tax('12/345/67890', 'FC') + tax(it.sellerVatId, 'VAT'))}</cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>${party(it.buyerName, tax(it.buyerVatId, 'VAT'))}</cac:AccountingCustomerParty>
  ${it.iban && `<cac:PaymentMeans><cbc:PaymentMeansCode>58</cbc:PaymentMeansCode>${ublReference('PayeeFinancialAccount', it.iban)}</cac:PaymentMeans>`}
  ${amounts.charges.map(ublCharge).join('')}
  <cac:TaxTotal><cbc:TaxAmount currencyID="${it.currency}">${amounts.tax}</cbc:TaxAmount>${amounts.taxes.map((group) => `<cac:TaxSubtotal><cbc:TaxableAmount currencyID="EUR">${group.net}</cbc:TaxableAmount><cbc:TaxAmount currencyID="EUR">${group.tax}</cbc:TaxAmount>${ublTax('TaxCategory', group.category, group.rate)}</cac:TaxSubtotal>`).join('')}</cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:TaxExclusiveAmount currencyID="EUR">${amounts.net}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="EUR">${amounts.grandTotal}</cbc:TaxInclusiveAmount>
    <cbc:PrepaidAmount currencyID="EUR">${it.prepaid}</cbc:PrepaidAmount>
    <cbc:PayableAmount currencyID="EUR">${amounts.payable}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  ${amounts.lines.map(ublLine).join('\n  ')}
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
