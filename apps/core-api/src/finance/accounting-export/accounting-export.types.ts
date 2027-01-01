import type { TaxFreeCase } from '../accounting-profile/accounting-profile.types.js';
export type AccountingExportDocumentKind =
  | 'INVOICE'
  | 'CREDIT_NOTE'
  | 'CREDIT_NOTE_REVERSAL'
  | 'STOCK_ADJUSTMENT'
  | 'PURCHASE_INVOICE'
  | 'VENDOR_CREDIT_NOTE'
  | 'WRITE_OFF'
  | 'VEHICLE_PURCHASE'
  | 'VEHICLE_PURCHASE_OFFSET'
  | 'VEHICLE_TRADE_IN_CORRECTION'
  | 'VEHICLE_TRADE_IN_RETURN'
  | 'VEHICLE_PREPARATION_COST'
  | 'VEHICLE_COST_OF_SALE'
  | 'CUSTOMER_PAYMENT'
  | 'CUSTOMER_REFUND'
  | 'CUSTOMER_OFFSET';

export type AccountingExportBlockerCode =
  | 'LEGACY_DOCUMENT_UNSUPPORTED'
  | 'UNSUPPORTED_EXPORT_TAX_MODE'
  | 'PASS_THROUGH_ACCOUNT_MISSING'
  | 'NOVA_ACCOUNT_MISSING'
  | 'UNSUPPORTED_EXPORT_COUNTRY'
  | 'EXPORT_PROFILE_COUNTRY_MISMATCH'
  | 'ACCOUNTING_MAPPING_INCOMPLETE'
  | 'ROUNDING_ACCOUNT_MISSING'
  | 'MISSING_OWNERSHIP_EVIDENCE'
  | 'CANCELLED_DOCUMENT'
  | 'INACTIVE_SITE_BLOCKED'
  | 'MISSING_CREDITOR_ACCOUNT'
  | 'MISSING_LEGAL_ENTITY'
  | 'EXPORT_AMOUNT_UNWRITABLE'
  | 'PURCHASE_PROFILE_UNSUPPORTED'
  | 'PURCHASE_TAX_RATE_UNSUPPORTED'
  | 'PURCHASE_EXPORT_TAX_KEY_MISSING'
  | 'PURCHASE_THIRD_COUNTRY_ACCOUNT_MISSING'
  | 'TRADE_IN_ACCOUNT_MISSING'
  | 'VEHICLE_STOCK_ACCOUNT_MISSING'
  | 'VEHICLE_PURCHASE_NOT_LINKED'
  | 'VEHICLE_SELLER_ACCOUNT_MISSING'
  | 'VEHICLE_WORK_ACCOUNT_MISSING'
  | 'VEHICLE_EXTERNAL_COST_ACCOUNT_MISSING'
  | 'VEHICLE_COST_OF_SALE_ACCOUNT_MISSING'
  | 'CUSTOMER_PAYMENT_SOURCE_MISSING'
  | 'CUSTOMER_PAYMENT_ACCOUNT_MISSING'
  | 'CUSTOMER_OFFSET_ACCOUNT_MISSING'
  | 'PURCHASE_RATED_LINE_NOT_EXPORTABLE';

export type AccountingExportBlocker = {
  code: AccountingExportBlockerCode;
  message: string;
  documentId?: string;
  documentKind?: AccountingExportDocumentKind;
  documentNumber?: string | null;
  /** Set when an invoice line has no frozen account and can get one later (AUT-2899). */
  line?: AccountingExportBlockedLine;
};

export type AccountingExportBlockedLine = {
  itemId: string;
  /** 1-based position on the document. */
  lineNumber: number;
  description: string;
  /** Invoice of the line when the blocked document is not that invoice (a customer payment). */
  invoiceId?: string;
};

export type AccountingExportLeftOutDocument = {
  id: string;
  kind: AccountingExportDocumentKind;
  number: string | null;
  date: string;
  grossTotal: string | null;
  code: AccountingExportBlockerCode;
  message: string;
};

/** Documents the profile cannot book; reported with the run, never in the file (AUT-2876). */
export type AccountingExportLeftOut = {
  documentCount: number;
  grossTotal: string;
  documents: AccountingExportLeftOutDocument[];
};

export type AccountingExportManifestDocument = {
  id: string;
  kind: AccountingExportDocumentKind;
  number: string | null;
  date: string;
  siteId: string;
  snapshotHash: string;
  lineIds: string[];
  /** AUT-3338: one of several entries of the same document; the receipt day of a down payment. */
  part?: string;
  /** AUT-3338: the amount booked, where it is not the document's own total (down payments). */
  bookedGross?: string;
};

