import { createHash } from 'node:crypto';
import iconv from 'iconv-lite';
import { DEFAULT_RZL_FORMAT_VERSION } from '../accounting-profile/accounting-profile.codes.js';
import {
  parseAccountingProfileSerializerParams,
  STEUERCODE_KEY_BY_TAX_CASE,
  type RzlSteuercodes,
} from '../accounting-profile/accounting-profile.serializer-params.js';
import type { TaxFreeCase } from '../accounting-profile/accounting-profile.types.js';
import { isRzlSafeText } from '../accounting-profile/rzl-text-rules.js';
import {
  buildReadableExportFilename,
  hasReadableFilenameInput,
} from './accounting-export-filename.js';
import type {
  AccountingExportSerializerInput,
  AccountingExportSerializerResult,
} from './accounting-export-serializer.types.js';
import {
  isCustomerMoneyKind,
  isPlainBookingKind,
  type AccountingExportBookingRow,
} from './accounting-export.types.js';
import {
  RZL_ACCOUNT_PATTERN,
  RZL_BUCHUNGSART,
  RZL_CURRENCY,
  RZL_FIBU_EURO_PUBLIC_FIELD_NAMES,
  RZL_FIELD_SEPARATOR,
  RZL_LINE_BREAK,
  RZL_MAX_BELEGNUMMER_LENGTH,
  RZL_MAX_OP_NUMBER_LENGTH,
  RZL_MAX_TEXT_LINE_LENGTH,
  RZL_SONDERCODE_PAYMENT,
  RZL_SONDERCODE_REVERSE_CHARGE,
  RZL_STEUERCODE_KEY_BY_TAX_RATE,
  RZL_UST_CODE_INPUT_TAX,
  RZL_UST_CODE_OUTPUT_TAX,
  RZL_UID_PATTERN,
  RZL_UST_KEY_PATTERN,
  RZL_UST_LAND_AT,
  type RzlColumn,
} from './rzl-format.constants.js';

export type RzlFibuImportResult = AccountingExportSerializerResult & {
  csvText: string;
};

type RzlLine = Partial<Record<RzlColumn, string>>;
type Side = 'S' | 'H';
type TaxFields = { key: string; code: string; sondercode: string };

const MONEY_PATTERN = /^\d+(\.\d{1,2})?$/;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const NO_TAX: TaxFields = { key: '', code: '', sondercode: '' };

/** The format has no quoting, so text that would break a row is rejected, never escaped. */
function safeText(value: string): string {
  if (!isRzlSafeText(value)) {
    throw new Error(
      `RZL field cannot be written to a Windows-1252 import file: ${value}`,
    );
  }
  return value;
}

function account(value: string): string {
  if (!RZL_ACCOUNT_PATTERN.test(value)) {
    throw new Error(`RZL account must be 1 to 9 digits: "${value}"`);
  }
  return value;
}

/** Decimal comma, two places. Signs are set by the caller. */
export function formatRzlAmount(amount: string): string {
  if (!MONEY_PATTERN.test(amount)) {
    throw new Error(`Invalid RZL amount: ${amount}`);
  }
  const [whole, fraction = ''] = amount.split('.');
  return `${whole},${fraction.padEnd(2, '0')}`;
}

/** TTMMJJJJ. */
export function formatRzlDate(isoDate: string): string {
  const match = ISO_DATE_PATTERN.exec(isoDate);
  if (!match) {
    throw new Error(`Invalid ISO date for RZL: ${isoDate}`);
  }
  return `${match[3]}${match[2]}${match[1]}`;
}

/** OP-Nummer is numeric: the digits of the document number. Empty means no open item. */
export function rzlOpNumber(documentNumber: string): string {
  return documentNumber
    .replace(/\D/g, '')
    .replace(/^0+/, '')
    .slice(-RZL_MAX_OP_NUMBER_LENGTH);
}

export function resolveRzlSteuercode(
  taxRate: string,
  steuercodes: RzlSteuercodes,
  taxCase?: TaxFreeCase,
): string {
  const key = taxCase
    ? STEUERCODE_KEY_BY_TAX_CASE[taxCase]
    : RZL_STEUERCODE_KEY_BY_TAX_RATE.get(Number(taxRate).toFixed(2));
  const code = key ? steuercodes[key] : null;
  if (!code) {
    throw new Error(`No RZL Steuercode is configured for VAT rate ${taxRate}`);
  }
  return code;
}

const isPurchaseKind = (row: AccountingExportBookingRow): boolean =>
  row.documentKind === 'PURCHASE_INVOICE' ||
  row.documentKind === 'VENDOR_CREDIT_NOTE';

/** Side of the debtor or creditor line that a kind normally books. */
function assertPolarity(row: AccountingExportBookingRow): void {
  // Incoming bills book either way (returns); so do negative lines of sales documents (AUT-2942).
  if (isPlainBookingKind(row.documentKind)) return;
  if (isPurchaseKind(row) || row.lineReversed) return;
  const expected: Side =
    row.documentKind === 'INVOICE' ||
    row.documentKind === 'CREDIT_NOTE_REVERSAL'
      ? 'S'
      : 'H';
  if (row.polarity !== expected) {
    throw new Error(
      `RZL row polarity ${row.polarity} does not match ${row.documentKind}`,
    );
  }
}

