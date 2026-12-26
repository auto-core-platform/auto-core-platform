import { PaymentMethod, PaymentStatus, Prisma } from '@prisma/client';
import {
  paymentDayOf,
  type PaymentDaySource,
} from '../receivables/receivables-items.js';
import { viennaToday } from '../receivables/receivables-bucket.js';

export const JOURNAL_DATE_BASES = ['recorded', 'value'] as const;
export type JournalDateBasis = (typeof JOURNAL_DATE_BASES)[number];

/** Money that was actually taken (or given back). A reversed row was taken first and then given back. */
export const JOURNAL_STATUSES: readonly PaymentStatus[] = [
  PaymentStatus.SETTLED,
  PaymentStatus.SETTLED_EXTERNAL,
  PaymentStatus.REVERSED,
];

export type JournalEntryKind = 'PAYMENT' | 'REVERSAL';

export type JournalSource = PaymentDaySource & {
  id: string;
  status: PaymentStatus;
  method: PaymentMethod;
  amount: Prisma.Decimal;
  currency: string;
  updatedAt: Date;
  reversed_at: Date | null;
  bank_reversed_at: Date | null;
  /** AUT-4612: booking day of the reversal; null for older reversals. */
  reversed_on: Date | null;
  /** Signed RKSV Storno receipts; the only trace of when such a payment was cancelled. */
  fiscal_receipts: { createdAt: Date }[];
};

export type JournalEntry = {
  paymentId: string;
  kind: JournalEntryKind;
  method: PaymentMethod;
  /** Negative for payouts, the source side of an offset and reversals. */
  amount: Prisma.Decimal;
  currency: string;
  /** The day of the chosen date basis. */
  date: string;
  recordedAt: Date;
  recordedDate: string;
  valueDate: string;
  /** The incoming side of an offset (or its reversal): counted once for the offset total. */
  offsetIncoming: boolean;
};

export type JournalPeriod = {
  from: string;
  to: string;
  dateBasis: JournalDateBasis;
};

function reversalInstant(payment: JournalSource): Date {
  return (
    payment.bank_reversed_at ??
    payment.reversed_at ??
    payment.fiscal_receipts[0]?.createdAt ??
    payment.updatedAt
  );
}

/**
 * One row per booking; a reversed payment keeps its booking and gets a second, negative one. Its value day is the
 * booking day of the reversal (AUT-4612), for older rows the day it was reversed.
 */
function entriesOf(
  payment: JournalSource,
  dateBasis: JournalDateBasis,
): JournalEntry[] {
  const offsetIncoming = isNonMoney(payment.method) && payment.amount.gt(0);
  const entry = (
    kind: JournalEntryKind,
    recordedAt: Date,
    valueDate: string,
    amount: Prisma.Decimal,
  ): JournalEntry => {
    const recordedDate = viennaToday(recordedAt);
    return {
      paymentId: payment.id,
      kind,
      method: payment.method,
      amount,
      currency: payment.currency,
      date: dateBasis === 'value' ? valueDate : recordedDate,
      recordedAt,
      recordedDate,
      valueDate,
      offsetIncoming,
    };
  };
  const booking = entry(
    'PAYMENT',
    payment.createdAt,
    paymentDayOf(payment),
    payment.amount,
  );
  if (payment.status !== PaymentStatus.REVERSED) return [booking];
  const reversedAt = reversalInstant(payment);
  return [
    booking,
    entry(
      'REVERSAL',
      reversedAt,
      payment.reversed_on?.toISOString().slice(0, 10) ??
        viennaToday(reversedAt),
      payment.amount.negated(),
    ),
  ];
}

/** Sort key, unique per entry: day, then recording instant, then payment (a reversal is later than its booking). */
export function journalSortKey(entry: JournalEntry): string {
  return `${entry.date}|${entry.recordedAt.toISOString()}|${entry.paymentId}|${entry.kind}`;
}

/** The entries of the period, newest first. */
export function journalEntries(
  payments: readonly JournalSource[],
  period: JournalPeriod,
): JournalEntry[] {
  return payments
    .flatMap((payment) => entriesOf(payment, period.dateBasis))
    .filter((entry) => entry.date >= period.from && entry.date <= period.to)
    .map((entry) => ({ entry, key: journalSortKey(entry) }))
    .sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0))
    .map(({ entry }) => entry);
}

export type JournalTotals = {
  currency: string;
  cash: Prisma.Decimal;
  card: Prisma.Decimal;
  bankTransfer: Prisma.Decimal;
  /** Payouts of customer credit, negative. */
  payout: Prisma.Decimal;
  /** Money received less payouts and reversals. Offsets and trade-ins are not money. */
  total: Prisma.Decimal;
  /** Offsets and trade-ins against invoices (net of reversals); not part of `total`. */
  offset: Prisma.Decimal;
};

/** Credit offsets, trade-ins and vehicle purchase offsets settle an invoice without any money moving. */
export function isNonMoney(
  method: PaymentMethod,
): method is 'CREDIT_OFFSET' | 'TRADE_IN_OFFSET' | 'PURCHASE_OFFSET' {
  return (
    method === PaymentMethod.CREDIT_OFFSET ||
    method === PaymentMethod.TRADE_IN_OFFSET ||
    method === PaymentMethod.PURCHASE_OFFSET
  );
}

const TOTAL_FIELD = {
  [PaymentMethod.CASH]: 'cash',
  [PaymentMethod.CARD]: 'card',
  [PaymentMethod.BANK_TRANSFER]: 'bankTransfer',
  [PaymentMethod.CREDIT_REFUND]: 'payout',
} as const;

function emptyTotals(currency: string): JournalTotals {
  const zero = new Prisma.Decimal(0);
  return {
    currency,
    cash: zero,
    card: zero,
    bankTransfer: zero,
    payout: zero,
    total: zero,
    offset: zero,
  };
}

function addEntry(totals: JournalTotals, entry: JournalEntry): void {
  if (isNonMoney(entry.method)) {
    if (entry.offsetIncoming) totals.offset = totals.offset.plus(entry.amount);
    return;
  }
  const field = TOTAL_FIELD[entry.method];
  totals[field] = totals[field].plus(entry.amount);
  totals.total = totals.total.plus(entry.amount);
}

/** One row per currency (EUR first); without entries a single EUR row of zeros. */
export function journalTotals(
  entries: readonly JournalEntry[],
): JournalTotals[] {
  const byCurrency = new Map<string, JournalTotals>();
  for (const entry of entries) {
    const totals =
      byCurrency.get(entry.currency) ?? emptyTotals(entry.currency);
    byCurrency.set(entry.currency, totals);
    addEntry(totals, entry);
  }
  if (byCurrency.size === 0) return [emptyTotals('EUR')];
  return [...byCurrency.values()].sort((a, b) =>
    a.currency === 'EUR'
      ? -1
      : b.currency === 'EUR'
        ? 1
        : a.currency.localeCompare(b.currency),
  );
}
