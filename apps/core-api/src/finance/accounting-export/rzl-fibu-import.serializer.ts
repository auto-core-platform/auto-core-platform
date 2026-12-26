import { STEUERCODE_KEY_BY_TAX_CASE } from '../accounting-profile/accounting-profile.serializer-params.js';
import type { TaxFreeCase } from '../accounting-profile/accounting-profile.types.js';
import {
  isCustomerMoneyKind,
  isPlainBookingKind,
} from './accounting-export.types.js';
import { createHash } from 'node:crypto';
import {
  buildReadableExportFilename,
  hasReadableFilenameInput,
} from './accounting-export-filename.js';
import iconv from 'iconv-lite';
import { DEFAULT_RZL_FORMAT_VERSION } from '../accounting-profile/accounting-profile.codes.js';
import {
  parseAccountingProfileSerializerParams,
  type RzlSteuercodes,
} from '../accounting-profile/accounting-profile.serializer-params.js';
import { isRzlSafeText } from '../accounting-profile/rzl-text-rules.js';
import type {
  AccountingExportBookingRow,
  AccountingExportProfileSnapshot,
} from './accounting-export.types.js';
import type {
  AccountingExportSerializerInput,
  AccountingExportSerializerResult,
} from './accounting-export-serializer.types.js';
import {
  RZL_BOOKING_COLUMNS,
  RZL_BUCHUNGSART_BY_DOCUMENT_KIND,
  RZL_CURRENCY,
  RZL_FIELD_SEPARATOR,
  RZL_LINE_BREAK,
  RZL_OP_MODUS_BY_DOCUMENT_KIND,
  RZL_RECORD_BOOKING,
  RZL_RECORD_COLUMNS,
  RZL_RECORD_HEADER,
  RZL_STEUERCODE_KEY_BY_TAX_RATE,
  type RzlBookingColumn,
} from './rzl-format.constants.js';

export type RzlFibuImportResult = AccountingExportSerializerResult & {
  csvText: string;
};

const MONEY_PATTERN = /^\d+(\.\d{1,2})?$/;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const ACCOUNT_LENGTH_PATTERN = /^[1-8]$/;

/** Text fields are double-quoted; text the file cannot carry is rejected, never escaped or truncated. */
function quoteRzlText(value: string): string {
  if (!isRzlSafeText(value)) {
    throw new Error(
      `RZL field cannot be written to a Windows-1252 import file: ${value}`,
    );
  }
  return `"${value}"`;
}

/** Decimal comma, two places, unsigned: credits keep positive amounts and use H. */
export function formatRzlAmount(amount: string): string {
  if (!MONEY_PATTERN.test(amount)) {
    throw new Error(`Invalid RZL amount: ${amount}`);
  }
  const [whole, fraction = ''] = amount.split('.');
  return `${whole},${fraction.padEnd(2, '0')}`;
}

export function formatRzlDate(isoDate: string): string {
  const match = ISO_DATE_PATTERN.exec(isoDate);
  if (!match) {
    throw new Error(`Invalid ISO date for RZL: ${isoDate}`);
  }
  return `${match[3]}.${match[2]}.${match[1]}`;
}