/** USt-Schluessel, USt-Code and Sondercode of one row. */
function taxFields(
  row: AccountingExportBookingRow,
  steuercodes: RzlSteuercodes,
): TaxFields {
  if (isPlainBookingKind(row.documentKind)) {
    return {
      ...NO_TAX,
      sondercode: isCustomerMoneyKind(row.documentKind)
        ? RZL_SONDERCODE_PAYMENT
        : '',
    };
  }
  const key =
    row.roundingSteuercode ??
    resolveRzlSteuercode(row.taxRate, steuercodes, row.taxCase);
  if (key === '') return NO_TAX;
  if (!RZL_UST_KEY_PATTERN.test(key)) {
    throw new Error(`RZL USt-Schluessel must be 1 or 2 digits: ${key}`);
  }
  return {
    key,
    code: isPurchaseKind(row)
      ? RZL_UST_CODE_INPUT_TAX
      : RZL_UST_CODE_OUTPUT_TAX,
    sondercode:
      row.taxCase === 'REVERSE_CHARGE' && Number(key) === 1
        ? RZL_SONDERCODE_REVERSE_CHARGE
        : '',
  };
}

function belegkreis(row: AccountingExportBookingRow): string {
  if (isCustomerMoneyKind(row.documentKind)) return 'BA';
  if (isPlainBookingKind(row.documentKind)) return 'BV';
  return isPurchaseKind(row) ? 'ER' : 'AR';
}

function openItem(row: AccountingExportBookingRow): string {
  if (isCustomerMoneyKind(row.documentKind)) {
    return rzlOpNumber(row.documentNumber);
  }
  if (isPlainBookingKind(row.documentKind)) return '';
  const isCredit =
    row.documentKind === 'CREDIT_NOTE' ||
    row.documentKind === 'CREDIT_NOTE_REVERSAL';
  if (isCredit && !row.originalInvoiceNumber) {
    throw new Error('RZL credit rows require the original invoice number');
  }
  // A credit reduces the open item of the invoice or bill it refers to.
  return rzlOpNumber(row.originalInvoiceNumber ?? row.documentNumber);
}

/** The fields both lines of a booking share. */
function commonFields(row: AccountingExportBookingRow): RzlLine {
  assertPolarity(row);
  if (row.buKey !== null) {
    throw new Error('RZL rows must not carry DATEV BU keys');
  }
  const text = safeText(row.bookingText);
  return {
    'OP-Nummer': openItem(row),
    'Beleg-Datum': formatRzlDate(row.documentDate),
    Waehrung: RZL_CURRENCY,
    Belegkreis: belegkreis(row),
    Belegnummer: safeText(row.documentNumber).slice(
      -RZL_MAX_BELEGNUMMER_LENGTH,
    ),
    'USt-Land': RZL_UST_LAND_AT,
    Buchungstext: text.slice(0, RZL_MAX_TEXT_LINE_LENGTH),
    'Buchungstext 2. Zeile': text.slice(
      RZL_MAX_TEXT_LINE_LENGTH,
      RZL_MAX_TEXT_LINE_LENGTH * 2,
    ),
    // Export cases carry any stored text; one that does not fit the field stays out.
    'UID-Nummer': RZL_UID_PATTERN.test(row.customerVatId ?? '')
      ? row.customerVatId!
      : '',
  };
}

function amounts(side: Side, amount: string, tax = '0,00'): RzlLine {
  return {
    Sollbetrag: side === 'S' ? amount : '0,00',
    Habenbetrag: side === 'H' ? amount : '0,00',
    Steuerbetrag: tax,
  };
}

function taxColumns(tax: TaxFields): RzlLine {
  return {
    'USt-Schluessel': tax.key,
    'USt-Code': tax.code,
    'USt-Sondercode': tax.sondercode,
  };
}

/** Line on the revenue, expense or counter account: net amount and tax. */
function counterLine(
  row: AccountingExportBookingRow,
  steuercodes: RzlSteuercodes,
  buchungsart: string,
): RzlLine {
  const side: Side = row.polarity === 'S' ? 'H' : 'S';
  const taxed = !isPlainBookingKind(row.documentKind) && Number(row.tax) !== 0;
  // The tax is negative when a booking takes a sale or a purchase back.
  const normalSide: Side = isPurchaseKind(row) ? 'S' : 'H';
  const tax = taxed
    ? `${side === normalSide ? '' : '-'}${formatRzlAmount(row.tax)}`
    : '0,00';
  return {
    ...commonFields(row),
    Kontonummer: account(row.revenueAccount),
    Gegenkonto: account(row.debtorAccount),
    ...amounts(side, formatRzlAmount(taxed ? row.net : row.gross), tax),
    ...taxColumns(taxFields(row, steuercodes)),
    Buchungsart: buchungsart,
  };
}

