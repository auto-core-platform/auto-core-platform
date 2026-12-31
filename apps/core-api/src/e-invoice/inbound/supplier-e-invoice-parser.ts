/**
 * Reads what a received invoice claims, for CII and UBL 2.1 (AUT-4301). Pure: no database, network
 * or clock. The values are claims of the file; nothing here checks or corrects them.
 */
import {
  readCiiContent,
  readUblContent,
  type SupplierEInvoiceContent,
} from './supplier-e-invoice-content.js';
import {
  amountOf,
  attributeOf,
  calendarDate,
  child,
  children,
  ciiDateOf,
  type EInvoiceSyntax,
  parseSupplierXml,
  textOf,
} from './supplier-e-invoice-xml.js';

/** Short enough for the index on the normalized number. */
const MAX_NUMBER_LENGTH = 300;
const MAX_CODE_LENGTH = 20;

export type SupplierEInvoiceFacts = {
  /** BT-1. */
  number: string | null;
  /** BT-2 as YYYY-MM-DD. */
  issueDate: string | null;
  /** BT-3. */
  typeCode: string | null;
  /** BT-5. */
  currency: string | null;
  /** BT-24. */
  guidelineId: string | null;
  sellerName: string | null;
  sellerVatId: string | null;
  sellerTaxNumber: string | null;
  buyerName: string | null;
  buyerVatId: string | null;
  /** BT-112 with at most two decimals. */
  grandTotal: string | null;
};

export type ParsedSupplierEInvoice = {
  syntax: EInvoiceSyntax;
  /** The UBL root CreditNote; in CII only the type code says it. */
  isCreditNoteRoot: boolean;
  facts: SupplierEInvoiceFacts;
  /** What a purchase bill needs (AUT-4302). */
  content: SupplierEInvoiceContent;
};

type Party = {
  name: string | null;
  vatId: string | null;
  taxNumber: string | null;
};

export function parseSupplierEInvoice(
  bytes: Uint8Array,
): ParsedSupplierEInvoice {
  const { syntax, rootName, root } = parseSupplierXml(bytes);
  const isCii = syntax === 'CII';
  const facts = isCii ? ciiFacts(root) : ublFacts(root, rootName);
  return {
    syntax,
    isCreditNoteRoot: rootName === 'CreditNote',
    facts,
    content: isCii
      ? readCiiContent(root, facts.currency)
      : readUblContent(root, facts.currency),
  };
}

function ciiFacts(root: unknown): SupplierEInvoiceFacts {
  const document = child(root, 'ExchangedDocument');
  const trade = child(root, 'SupplyChainTradeTransaction');
  const agreement = child(trade, 'ApplicableHeaderTradeAgreement');
  const settlement = child(trade, 'ApplicableHeaderTradeSettlement');
  const seller = ciiParty(child(agreement, 'SellerTradeParty'));
  const buyer = ciiParty(child(agreement, 'BuyerTradeParty'));
  return {
    number: textOf(child(document, 'ID'), MAX_NUMBER_LENGTH),
    issueDate: ciiDateOf(child(document, 'IssueDateTime', 'DateTimeString')),
    typeCode: textOf(child(document, 'TypeCode'), MAX_CODE_LENGTH),
    currency: textOf(child(settlement, 'InvoiceCurrencyCode'), MAX_CODE_LENGTH),
    guidelineId: textOf(
      child(
        root,
        'ExchangedDocumentContext',
        'GuidelineSpecifiedDocumentContextParameter',
        'ID',
      ),
    ),
    ...partyFacts(seller, buyer),
    grandTotal: amountOf(
      child(
        settlement,
        'SpecifiedTradeSettlementHeaderMonetarySummation',
        'GrandTotalAmount',
      ),
    ),
  };
}

function ublFacts(root: unknown, rootName: string): SupplierEInvoiceFacts {
  const seller = ublParty(child(root, 'AccountingSupplierParty', 'Party'));
  const buyer = ublParty(child(root, 'AccountingCustomerParty', 'Party'));
  return {
    number: textOf(child(root, 'ID'), MAX_NUMBER_LENGTH),
    issueDate: calendarDate(textOf(child(root, 'IssueDate'))),
    typeCode: textOf(child(root, `${rootName}TypeCode`), MAX_CODE_LENGTH),
    currency: textOf(child(root, 'DocumentCurrencyCode'), MAX_CODE_LENGTH),
    guidelineId: textOf(child(root, 'CustomizationID')),
    ...partyFacts(seller, buyer),
    grandTotal: amountOf(
      child(root, 'LegalMonetaryTotal', 'TaxInclusiveAmount'),
    ),
  };
}

function partyFacts(seller: Party, buyer: Party) {
  return {
    sellerName: seller.name,
    sellerVatId: seller.vatId,
    sellerTaxNumber: seller.taxNumber,
    buyerName: buyer.name,
    buyerVatId: buyer.vatId,
  };
}

/** Scheme VA is the VAT ID, FC the tax number. */
function ciiParty(party: unknown): Party {
  const ids = children(party, 'SpecifiedTaxRegistration').map((registration) =>
    child(registration, 'ID'),
  );
  const registered = (scheme: string) =>
    textOf(ids.find((id) => attributeOf(id, 'schemeID') === scheme));
  return {
    name: textOf(child(party, 'Name')),
    vatId: registered('VA'),
    taxNumber: registered('FC'),
  };
}

/** The tax scheme VAT marks the VAT ID, any other scheme the tax number. */
function ublParty(party: unknown): Party {
  const schemes = children(party, 'PartyTaxScheme');
  const isVat = (scheme: unknown) =>
    textOf(child(scheme, 'TaxScheme', 'ID'))?.toUpperCase() === 'VAT';
  return {
    name:
      textOf(child(party, 'PartyLegalEntity', 'RegistrationName')) ??
      textOf(child(party, 'PartyName', 'Name')),
    vatId: textOf(child(schemes.find(isVat), 'CompanyID')),
    taxNumber: textOf(
      child(
        schemes.find((scheme) => !isVat(scheme)),
        'CompanyID',
      ),
    ),
  };
}
