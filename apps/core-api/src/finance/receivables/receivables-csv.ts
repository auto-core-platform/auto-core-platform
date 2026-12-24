import { RECEIVABLE_BUCKET_LABELS_DE } from './receivables-bucket.js';
import type { ReceivableRowDto } from './receivables.dto.js';

const BOM = '﻿';
const SEPARATOR = ';';

export const RECEIVABLES_CSV_HEADER = [
  'Rechnungsnr.',
  'Rechnungsdatum',
  'Fällig am',
  'Kunde',
  'Rechtsträger',
  'Standort',
  'Währung',
  'Brutto',
  'Gutgeschrieben',
  'Bezahlt',
  'Offen',
  'Tage überfällig',
  'Alter',
  'Letzte Zahlung',
  'Zahlung in Prüfung',
  'Überzahlung',
  'Guthaben',
] as const;

/** `2026-12-02` to `02.12.2026` (de-AT). */
export function formatDay(day: string | null): string {
  if (!day) return '';
  const [year, month, date] = day.split('-');
  return `${date}.${month}.${year}`;
}

/** Decimal comma, de-AT (no thousands separator, so spreadsheets parse it as a number). */
export function formatAmount(amount: string): string {
  return amount.replace('.', ',');
}

/** Quote when needed and neutralize spreadsheet formulas. */
export function csvCell(value: string): string {
  const isNumber = /^-?\d+(,\d+)?$/.test(value);
  const safe = !isNumber && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[";\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function csvLine(cells: readonly string[]): string {
  return cells.map(csvCell).join(SEPARATOR);
}

export function receivablesCsv(rows: readonly ReceivableRowDto[]): string {
  const lines = rows.map((row) =>
    csvLine([
      row.invoiceNumber ?? '',
      formatDay(row.invoiceDate),
      formatDay(row.dueDate),
      row.customerName,
      row.legalEntityName ?? '',
      row.siteName ?? '',
      row.currency,
      formatAmount(row.gross),
      formatAmount(row.credited),
      formatAmount(row.paid),
      formatAmount(row.outstanding),
      String(row.daysOverdue),
      RECEIVABLE_BUCKET_LABELS_DE[row.bucket],
      formatDay(row.lastPaymentDate),
      row.paymentUnderReview ? 'ja' : 'nein',
      row.overpayment ? 'ja' : 'nein',
      formatAmount(row.customerCredit),
    ]),
  );
  return `${BOM}${[csvLine(RECEIVABLES_CSV_HEADER), ...lines].join('\r\n')}\r\n`;
}
