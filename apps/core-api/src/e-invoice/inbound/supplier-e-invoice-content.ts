/**
 * Reads the lines, tax groups, references and payment data of a received invoice, for CII and
 * UBL 2.1 (AUT-4302). Pure: no database, network or clock. Runs in the isolated process, so it must
 * not load Prisma at runtime. The values are claims of the file.
 */
import type { PurchaseTaxCode } from '@prisma/client';
import type { EInvoiceTaxGroup } from '../../purchase/purchase-invoice-e-invoice.js';
import {
  amountOf,
  attributeOf,
  calendarDate,
  child,
  children,
  ciiDateOf,
  textOf,
} from './supplier-e-invoice-xml.js';

/** More lines than this are never drafted; one more is kept so that the check sees it. */
export const MAX_DRAFT_LINES = 2000;

const MAX_CODE_LENGTH = 20;
const MAX_REFERENCE_LENGTH = 200;
const MAX_NOTE_LENGTH = 2000;
/** Notes, references or bank accounts kept at one place of the file. */
const MAX_LIST_VALUES = 100;
const GTIN_SCHEME = '0160';

type ContentLineKind = 'ITEM' | 'CHARGE' | 'ALLOWANCE';

export type SupplierEInvoiceContentLine = {
  /** Our own index 1..n: the line id of the file can repeat. */
  no: number;
  kind: ContentLineKind;
  name: string | null;
  description: string | null;
  note: string | null;
  sellerPartNo: string | null;
  buyerPartNo: string | null;
  gtin: string | null;
  quantity: string | null;
  unitCode: string | null;
  /** Negative for an allowance; null when the file has no readable amount. */
  netAmount: string | null;
  taxCategory: string | null;
  taxRate: string | null;
  orderRefs: string[];
  deliveryNoteRefs: string[];
  chargeReasonCode: string | null;
};

export type SupplierEInvoiceContent = {
  /** BT-40. */
  sellerCountry: string | null;
  /** BT-13. */
  orderNumber: string | null;
  /** BT-16. */
  deliveryNoteNumber: string | null;
  /** BT-9. */
  dueDate: string | null;
  payeeIbans: string[];
  netTotal: string | null;
  taxTotal: string | null;
  /** BT-113. */
  prepaidAmount: string | null;
  /** BT-114. */
  roundingAmount: string | null;
  /** BT-115. */
  payableAmount: string | null;
  /** BG-23, added up per tax code and rate. */
  taxGroups: EInvoiceTaxGroup[];
  lines: SupplierEInvoiceContentLine[];
};

type NewLine = Omit<SupplierEInvoiceContentLine, 'no'>;
type TaxOfFile = Pick<SupplierEInvoiceContentLine, 'taxCategory' | 'taxRate'>;

const ZERO_RATED: Readonly<Record<string, PurchaseTaxCode>> = {
  Z: 'DOMESTIC',
  E: 'DOMESTIC',
  O: 'DOMESTIC',
  AE: 'REVERSE_CHARGE',
  K: 'INTRA_COMMUNITY',
  G: 'THIRD_COUNTRY',
};

/** Our tax code and rate for a VAT category of EN 16931, or null when there is none. */
export function purchaseTaxOf({
  taxCategory,
  taxRate,
}: TaxOfFile): { taxCode: PurchaseTaxCode; taxRate: string } | null {
  if (taxCategory === 'S') {
    return taxRate === null
      ? null
      : { taxCode: 'DOMESTIC', taxRate: String(Number(taxRate)) };
  }
  return taxCategory !== null && Object.hasOwn(ZERO_RATED, taxCategory)
    ? { taxCode: ZERO_RATED[taxCategory], taxRate: '0' }
    : null;
}

const NO_PRODUCT = {
  description: null,
  note: null,
  sellerPartNo: null,
  buyerPartNo: null,
  gtin: null,
  quantity: null,
  unitCode: null,
  orderRefs: [],
  deliveryNoteRefs: [],
};

