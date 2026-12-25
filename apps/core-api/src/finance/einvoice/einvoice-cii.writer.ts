/**
 * The one CII writer for both outbound profiles (ADR-0054 §2). Pure and deterministic: equal input
 * gives equal bytes. Element order follows the CII schema. It writes no notes, no attachments, no
 * extensions, no gross invoicing elements and no CategoryTradeTax.
 */
import { Prisma } from '@prisma/client';
import { EInvoiceMappingError } from './einvoice-mapping.error.js';
import type { EInvoiceProfile } from './einvoice-profile.registry.js';
import {
  type EInvoiceDocument,
  type EInvoiceLine,
  type EInvoiceParty,
  type EInvoiceStandardInvoiceInput,
  projectStandardInvoice,
} from './einvoice-standard-invoice.js';

const INVALID_XML_CHARACTER =
  /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/u;

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\r': '&#13;',
};

function escape(value: string): string {
  if (INVALID_XML_CHARACTER.test(value)) {
    throw new EInvoiceMappingError(
      'INVALID_TEXT',
      'A text holds a character that XML cannot carry.',
    );
  }
  return value.replace(/[&<>"\r]/g, (character) => ESCAPES[character]);
}

/** Markup that is already escaped. */
type Xml = string;

const attributes = (values: Record<string, string>) =>
  Object.entries(values)
    .map(([name, value]) => ` ${name}="${escape(value)}"`)
    .join('');

/** An element around children; nothing at all when every child is empty. */
function node(name: string, ...children: Xml[]): Xml {
  const content = children.join('');
  return content ? `<${name}>${content}</${name}>` : '';
}

/** A text element; nothing at all without a value. */
function leaf(
  name: string,
  value: string | null,
  attrs: Record<string, string> = {},
): Xml {
  return value ? `<${name}${attributes(attrs)}>${escape(value)}</${name}>` : '';
}

/** `3.000` becomes `3`, `19.00` becomes `19`. */
const decimal = (value: string) => new Prisma.Decimal(value).toFixed();

const dateString = (name: string, day: string) =>
  node(
    name,
    leaf('udt:DateTimeString', day.replaceAll('-', ''), { format: '102' }),
  );

const contextParameter = (name: string, id: string | null) =>
  node(name, leaf('ram:ID', id));

function party(name: string, value: EInvoiceParty): Xml {
  const { address, contact, endpoint } = value;
  return node(
    name,
    leaf('ram:Name', value.name),
    contact
      ? node(
          'ram:DefinedTradeContact',
          leaf('ram:PersonName', contact.name),
          node(
            'ram:TelephoneUniversalCommunication',
            leaf('ram:CompleteNumber', contact.phone),
          ),
          node(
            'ram:EmailURIUniversalCommunication',
            leaf('ram:URIID', contact.email),
          ),
        )
      : '',
    node(
      'ram:PostalTradeAddress',
      leaf('ram:PostcodeCode', address.zip),
      leaf('ram:LineOne', address.street),
      leaf('ram:LineTwo', address.line2),
      leaf('ram:CityName', address.city),
      leaf('ram:CountryID', address.country),
    ),
    endpoint
      ? node(
          'ram:URIUniversalCommunication',
          leaf('ram:URIID', endpoint.id, { schemeID: endpoint.scheme }),
        )
      : '',
    node(
      'ram:SpecifiedTaxRegistration',
      leaf('ram:ID', value.vatId, { schemeID: 'VA' }),
    ),
    node(
      'ram:SpecifiedTaxRegistration',
      leaf('ram:ID', value.taxNumber, { schemeID: 'FC' }),
    ),
  );
}

const vat = (rate: string) => [
  leaf('ram:CategoryCode', 'S'),
  leaf('ram:RateApplicablePercent', decimal(rate)),
];

function lineItem(line: EInvoiceLine): Xml {
  const unit = { unitCode: line.unitCode };
  return node(
    'ram:IncludedSupplyChainTradeLineItem',
    node('ram:AssociatedDocumentLineDocument', leaf('ram:LineID', line.id)),
    node('ram:SpecifiedTradeProduct', leaf('ram:Name', line.name)),
    node(
      'ram:SpecifiedLineTradeAgreement',
      node(
        'ram:NetPriceProductTradePrice',
        leaf('ram:ChargeAmount', line.unitPrice),
        leaf('ram:BasisQuantity', line.priceBaseQuantity, unit),
      ),
    ),
    node(
      'ram:SpecifiedLineTradeDelivery',
      leaf('ram:BilledQuantity', line.quantity, unit),
    ),
    node(
      'ram:SpecifiedLineTradeSettlement',
      node(
        'ram:ApplicableTradeTax',
        leaf('ram:TypeCode', 'VAT'),
        ...vat(line.taxRate),
      ),
      new Prisma.Decimal(line.allowance).isZero()
        ? ''
        : node(
            'ram:SpecifiedTradeAllowanceCharge',
            node('ram:ChargeIndicator', leaf('udt:Indicator', 'false')),
            leaf('ram:ActualAmount', line.allowance),
            // UNTDID 5189: discount.
            leaf('ram:ReasonCode', '95'),
          ),
      node(
        'ram:SpecifiedTradeSettlementLineMonetarySummation',
        leaf('ram:LineTotalAmount', line.net),
      ),
    ),
  );
}

function headerAgreement(document: EInvoiceDocument): Xml {
  return node(
    'ram:ApplicableHeaderTradeAgreement',
    leaf('ram:BuyerReference', document.buyerReference),
    party('ram:SellerTradeParty', document.seller),
    party('ram:BuyerTradeParty', document.buyer),
    node(
      'ram:BuyerOrderReferencedDocument',
      leaf('ram:IssuerAssignedID', document.purchaseOrderReference),
    ),
  );
}

function headerSettlement(document: EInvoiceDocument): Xml {
  const { payment, totals } = document;
  return node(
    'ram:ApplicableHeaderTradeSettlement',
    leaf('ram:PaymentReference', document.number),
    leaf('ram:InvoiceCurrencyCode', document.currency),
    node(
      'ram:SpecifiedTradeSettlementPaymentMeans',
      leaf('ram:TypeCode', payment.meansCode),
      node(
        'ram:PayeePartyCreditorFinancialAccount',
        leaf('ram:IBANID', payment.iban),
      ),
      node(
        'ram:PayeeSpecifiedCreditorFinancialInstitution',
        leaf('ram:BICID', payment.bic),
      ),
    ),
    ...document.taxes.map((tax) =>
      node(
        'ram:ApplicableTradeTax',
        leaf('ram:CalculatedAmount', tax.tax),
        leaf('ram:TypeCode', 'VAT'),
        leaf('ram:BasisAmount', tax.net),
        ...vat(tax.rate),
      ),
    ),
    document.supplyFrom === document.supplyTo
      ? ''
      : node(
          'ram:BillingSpecifiedPeriod',
          dateString('ram:StartDateTime', document.supplyFrom),
          dateString('ram:EndDateTime', document.supplyTo),
        ),
    node(
      'ram:SpecifiedTradePaymentTerms',
      leaf('ram:Description', document.paymentTerms.trim()),
      dateString('ram:DueDateDateTime', document.dueDate),
    ),
    node(
      'ram:SpecifiedTradeSettlementHeaderMonetarySummation',
      leaf('ram:LineTotalAmount', totals.net),
      leaf('ram:TaxBasisTotalAmount', totals.net),
      leaf('ram:TaxTotalAmount', totals.tax, {
        currencyID: document.currency,
      }),
      leaf('ram:RoundingAmount', totals.rounding),
      leaf('ram:GrandTotalAmount', totals.grand),
      leaf('ram:DuePayableAmount', totals.due),
    ),
  );
}

const NAMESPACES = attributes({
  'xmlns:rsm': 'urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100',
  'xmlns:ram':
    'urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100',
  'xmlns:udt': 'urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100',
});

export function writeCiiInvoice(
  profile: EInvoiceProfile,
  document: EInvoiceDocument,
): Buffer {
  const body = [
    node(
      'rsm:ExchangedDocumentContext',
      contextParameter(
        'ram:BusinessProcessSpecifiedDocumentContextParameter',
        profile.businessProcessId,
      ),
      contextParameter(
        'ram:GuidelineSpecifiedDocumentContextParameter',
        profile.guidelineId,
      ),
    ),
    node(
      'rsm:ExchangedDocument',
      leaf('ram:ID', document.number),
      leaf('ram:TypeCode', '380'),
      dateString('ram:IssueDateTime', document.issueDate),
    ),
    node(
      'rsm:SupplyChainTradeTransaction',
      ...document.lines.map(lineItem),
      headerAgreement(document),
      node(
        'ram:ApplicableHeaderTradeDelivery',
        node(
          'ram:ActualDeliverySupplyChainEvent',
          dateString('ram:OccurrenceDateTime', document.supplyTo),
        ),
      ),
      headerSettlement(document),
    ),
  ].join('');
  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>\n<rsm:CrossIndustryInvoice${NAMESPACES}>${body}</rsm:CrossIndustryInvoice>\n`,
    'utf8',
  );
}

/** Frozen invoice facts in, XML bytes out; throws `EInvoiceMappingError` otherwise. */
export function serializeStandardInvoice(input: EInvoiceStandardInvoiceInput): {
  xml: Buffer;
  document: EInvoiceDocument;
} {
  const document = projectStandardInvoice(input);
  return { xml: writeCiiInvoice(input.profile, document), document };
}
