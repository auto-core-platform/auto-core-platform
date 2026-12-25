import type { PaymentMethod } from '@prisma/client';
import { viennaToday } from '../receivables/receivables-bucket.js';
import {
  csvCell,
  formatAmount,
  formatDay,
} from '../receivables/receivables-csv.js';
import type { PaymentJournalRowDto } from './payment-journal.dto.js';

export const PAYMENT_JOURNAL_CSV_HEADER = [
  'Datum',
  'Erfasst am',
  'Wertstellung',
  'Rechnungsnr.',
  'Kunde',
  'Standort',
  'Zahlungsart',
  'Buchung',
  'Betrag',
  'Währung',
  'Geldeingang',
  'Referenz',
  'Belegnummer',
  'Benutzer',
] as const;

/** Same wording as `locales/de/finance.json` paymentJournal.methods. */
const METHOD_LABELS_DE: Record<PaymentMethod, string> = {
  CASH: 'Bar',
  CARD: 'Karte',
  BANK_TRANSFER: 'Überweisung',
  CREDIT_REFUND: 'Auszahlung Guthaben',
  CREDIT_OFFSET: 'Verrechnung Guthaben',
  TRADE_IN_OFFSET: 'Anrechnung Inzahlungnahme',
  PURCHASE_OFFSET: 'Verrechnung Fahrzeugankauf',
};

function csvLine(cells: readonly string[]): string {
  return cells.map(csvCell).join(';');
}

export function paymentJournalCsv(
  rows: readonly PaymentJournalRowDto[],
): string {
  const lines = rows.map((row) =>
    csvLine([
      formatDay(row.date),
      formatDay(viennaToday(new Date(row.recordedAt))),
      formatDay(row.valueDate),
      row.invoiceNumber ?? '',
      row.customerName,
      row.siteName ?? '',
      METHOD_LABELS_DE[row.method],
      row.kind === 'REVERSAL' ? 'Storno' : 'Zahlung',
      formatAmount(row.amount),
      row.currency,
      row.countsAsMoney ? 'ja' : 'nein',
      row.reference ?? '',
      row.receiptNumber ?? '',
      row.userName ?? '',
    ]),
  );
  return `\uFEFF${[csvLine(PAYMENT_JOURNAL_CSV_HEADER), ...lines].join('\r\n')}\r\n`;
}