export function readCiiContent(
  root: unknown,
  currency: string | null,
): SupplierEInvoiceContent {
  const trade = child(root, 'SupplyChainTradeTransaction');
  const agreement = child(trade, 'ApplicableHeaderTradeAgreement');
  const delivery = child(trade, 'ApplicableHeaderTradeDelivery');
  const settlement = child(trade, 'ApplicableHeaderTradeSettlement');
  const totals = child(
    settlement,
    'SpecifiedTradeSettlementHeaderMonetarySummation',
  );
  return {
    sellerCountry: code(
      child(agreement, 'SellerTradeParty', 'PostalTradeAddress', 'CountryID'),
    ),
    orderNumber:
      ciiReferences(agreement, 'BuyerOrderReferencedDocument')[0] ?? null,
    deliveryNoteNumber: ciiDeliveryNotes(delivery)[0] ?? null,
    dueDate: ciiDateOf(
      child(
        settlement,
        'SpecifiedTradePaymentTerms',
        'DueDateDateTime',
        'DateTimeString',
      ),
    ),
    payeeIbans: texts(
      children(settlement, 'SpecifiedTradeSettlementPaymentMeans').map(
        (means) => child(means, 'PayeePartyCreditorFinancialAccount', 'IBANID'),
      ),
    ),
    netTotal: amountOf(child(totals, 'TaxBasisTotalAmount')),
    taxTotal: amountOf(
      ofCurrency(children(totals, 'TaxTotalAmount'), currency, (it) => it),
    ),
    prepaidAmount: amountOf(child(totals, 'TotalPrepaidAmount')),
    roundingAmount: amountOf(child(totals, 'RoundingAmount')),
    payableAmount: amountOf(child(totals, 'DuePayableAmount')),
    taxGroups: addUpTaxGroups(
      children(settlement, 'ApplicableTradeTax').map((group) => ({
        ...ciiTax(group),
        net: amountOf(child(group, 'BasisAmount')),
        tax: amountOf(child(group, 'CalculatedAmount')),
      })),
    ),
    lines: numbered([
      ...children(trade, 'IncludedSupplyChainTradeLineItem').map(ciiLine),
      ...children(settlement, 'SpecifiedTradeAllowanceCharge').map(ciiCharge),
    ]),
  };
}

function ciiLine(line: unknown): NewLine {
  const product = child(line, 'SpecifiedTradeProduct');
  const delivery = child(line, 'SpecifiedLineTradeDelivery');
  const settlement = child(line, 'SpecifiedLineTradeSettlement');
  const quantity = child(delivery, 'BilledQuantity');
  return {
    kind: 'ITEM',
    name: textOf(child(product, 'Name')),
    description: textOf(child(product, 'Description')),
    note: joined(
      children(
        child(line, 'AssociatedDocumentLineDocument'),
        'IncludedNote',
      ).map((note) => child(note, 'Content')),
    ),
    sellerPartNo: textOf(child(product, 'SellerAssignedID')),
    buyerPartNo: textOf(child(product, 'BuyerAssignedID')),
    gtin: gtinOf(child(product, 'GlobalID')),
    quantity: decimalOf(quantity),
    unitCode: unitOf(quantity),
    netAmount: amountOf(
      child(
        settlement,
        'SpecifiedTradeSettlementLineMonetarySummation',
        'LineTotalAmount',
      ),
    ),
    ...ciiTax(child(settlement, 'ApplicableTradeTax')),
    orderRefs: ciiReferences(
      child(line, 'SpecifiedLineTradeAgreement'),
      'BuyerOrderReferencedDocument',
    ),
    deliveryNoteRefs: ciiDeliveryNotes(delivery),
    chargeReasonCode: null,
  };
}

function ciiCharge(charge: unknown): NewLine {
  return chargeLine({
    isCharge: isTrue(child(charge, 'ChargeIndicator', 'Indicator')),
    amount: amountOf(child(charge, 'ActualAmount')),
    reason: textOf(child(charge, 'Reason')),
    reasonCode: code(child(charge, 'ReasonCode')),
    tax: ciiTax(child(charge, 'CategoryTradeTax')),
  });
}