export type AccountingExportBookingRow = {
  documentId: string;
  /** A write-off books as a credit (its counter booking as an invoice), never as a kind of its own. */
  documentKind: Exclude<AccountingExportDocumentKind, 'WRITE_OFF'>;
  documentNumber: string;
  documentDate: string;
  /** AUT-4613: posting day of a supplier bill or credit; set only when it differs from `documentDate`. */
  postingDate?: string;
  /** AUT-4535: date of supply of an invoice or credit note; absent on other kinds. */
  supplyDate?: string;
  /** AUT-4535: day that decides the VAT period; set together with `supplyDate`. */
  taxPeriodDate?: string;
  lineId: string;
  polarity: 'S' | 'H';
  net: string;
  tax: string;
  taxRate: string;
  /** AUT-3330: set on rows of a tax-free or not taxable document; picks its Steuercode. */
  taxCase?: TaxFreeCase;
  /** Buyer's VAT ID, set with `taxCase`; the RZL file carries it. */
  customerVatId?: string;
  /** Purchase tax code (DOMESTIC, INTRA_COMMUNITY, ...); only set on purchase invoice rows. */
  taxCode?: string;
  gross: string;
  debtorAccount: string;
  revenueAccount: string;
  buKey: string | null;
  /** RZL and BMD: the Steuercode to write instead of the one of the rate; empty writes none. */
  roundingSteuercode?: string;
  /** A negative document line booked with positive amounts on the opposite side (AUT-2942). */
  lineReversed?: boolean;
  bookingText: string;
  originalInvoiceNumber?: string;
};

type CustomerMoneyKind =
  'CUSTOMER_PAYMENT' | 'CUSTOMER_REFUND' | 'CUSTOMER_OFFSET';

type PlainBookingKind =
  | 'STOCK_ADJUSTMENT'
  | 'VEHICLE_PURCHASE'
  | 'VEHICLE_PURCHASE_OFFSET'
  | 'VEHICLE_TRADE_IN_CORRECTION'
  | 'VEHICLE_TRADE_IN_RETURN'
  | 'VEHICLE_PREPARATION_COST'
  | 'VEHICLE_COST_OF_SALE'
  | CustomerMoneyKind;

/** Money movements on the customer account (AUT-4531): settled by open item, never part of a turnover sum. */
export function isCustomerMoneyKind(
  kind: AccountingExportDocumentKind,
): kind is CustomerMoneyKind {
  return (
    kind === 'CUSTOMER_PAYMENT' ||
    kind === 'CUSTOMER_REFUND' ||
    kind === 'CUSTOMER_OFFSET'
  );
}

/** Account and counter account without tax or open item: stock adjustments, vehicle bookings and customer payments. */
export function isPlainBookingKind(
  kind: AccountingExportDocumentKind,
): kind is PlainBookingKind {
  return (
    kind === 'STOCK_ADJUSTMENT' ||
    kind === 'VEHICLE_PURCHASE' ||
    kind === 'VEHICLE_PURCHASE_OFFSET' ||
    kind === 'VEHICLE_TRADE_IN_CORRECTION' ||
    kind === 'VEHICLE_TRADE_IN_RETURN' ||
    kind === 'VEHICLE_PREPARATION_COST' ||
    kind === 'VEHICLE_COST_OF_SALE' ||
    isCustomerMoneyKind(kind)
  );
}

export type AccountingExportProfileSnapshot = {
  version: number;
  profileCode: string | null;
  formatVersion: string | null;
  chart: string | null;
  accountLength: number | null;
  advisorNumber: string | null;
  clientNumber: string | null;
  fiscalYearStartMonth: number | null;
  defaultDebtorAccount: string | null;
  serializerParams: Record<string, unknown>;
  isEnabled: boolean;
};

export type AccountingExportCandidate = {
  id: string;
  kind: AccountingExportDocumentKind;
  number: string | null;
  date: string;
  /** AUT-4613: day that puts the document into a period (posting date); set only when it differs from `date`. */
  periodDate?: string;
  /** AUT-3338: set when a document has an entry per day; the receipt day of a down payment. */
  part?: string;
  /** AUT-3338: the amount booked, where it is not the document's own total (down payments). */
  bookedGross?: string;
  siteId: string;
  // Catalog item of a STOCK_ADJUSTMENT; used for the deep link (AUT-1308).
  inventoryItemId?: string;
  /** Vehicle of a preparation cost or sale of a cost of sale; used for the deep link (AUT-4528). */
  linkedId?: string;
  /** Invoice of a WRITE_OFF or a customer payment; used for the deep link. */
  invoiceId?: string;
  snapshotHash: string;
  rows: AccountingExportBookingRow[];
  blockers: AccountingExportBlocker[];
  /** AUT-4884: the number in the file, set when it cannot carry the supplier's own. */
  numberInFile?: string;
  /** Incoming bill with an IG/§ 13b line without a stored rate: 19 % is assumed. */
  exportTaxRateAssumed?: boolean;
  /** Customer name from the frozen snapshot (readiness list only). */
  partyName?: string | null;
  /** Supplier of an incoming bill (readiness list only). */
  vendorId?: string;
  /** Signed gross total from the frozen snapshot; credit notes are negative. */
  grossTotal?: string | null;
  /** AUT-4888: takes back a delivered document whose rows were not found in its file, so today's accounts are used. */
  onCurrentSettings?: boolean;
  /** AUT-4417/4528: a vehicle booking an earlier run wrote; kept for readiness and changes, never written again. */
  alreadyExported?: boolean;
};

export type AccountingExportTotalsBucket = {
  account: string;
  taxRate: string;
  net: string;
  tax: string;
  gross: string;
};