/** Line on the debtor, creditor or first account: the gross amount. */
function accountLine(
  row: AccountingExportBookingRow,
  steuercodes: RzlSteuercodes,
): RzlLine {
  return {
    ...commonFields(row),
    Kontonummer: account(row.debtorAccount),
    Gegenkonto: account(row.revenueAccount),
    ...amounts(row.polarity, formatRzlAmount(row.gross)),
    ...taxColumns(taxFields(row, steuercodes)),
    Buchungsart: RZL_BUCHUNGSART.WITH_COUNTER_LINE,
  };
}

const cents = (amount: string): number => Math.round(Number(amount) * 100);

/** Split total on the debtor or creditor; tax keys that differ between the lines are 0 (handbook 14b). */
function splitTotalLine(
  rows: AccountingExportBookingRow[],
  steuercodes: RzlSteuercodes,
): RzlLine {
  const signed = rows.reduce(
    (sum, row) => sum + (row.polarity === 'S' ? 1 : -1) * cents(row.gross),
    0,
  );
  const [first, ...rest] = rows.map((row) => taxFields(row, steuercodes));
  const same = rest.every(
    (tax) => tax.key === first.key && tax.sondercode === first.sondercode,
  );
  return {
    ...commonFields(rows[0]),
    Kontonummer: account(rows[0].debtorAccount),
    Gegenkonto: '0',
    ...amounts(
      signed < 0 ? 'H' : 'S',
      formatRzlAmount((Math.abs(signed) / 100).toFixed(2)),
    ),
    ...taxColumns(same ? first : { key: '0', code: '0', sondercode: '' }),
    Buchungsart: RZL_BUCHUNGSART.SPLIT_TOTAL_LINE,
  };
}

/**
 * Rows of one document, date and account form one booking; plain bookings stay separate. A down payment invoice books
 * each receipt day under the same document id (AUT-3338).
 */
function groupDocumentRows(
  rows: AccountingExportBookingRow[],
): AccountingExportBookingRow[][] {
  const groups = new Map<string, AccountingExportBookingRow[]>();
  rows.forEach((row, index) => {
    const key = isPlainBookingKind(row.documentKind)
      ? `${index}`
      : `${row.documentKind}|${row.documentId}|${row.documentDate}|${row.debtorAccount}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  });
  return [...groups.values()];
}

function bookingLines(
  rows: AccountingExportBookingRow[],
  steuercodes: RzlSteuercodes,
): RzlLine[] {
  if (rows.length === 1) {
    return [
      accountLine(rows[0], steuercodes),
      counterLine(rows[0], steuercodes, RZL_BUCHUNGSART.WITH_COUNTER_LINE),
    ];
  }
  return [
    splitTotalLine(rows, steuercodes),
    ...rows.map((row) =>
      counterLine(row, steuercodes, RZL_BUCHUNGSART.SPLIT_COUNTER_LINE),
    ),
  ];
}

/** The import lines of the frozen rows, each with all 41 fields in handbook order. */
export function buildRzlFibuImportLines(
  rows: AccountingExportBookingRow[],
  steuercodes: RzlSteuercodes,
): string[][] {
  return groupDocumentRows(rows)
    .flatMap((group) => bookingLines(group, steuercodes))
    .map((line) =>
      RZL_FIBU_EURO_PUBLIC_FIELD_NAMES.map((name) => line[name] ?? ''),
    );
}

/**
 * Pure, deterministic serialization of frozen run facts into the RZL FIBU
 * Euro-Version import file. Steuercodes come only from the run's frozen profile
 * snapshot; no live lookup happens here.
 */
export function serializeRzlFibuImport(
  input: AccountingExportSerializerInput,
): RzlFibuImportResult {
  if (input.profile.formatVersion !== DEFAULT_RZL_FORMAT_VERSION) {
    throw new Error('RZL profile format version is not the pinned layout');
  }
  const steuercodes = parseAccountingProfileSerializerParams(
    input.profile.serializerParams,
  ).rzl?.steuercodes ?? { vat20: null, vat13: null, vat10: null };

  const csvText = buildRzlFibuImportLines(input.rows, steuercodes)
    .map((fields) => `${fields.join(RZL_FIELD_SEPARATOR)}${RZL_LINE_BREAK}`)
    .join('');
  const bytes = iconv.encode(csvText, 'win1252');
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  return {
    bytes,
    sha256,
    rowCount: input.rows.length,
    byteLength: bytes.length,
    csvText,
  };
}

export function buildRzlAccountingExportFilename(input: {
  legalEntityId: string;
  dateFrom: string;
  dateTo: string;
  runId: string;
  legalEntityName?: string;
  sequence?: number;
}): string {
  if (hasReadableFilenameInput(input)) {
    return buildReadableExportFilename('RZL', input);
  }
  return `RZL_${input.legalEntityId}_${input.dateFrom}_${input.dateTo}_${input.runId}.csv`;
}
