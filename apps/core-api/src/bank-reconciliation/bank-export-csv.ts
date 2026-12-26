import { sanitizeCompanyForFilename } from '../finance/accounting-export/accounting-export-filename.js';
import { calendarDateInTimeZone } from '../sales/helpers/invoice-number.helpers.js';

const EXPORT_TIME_ZONE = 'Europe/Vienna';

/**
 * ADR-0040 incremental reconciliation CSV: one line per new payment or reversal. `MANUAL` is a transfer recorded by
 * hand on the invoice (AUT-2640): no statement line, so bank reference and remainder are empty.
 */
export type BankExportLine = {
  /** LEGACY: a credit filed under an open item of the previous system (AUT-2978). */
  entryType: 'ALLOCATION' | 'MANUAL' | 'REVERSAL' | 'LEGACY';
  allocationId: string;
  /** Reversals only: the originally exported allocation and the batch that carried it. */
  reversesAllocationId: string | null;
  reversesBatchId: string | null;
  bankReference: string;
  invoiceNumber: string;
  customerName: string;
  /** Payment reference of the bank transaction (Verwendungszweck). */
  referenceText: string;
  /** Signed: reversals are negative, so the column adds up to the active payments. */
  amount: string;
  currency: string;
  /** Unallocated remainder of the related transfer when the batch was created. */
  transferRemainder: string;
  entryAt: Date;
  /** Booking day, `YYYY-MM-DD`: of the bank transaction, or of the reversal or correction (AUT-4612). */
  bookingDate: string | null;
};

/** German, readable columns first; technical IDs last (needed to link a reversal to its allocation). */
export const BANK_EXPORT_COLUMNS = [
  'Art',
  'Rechnung',
  'Kunde',
  'Betrag',
  'Währung',
  'Verwendungszweck',
  'Bankreferenz',
  'Rest der Überweisung',
  'Zeitpunkt',
  'Buchungsdatum',
  'Batch-ID',
  'Zuordnungs-ID',
  'Storno zu Zuordnungs-ID',
  'Storno zu Batch-ID',
] as const;

const ENTRY_TYPE_LABEL = {
  ALLOCATION: 'Zuordnung',
  MANUAL: 'Manuell',
  REVERSAL: 'Storno',
  LEGACY: 'Altposten Vorsystem',
} as const;

/** `2026-12-14` to `14.12.2026`. */
function formatDay(day: string | null): string {
  if (!day) return '';
  const [year, month, date] = day.split('-');
  return `${date}.${month}.${year}`;
}

/** `14.12.2026 11:50` in Vienna time. */
function formatViennaTime(at: Date): string {
  const time = new Intl.DateTimeFormat('de-AT', {
    timeZone: EXPORT_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at);
  return `${formatDay(calendarDateInTimeZone(at, EXPORT_TIME_ZONE))} ${time}`;
}

/** Decimal comma, no thousands separator. */
function formatAmount(amount: string): string {
  return amount.replace('.', ',');
}

const BOM = String.fromCharCode(0xfeff);
const FORMULA_START = /^[=+\-@\t\r]/;
/** A plain negative amount is a number, not a formula; a leading apostrophe would keep it out of the sum. */
const NEGATIVE_AMOUNT = /^-\d+,\d{2}$/;

function cell(value: string): string {
  // Neutralize spreadsheet formulas, then quote anything that would break the row.
  const safe =
    FORMULA_START.test(value) && !NEGATIVE_AMOUNT.test(value)
      ? `'${value}`
      : value;
  return /[;"\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function buildBankExportCsv(
  batchId: string,
  lines: readonly BankExportLine[],
): string {
  const rows = lines.map((line) =>
    [
      ENTRY_TYPE_LABEL[line.entryType],
      line.invoiceNumber,
      line.customerName,
      formatAmount(line.amount),
      line.currency,
      line.referenceText,
      line.bankReference,
      formatAmount(line.transferRemainder),
      formatViennaTime(line.entryAt),
      formatDay(line.bookingDate),
      batchId,
      line.allocationId,
      line.reversesAllocationId ?? '',
      line.reversesBatchId ?? '',
    ]
      .map(cell)
      .join(';'),
  );
  return `${BOM}${[BANK_EXPORT_COLUMNS.join(';'), ...rows].join('\r\n')}\r\n`;
}

/** A line break inside a quoted cell is not a row boundary, so a new row must start with a known Art. */
const ROW_BOUNDARY = new RegExp(
  `\\r\\n(?=(?:${Object.values(ENTRY_TYPE_LABEL).join('|')});)`,
);

/** True when the stored file carries the payment as a `Manuell` line, i.e. it was exported without a statement line. */
export function exportedAsManual(content: string, paymentId: string): boolean {
  const rows = content.split(ROW_BOUNDARY);
  return rows.some(
    (row) =>
      row.startsWith(`${ENTRY_TYPE_LABEL.MANUAL};`) &&
      row.trimEnd().endsWith(`;${paymentId};;`),
  );
}

/** `Bankabgleich_<Firma>_<JJJJ-MM>_<laufende Nr>.csv`, month in Vienna time (same schema as the accounting export). */
export function bankExportFileName(
  legalEntityName: string,
  createdAt: Date,
  sequence: number,
): string {
  const month = calendarDateInTimeZone(createdAt, EXPORT_TIME_ZONE).slice(0, 7);
  return `Bankabgleich_${sanitizeCompanyForFilename(legalEntityName)}_${month}_${String(sequence).padStart(4, '0')}.csv`;
}
