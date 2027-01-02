import { Prisma } from '@prisma/client';
import {
  activeHold,
  paymentTouchesHold,
  type HoldRow,
} from '../purchase/purchase-invoice-hold.js';
import {
  BANK_MATCH_REASON,
  BANK_MATCH_WEIGHTS,
  hasInvoiceReference,
  normalizedName,
  type MatchReason,
} from './bank-match-score.js';

type Decimal = Prisma.Decimal;
const ZERO = new Prisma.Decimal(0);
const CENT = new Prisma.Decimal('0.01');

/** The bank side of a debit (an outgoing transfer). */
export type PayableDebit = {
  amount: Decimal;
  bookingDate: Date;
  referenceText: string | null;
  counterpartyName: string | null;
  ibanFingerprint: string | null;
};

/** An incoming bill as the matcher sees it. `payments` are the active ones (not cancelled). */
export type PayableInvoice = {
  id: string;
  number: string | null;
  vendorInvoiceNumber: string;
  vendorName: string;
  vendorIbanFingerprint: string | null;
  total: Decimal;
  skontoPercent: Decimal | null;
  skontoDeadline: Date | null;
  /** AUT-4911: the unreleased "do not pay" mark, if any. */
  holds?: readonly HoldRow[];
  payments: readonly {
    id: string;
    amount: Decimal;
    discount: Decimal;
    paidAt: Date;
    linkedToBank: boolean;
  }[];
};

/** What confirming does to the bill: book a new payment, or link one that was recorded by hand. */
export type PayablePlan =
  | { kind: 'create'; amount: Decimal; discount: Decimal }
  | { kind: 'link'; paymentId: string; amount: Decimal };

export function payableOpen(invoice: PayableInvoice): Decimal {
  const settled = invoice.payments.reduce(
    (sum, p) => sum.plus(p.amount).plus(p.discount),
    ZERO,
  );
  return Prisma.Decimal.max(invoice.total.minus(settled), ZERO);
}

/** AUT-4911: a held bill is never proposed for a new payment; linking a payment recorded by hand books nothing. */
export function isProposable(
  invoice: PayableInvoice,
  plan: PayablePlan,
): boolean {
  return plan.kind === 'link' || !activeHold(invoice.holds);
}

/** True when booking this plan pays (part of) the held amount and so needs a note. */
export function planTouchesHold(
  invoice: PayableInvoice,
  plan: PayablePlan,
): boolean {
  return (
    plan.kind === 'create' &&
    paymentTouchesHold(
      invoice.holds,
      payableOpen(invoice),
      plan.amount.plus(plan.discount),
    )
  );
}

