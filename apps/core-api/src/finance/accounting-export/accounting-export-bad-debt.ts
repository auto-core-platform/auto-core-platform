import type { InvoiceWriteOffReason } from '@prisma/client';
import type { BadDebtTaxAccountKey } from '../accounting-profile/accounting-profile.serializer-params.js';
import { BAD_DEBT_LEDGER_REASONS } from '../receivables/invoice-balance.js';
import type { WriteOffTaxLine } from '../write-off/write-off-tax.js';
import type {
  AccountingExportAllocationRules,
  AccountingExportRuleIssue,
} from './accounting-export-allocation-rules.js';
import { withSupplyPeriod } from './accounting-export-supply-period.js';
import { REVERSAL_SUFFIX } from './accounting-export-write-off-ids.js';
import type { WriteOffExportEntry } from './accounting-export-write-offs.js';
import type { AccountingExportBookingRow } from './accounting-export.types.js';

/** AUT-4237: a write-off of an uncollectable receivable, or money received on it later. */
export const isBadDebtReason = (reason: InvoiceWriteOffReason): boolean =>
  BAD_DEBT_LEDGER_REASONS.includes(reason);

const isZero = (amount: string) => Number(amount) === 0;

/** The VAT correction account of a line: one per rate, one for the VAT of a margin. */
const taxAccount = (
  line: WriteOffTaxLine,
  rules: AccountingExportAllocationRules,
) =>
  rules.badDebtTaxAccounts?.[
    (line.margin ? 'margin' : `vat${Number(line.rate)}`) as BadDebtTaxAccountKey
  ];

const vatLabel = (line: WriteOffTaxLine) =>
  line.margin ? 'margin VAT' : `${Number(line.rate)}% VAT`;

/** The loss and each corrected VAT rate need an account; a 0 % line has no VAT to correct. */
export function badDebtAccountIssues(
  entry: Pick<WriteOffExportEntry, 'reason' | 'lines'>,
  rules: AccountingExportAllocationRules,
): AccountingExportRuleIssue[] {
  if (!isBadDebtReason(entry.reason)) return [];
  const missing = [
    !rules.badDebtLossAccount && 'bad debt loss account',
    ...entry.lines
      .filter((line) => !isZero(line.tax) && !taxAccount(line, rules))
      .map((line) => `bad debt VAT correction account for ${vatLabel(line)}`),
  ].filter(Boolean);
  return missing.length === 0
    ? []
    : [
        {
          code: 'ACCOUNTING_MAPPING_INCOMPLETE',
          message: `The export profile is missing the ${missing.join(' and the ')}.`,
        },
      ];
}

/** Rate and tax month stay in the text even when a long invoice number or "Storno " takes the room. */
function badDebtText(
  entry: WriteOffExportEntry,
  label: string,
  line: WriteOffTaxLine,
): string {
  const [year, month] = entry.uncollectibleOn?.split('-') ?? [];
  const rate = line.margin ? ' Marge' : ` ${Number(line.rate)}%`;
  const suffix = `${rate}${month ? ` USt ${month}/${year}` : ''}`;
  const room = 60 - 'Storno '.length - suffix.length;
  return `${`${label} ${entry.invoiceNumber}`.slice(0, room)}${suffix}`;
}

/** The loss (net) and the VAT correction of one rate, as two postings without a tax code. */
function lineRows(
  line: WriteOffTaxLine,
  base: Omit<
    AccountingExportBookingRow,
    | 'lineId'
    | 'net'
    | 'gross'
    | 'debtorAccount'
    | 'revenueAccount'
    | 'bookingText'
  >,
  bookingText: string,
  rules: AccountingExportAllocationRules,
): AccountingExportBookingRow[] {
  const parts = [
    ['loss', line.net, rules.badDebtLossAccount],
    ['tax', line.tax, taxAccount(line, rules)],
  ] as const;
  return parts.flatMap(([part, amount, account]) =>
    isZero(amount)
      ? []
      : [
          {
            ...base,
            bookingText,
            lineId: `${base.documentId}:${line.rate}:${part}`,
            net: amount,
            gross: amount,
            debtorAccount: line.allocation?.debtorAccount ?? '',
            revenueAccount: account ?? '',
          },
        ],
  );
}

/** The entry as first booked: a write-off credits the customer, money received on it debits them again. */
function bookedRows(
  entry: WriteOffExportEntry,
  label: string,
  rules: AccountingExportAllocationRules,
): AccountingExportBookingRow[] {
  const recovery = entry.reason === 'RECOVERY';
  const base = {
    documentId: entry.id.replace(REVERSAL_SUFFIX, ''),
    documentKind: recovery ? ('INVOICE' as const) : ('CREDIT_NOTE' as const),
    documentNumber: entry.invoiceNumber,
    documentDate: entry.bookedOn,
    originalInvoiceNumber: entry.invoiceNumber,
    polarity: recovery ? ('S' as const) : ('H' as const),
    tax: '0.00',
    taxRate: '0.00',
    buKey: null,
    roundingSteuercode: '',
  };
  return withSupplyPeriod(
    entry.lines.flatMap((line) =>
      lineRows(line, base, badDebtText(entry, label, line), rules),
    ),
    entry.invoiceSnapshot,
    entry.uncollectibleOn ?? entry.bookedOn,
  );
}

/** The counter booking of the given rows: same accounts and amounts on the opposite side, dated with the undo. */
export function mirrorBadDebtRows(
  rows: readonly AccountingExportBookingRow[],
  reversal: Pick<WriteOffExportEntry, 'id' | 'date' | 'reason'>,
): AccountingExportBookingRow[] {
  return rows.map((row) => ({
    ...row,
    documentId: reversal.id,
    documentDate: reversal.date,
    // VAT of money received and taken back again belongs to the month of the undo.
    ...(reversal.reason === 'RECOVERY' && row.taxPeriodDate
      ? { taxPeriodDate: reversal.date }
      : {}),
    ...(row.documentKind === 'INVOICE'
      ? { documentKind: 'CREDIT_NOTE' as const, polarity: 'H' as const }
      : { documentKind: 'INVOICE' as const, polarity: 'S' as const }),
    bookingText: `Storno ${row.bookingText}`.slice(0, 60),
  }));
}

export function buildBadDebtRows(
  entry: WriteOffExportEntry,
  label: string,
  rules: AccountingExportAllocationRules,
): AccountingExportBookingRow[] {
  const rows = bookedRows(entry, label, rules);
  return entry.isReversal ? mirrorBadDebtRows(rows, entry) : rows;
}

/** The entry a counter booking takes back. */
export function takenBackEntry(
  reversal: WriteOffExportEntry,
): WriteOffExportEntry {
  return {
    ...reversal,
    id: reversal.id.replace(REVERSAL_SUFFIX, ''),
    date: reversal.bookedOn,
    isReversal: false,
  };
}