const ciiTax = (tax: unknown): TaxOfFile => ({
  taxCategory: code(child(tax, 'CategoryCode')),
  taxRate: decimalOf(child(tax, 'RateApplicablePercent')),
});

const ciiReferences = (node: unknown, name: string): string[] =>
  references(
    children(node, name).map((document) => child(document, 'IssuerAssignedID')),
  );

const ciiDeliveryNotes = (delivery: unknown): string[] => [
  ...ciiReferences(delivery, 'DeliveryNoteReferencedDocument'),
  ...ciiReferences(delivery, 'DespatchAdviceReferencedDocument'),
];

export function readUblContent(
  root: unknown,
  currency: string | null,
): SupplierEInvoiceContent {
  const totals = child(root, 'LegalMonetaryTotal');
  // A second TaxTotal holds the VAT in the accounting currency.
  const taxTotal = ofCurrency(children(root, 'TaxTotal'), currency, (total) =>
    child(total, 'TaxAmount'),
  );
  return {
    sellerCountry: code(
      child(
        root,
        'AccountingSupplierParty',
        'Party',
        'PostalAddress',
        'Country',
        'IdentificationCode',
      ),
    ),
    orderNumber: textOf(
      child(root, 'OrderReference', 'ID'),
      MAX_REFERENCE_LENGTH,
    ),
    deliveryNoteNumber: textOf(
      child(root, 'DespatchDocumentReference', 'ID'),
      MAX_REFERENCE_LENGTH,
    ),
    dueDate: calendarDate(textOf(child(root, 'DueDate'))),
    payeeIbans: texts(
      children(root, 'PaymentMeans').map((means) =>
        child(means, 'PayeeFinancialAccount', 'ID'),
      ),
    ),
    netTotal: amountOf(child(totals, 'TaxExclusiveAmount')),
    taxTotal: amountOf(child(taxTotal, 'TaxAmount')),
    prepaidAmount: amountOf(child(totals, 'PrepaidAmount')),
    roundingAmount: amountOf(child(totals, 'PayableRoundingAmount')),
    payableAmount: amountOf(child(totals, 'PayableAmount')),
    taxGroups: addUpTaxGroups(
      children(taxTotal, 'TaxSubtotal').map((group) => ({
        ...ublTax(child(group, 'TaxCategory')),
        net: amountOf(child(group, 'TaxableAmount')),
        tax: amountOf(child(group, 'TaxAmount')),
      })),
    ),
    lines: numbered([
      ...children(root, 'InvoiceLine').map(ublLine),
      ...children(root, 'AllowanceCharge').map(ublCharge),
    ]),
  };
}

function ublLine(line: unknown): NewLine {
  const item = child(line, 'Item');
  const quantity = child(line, 'InvoicedQuantity');
  return {
    kind: 'ITEM',
    name: textOf(child(item, 'Name')),
    description: textOf(child(item, 'Description')),
    note: joined(children(line, 'Note')),
    sellerPartNo: textOf(child(item, 'SellersItemIdentification', 'ID')),
    buyerPartNo: textOf(child(item, 'BuyersItemIdentification', 'ID')),
    gtin: gtinOf(child(item, 'StandardItemIdentification', 'ID')),
    quantity: decimalOf(quantity),
    unitCode: unitOf(quantity),
    netAmount: amountOf(child(line, 'LineExtensionAmount')),
    ...ublTax(child(item, 'ClassifiedTaxCategory')),
    orderRefs: references(
      children(line, 'OrderLineReference').map((reference) =>
        child(reference, 'OrderReference', 'ID'),
      ),
    ),
    deliveryNoteRefs: references(
      children(line, 'DespatchLineReference').map((reference) =>
        child(reference, 'DocumentReference', 'ID'),
      ),
    ),
    chargeReasonCode: null,
  };
}

function ublCharge(charge: unknown): NewLine {
  return chargeLine({
    isCharge: isTrue(child(charge, 'ChargeIndicator')),
    amount: amountOf(child(charge, 'Amount')),
    reason: textOf(child(charge, 'AllowanceChargeReason')),
    reasonCode: code(child(charge, 'AllowanceChargeReasonCode')),
    tax: ublTax(child(charge, 'TaxCategory')),
  });
}