/** Skonto still available on the booking day: none after a payment, after the deadline or without terms. */
export function availableSkonto(
  invoice: PayableInvoice,
  bookingDate: Date,
): Decimal {
  if (!invoice.skontoPercent || !invoice.skontoDeadline) return ZERO;
  if (invoice.payments.length > 0) return ZERO;
  if (bookingDate.getTime() > invoice.skontoDeadline.getTime()) return ZERO;
  return invoice.total
    .times(invoice.skontoPercent)
    .div(100)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

function isSkontoAmount(
  debit: PayableDebit,
  invoice: PayableInvoice,
  open: Decimal,
): boolean {
  const skonto = availableSkonto(invoice, debit.bookingDate);
  return skonto.gt(0) && debit.amount.minus(open.minus(skonto)).abs().lte(CENT);
}

/** Days a hand-recorded payment may lie from the booking day of the debit to count as the same payment. */
export const LINK_WINDOW_DAYS = 14;
const DAY_MS = 86_400_000;

function daysApart(a: Date, b: Date): number {
  return Math.round(Math.abs(a.getTime() - b.getTime()) / DAY_MS);
}

/**
 * A payment recorded by hand with exactly the debited amount, close to the booking day, that no debit has
 * claimed yet. The nearest one wins, so older same-amount payments of recurring bills are never linked.
 */
function manualPaymentFor(debit: PayableDebit, invoice: PayableInvoice) {
  return invoice.payments
    .filter(
      (p) =>
        !p.linkedToBank &&
        p.amount.equals(debit.amount) &&
        daysApart(p.paidAt, debit.bookingDate) <= LINK_WINDOW_DAYS,
    )
    .sort(
      (a, b) =>
        daysApart(a.paidAt, debit.bookingDate) -
        daysApart(b.paidAt, debit.bookingDate),
    )[0];
}

/** How a debit settles a bill, or null when it cannot (the debit exceeds what is open). */
export function planPayable(
  debit: PayableDebit,
  invoice: PayableInvoice,
): PayablePlan | null {
  const manual = manualPaymentFor(debit, invoice);
  if (manual) {
    return { kind: 'link', paymentId: manual.id, amount: manual.amount };
  }
  const open = payableOpen(invoice);
  if (!debit.amount.gt(0) || !open.gt(0)) return null;
  if (isSkontoAmount(debit, invoice, open)) {
    return {
      kind: 'create',
      amount: debit.amount,
      discount: open.minus(debit.amount),
    };
  }
  return debit.amount.lte(open)
    ? { kind: 'create', amount: debit.amount, discount: ZERO }
    : null;
}

function amountReason(
  debit: PayableDebit,
  invoice: PayableInvoice,
  plan: PayablePlan,
): MatchReason | null {
  if (plan.kind === 'link') {
    return {
      code: BANK_MATCH_REASON.PAYMENT_ALREADY_RECORDED,
      value: plan.amount.toFixed(2),
    };
  }
  if (plan.discount.gt(0)) {
    return {
      code: BANK_MATCH_REASON.SKONTO_AMOUNT,
      value: plan.discount.toFixed(2),
    };
  }
  return plan.amount.equals(payableOpen(invoice)) &&
    debit.amount.equals(plan.amount)
    ? { code: BANK_MATCH_REASON.AMOUNT_EXACT, value: plan.amount.toFixed(2) }
    : null;
}

function referenceReason(
  debit: PayableDebit,
  invoice: PayableInvoice,
): MatchReason | null {
  const text = debit.referenceText ?? '';
  const found = [invoice.number, invoice.vendorInvoiceNumber].find(
    (candidate) => candidate && hasInvoiceReference(text, candidate),
  );
  return found
    ? { code: BANK_MATCH_REASON.INVOICE_NO_IN_REFERENCE, value: found }
    : null;
}

function counterpartyReasons(
  debit: PayableDebit,
  invoice: PayableInvoice,
): MatchReason[] {
  const reasons: MatchReason[] = [];
  if (
    debit.ibanFingerprint &&
    debit.ibanFingerprint === invoice.vendorIbanFingerprint
  ) {
    reasons.push({
      code: BANK_MATCH_REASON.IBAN_MATCHES_VENDOR,
      value: invoice.vendorName,
    });
  }
  if (
    invoice.vendorName &&
    debit.counterpartyName &&
    normalizedName(invoice.vendorName) ===
      normalizedName(debit.counterpartyName)
  ) {
    reasons.push({
      code: BANK_MATCH_REASON.NAME_SIMILAR,
      value: invoice.vendorName,
    });
  }
  return reasons;
}

function linkedPaidAt(invoice: PayableInvoice, paymentId: string): Date {
  return invoice.payments.find((p) => p.id === paymentId)!.paidAt;
}

export type PayableMatch = {
  plan: PayablePlan;
  score: number;
  reasons: MatchReason[];
};

/**
 * Suggestion for one bill. Amount alone is no evidence (fees and rent often equal a bill by chance): the bill needs
 * its number in the reference, the vendor's IBAN, or the vendor's name together with a fitting amount.
 */
export function matchPayable(
  debit: PayableDebit,
  invoice: PayableInvoice,
): PayableMatch | null {
  const plan = planPayable(debit, invoice);
  if (!plan) return null;
  const amount = amountReason(debit, invoice, plan);
  const reference = referenceReason(debit, invoice);
  const counterparty = counterpartyReasons(debit, invoice);
  const hasIban = counterparty.some(
    ({ code }) => code === BANK_MATCH_REASON.IBAN_MATCHES_VENDOR,
  );
  const hasName = counterparty.length > (hasIban ? 1 : 0);
  if (!reference && !hasIban && !(hasName && amount)) return null;
  const reasons = [
    ...(amount ? [amount] : []),
    ...(reference ? [reference] : []),
    ...counterparty,
  ];
  const base = reasons.reduce((sum, r) => sum + BANK_MATCH_WEIGHTS[r.code], 0);
  // Linking ranks below booking an open bill of equal evidence, and nearer payments rank first.
  const linkPenalty =
    plan.kind === 'link'
      ? (1 +
          daysApart(linkedPaidAt(invoice, plan.paymentId), debit.bookingDate)) /
        100
      : 0;
  return { plan, reasons, score: base - linkPenalty };
}
