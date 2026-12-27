import type { PaymentMethod, PayoutWay } from '@prisma/client';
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

const PAYOUT_WAY_DE: Record<PayoutWay, string> = {
  CASH: 'Kasse bar',
  CARD: 'Kasse Karte',
  BANK_TRANSFER: 'Überweisung',
};

/** AUT-4490: a payout also says how it was paid. */
function methodLabel(row: PaymentJournalRowDto): string {
  if (row.method !== 'CREDIT_REFUND') return METHOD_LABELS_DE[row.method];
  const way = row.payoutWay ? PAYOUT_WAY_DE[row.payoutWay] : 'nicht erfasst';
  return `${METHOD_LABELS_DE[row.method]} (${way})`;
}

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
      methodLabel(row),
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