/** Creation timestamp in UTC as YYYYMMDDHHMMSS. */
export function formatRzlTimestampUtc(createdAt: Date): string {
  return createdAt
    .toISOString()
    .replace(/\.\d{3}Z$/, '')
    .replace(/[-:T]/g, '');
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

function buildHeaderFields(
  profile: AccountingExportProfileSnapshot,
  dateFrom: string,
  dateTo: string,
  createdAt: Date,
): string[] {
  if (profile.formatVersion !== DEFAULT_RZL_FORMAT_VERSION) {
    throw new Error('RZL profile format version is not the pinned layout');
  }
  const firmNumber = parseAccountingProfileSerializerParams(
    profile.serializerParams,
  ).rzl?.firmNumber?.trim();
  if (!firmNumber) {
    throw new Error('RZL firm number is required');
  }
  if (!profile.chart) {
    throw new Error('RZL chart is required');
  }
  if (
    profile.accountLength === null ||
    !ACCOUNT_LENGTH_PATTERN.test(String(profile.accountLength))
  ) {
    throw new Error('RZL account length must be between 1 and 8');
  }

  return [
    RZL_RECORD_HEADER,
    quoteRzlText(DEFAULT_RZL_FORMAT_VERSION),
    quoteRzlText(firmNumber),
    formatRzlTimestampUtc(createdAt),
    formatRzlDate(dateFrom),
    formatRzlDate(dateTo),
    quoteRzlText(RZL_CURRENCY),
    quoteRzlText(profile.chart),
    String(profile.accountLength),
  ];
}

/** A customer payment settles the open item of its invoice (AUT-4531); other plain bookings have none. */
function rzlOpenItem(
  row: AccountingExportBookingRow,
): Pick<Record<RzlBookingColumn, string>, 'OP_BELEGNUMMER' | 'OP_MODUS'> {
  if (!isCustomerMoneyKind(row.documentKind)) {
    return {
      OP_BELEGNUMMER: '',
      OP_MODUS: RZL_OP_MODUS_BY_DOCUMENT_KIND.STOCK_ADJUSTMENT,
    };
  }
  return {
    OP_BELEGNUMMER: quoteRzlText(row.documentNumber),
    OP_MODUS: row.polarity === 'H' ? 'M' : 'E',
  };
}

function buildRzlStockAdjustmentFields(
  row: AccountingExportBookingRow,
): string[] {
  if (row.buKey !== null) {
    throw new Error('RZL rows must not carry DATEV BU keys');
  }
  const byColumn: Record<RzlBookingColumn, string> = {
    SATZART: RZL_RECORD_BOOKING,
    BUCHUNGSART: RZL_BUCHUNGSART_BY_DOCUMENT_KIND.STOCK_ADJUSTMENT,
    BELEGDATUM: formatRzlDate(row.documentDate),
    BELEGNUMMER: quoteRzlText(row.documentNumber),
    SOLL_HABEN: row.polarity,
    BETRAG: formatRzlAmount(row.gross),
    KONTO: row.debtorAccount ? quoteRzlText(row.debtorAccount) : '',
    GEGENKONTO: row.revenueAccount ? quoteRzlText(row.revenueAccount) : '',
    STEUERCODE: '',
    BUCHUNGSTEXT: quoteRzlText(row.bookingText),
    ...rzlOpenItem(row),
    KOSTENSTELLE: '',
  };
  return RZL_BOOKING_COLUMNS.map((name) => byColumn[name]);
}

/**
 * Booking fields for one frozen line in `RZL_BOOKING_COLUMNS` order (ACP draft).
 */
export function buildRzlFibuImportBookingFields(
  row: AccountingExportBookingRow,
  steuercodes: RzlSteuercodes,
): string[] {
  if (isPlainBookingKind(row.documentKind)) {
    return buildRzlStockAdjustmentFields(row);
  }
  // A reversal (AUT-2954) debits again, on the open item of the original invoice.
  const isReversal = row.documentKind === 'CREDIT_NOTE_REVERSAL';
  const isCredit = row.documentKind === 'CREDIT_NOTE' || isReversal;
  // Credit notes and incoming bills credit their account; sales invoices debit it.
  const expectedPolarity =
    row.documentKind === 'INVOICE' || isReversal ? 'S' : 'H';
  // Incoming bills with a negative sum per VAT rate (returns / counter-entries) are debit rows;
  // so are negative lines of sales documents (AUT-2942).
  if (
    row.documentKind !== 'PURCHASE_INVOICE' &&
    row.documentKind !== 'VENDOR_CREDIT_NOTE' &&
    !row.lineReversed &&
    row.polarity !== expectedPolarity
  ) {
    throw new Error(
      `RZL row polarity ${row.polarity} does not match ${row.documentKind}`,
    );
  }
  if (row.buKey !== null) {
    throw new Error('RZL rows must not carry DATEV BU keys');
  }
  // A supplier credit note without bill reference has no item to reduce.
  const unlinkedVendorCredit =
    row.documentKind === 'VENDOR_CREDIT_NOTE' && !row.originalInvoiceNumber;
  const opReference = isCredit
    ? row.originalInvoiceNumber
    : row.documentKind === 'VENDOR_CREDIT_NOTE'
      ? (row.originalInvoiceNumber ?? row.documentNumber)
      : row.documentNumber;
  if (!opReference) {
    throw new Error('RZL credit rows require the original invoice number');
  }

  const byColumn: Record<RzlBookingColumn, string> = {
    SATZART: RZL_RECORD_BOOKING,
    BUCHUNGSART: RZL_BUCHUNGSART_BY_DOCUMENT_KIND[row.documentKind],
    BELEGDATUM: formatRzlDate(row.documentDate),
    BELEGNUMMER: quoteRzlText(row.documentNumber),
    SOLL_HABEN: row.polarity,
    BETRAG: formatRzlAmount(row.gross),
    KONTO: quoteRzlText(row.debtorAccount),
    GEGENKONTO: quoteRzlText(row.revenueAccount),
    STEUERCODE:
      row.roundingSteuercode ??
      resolveRzlSteuercode(row.taxRate, steuercodes, row.taxCase),
    BUCHUNGSTEXT: quoteRzlText(row.bookingText),
    OP_BELEGNUMMER: quoteRzlText(opReference),
    OP_MODUS: unlinkedVendorCredit
      ? 'E'
      : RZL_OP_MODUS_BY_DOCUMENT_KIND[row.documentKind],
    KOSTENSTELLE: '',
  };

  return RZL_BOOKING_COLUMNS.map((name) => byColumn[name]);
}

/**
 * Pure, deterministic RZL FIBU serialization of frozen run facts. Steuercodes
 * come only from the run's frozen profile snapshot; no live lookup happens here.
 */
export function serializeRzlFibuImport(
  input: AccountingExportSerializerInput,
): RzlFibuImportResult {
  const steuercodes = parseAccountingProfileSerializerParams(
    input.profile.serializerParams,
  ).rzl?.steuercodes ?? { vat20: null, vat13: null, vat10: null };

  const lines = [
    buildHeaderFields(
      input.profile,
      input.dateFrom,
      input.dateTo,
      input.createdAt,
    ).join(RZL_FIELD_SEPARATOR),
    [RZL_RECORD_COLUMNS, ...RZL_BOOKING_COLUMNS.slice(1)].join(
      RZL_FIELD_SEPARATOR,
    ),
    ...input.rows.map((row) =>
      buildRzlFibuImportBookingFields(row, steuercodes).join(
        RZL_FIELD_SEPARATOR,
      ),
    ),
  ];

  const csvText = `${lines.join(RZL_LINE_BREAK)}${RZL_LINE_BREAK}`;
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