const ublTax = (tax: unknown): TaxOfFile => ({
  taxCategory: code(child(tax, 'ID')),
  taxRate: decimalOf(child(tax, 'Percent')),
});

/** A charge or allowance of the whole document becomes a line of its own. */
function chargeLine(charge: {
  isCharge: boolean;
  amount: string | null;
  reason: string | null;
  reasonCode: string | null;
  tax: TaxOfFile;
}): NewLine {
  const { isCharge, amount } = charge;
  return {
    ...NO_PRODUCT,
    kind: isCharge ? 'CHARGE' : 'ALLOWANCE',
    name: charge.reason,
    netAmount: isCharge || amount === null ? amount : negated(amount),
    ...charge.tax,
    chargeReasonCode: charge.reasonCode,
  };
}

const negated = (amount: string): string =>
  amount.startsWith('-') ? amount.slice(1) : `-${amount}`;

const numbered = (lines: NewLine[]): SupplierEInvoiceContentLine[] =>
  lines
    .slice(0, MAX_DRAFT_LINES + 1)
    .map((line, index) => ({ no: index + 1, ...line }));

const code = (node: unknown): string | null =>
  textOf(node, MAX_CODE_LENGTH)?.toUpperCase() ?? null;

const isTrue = (node: unknown): boolean =>
  ['true', '1'].includes(textOf(node) ?? '');

const texts = (nodes: unknown[], maxLength?: number): string[] =>
  [...new Set(nodes.flatMap((node) => textOf(node, maxLength) ?? []))].slice(
    0,
    MAX_LIST_VALUES,
  );

const references = (nodes: unknown[]): string[] =>
  texts(nodes, MAX_REFERENCE_LENGTH);

const joined = (nodes: unknown[]): string | null =>
  textOf(texts(nodes).join(' '), MAX_NOTE_LENGTH);

const gtinOf = (node: unknown): string | null =>
  attributeOf(node, 'schemeID') === GTIN_SCHEME ? textOf(node) : null;

/** Quantities may have more decimals than amounts. */
function decimalOf(node: unknown): string | null {
  const value = textOf(node);
  return value && /^-?\d{1,13}(?:\.\d{1,12})?$/.test(value) ? value : null;
}

const unitOf = (quantity: unknown): string | null =>
  attributeOf(quantity, 'unitCode')?.toUpperCase() ?? null;

/** The element in the invoice currency, else the first one. */
function ofCurrency(
  nodes: unknown[],
  currency: string | null,
  amountNode: (node: unknown) => unknown,
): unknown {
  return (
    nodes.find(
      (node) => attributeOf(amountNode(node), 'currencyID') === currency,
    ) ?? nodes[0]
  );
}

/** `amountOf` allows at most two decimals, so the digits are the cents; nothing is rounded. */
function centsOf(amount: string | null): number {
  const [units, decimals = ''] = (amount ?? '0').split('.');
  return Number(units + decimals.padEnd(2, '0'));
}

function addUpTaxGroups(
  groups: Array<TaxOfFile & { net: string | null; tax: string | null }>,
): EInvoiceTaxGroup[] {
  const sums = new Map<
    string,
    Pick<EInvoiceTaxGroup, 'taxCode' | 'taxRate'> & { net: number; tax: number }
  >();
  for (const group of groups) {
    const mapped = purchaseTaxOf(group);
    // Its lines give the finding TAX_UNSUPPORTED.
    if (!mapped) continue;
    const key = `${mapped.taxCode}:${mapped.taxRate}`;
    const sum = sums.get(key) ?? { ...mapped, net: 0, tax: 0 };
    sum.net += centsOf(group.net);
    sum.tax += centsOf(group.tax);
    sums.set(key, sum);
  }
  return [...sums.values()].map((sum) => ({
    ...sum,
    net: (sum.net / 100).toFixed(2),
    tax: (sum.tax / 100).toFixed(2),
  }));
}
