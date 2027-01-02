import { BadRequestException } from '@nestjs/common';
import {
  Prisma,
  PurchaseInvoiceStatus,
  type PurchaseInvoiceHoldReason,
} from '@prisma/client';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  NOT_REVERSED_WHERE,
  toListRowWithPaymentSummary,
} from './purchase-invoice-payment.helpers.js';

import Decimal = Prisma.Decimal;

export const PURCHASE_HOLD_ERROR_CODES = {
  NOT_HOLDABLE: 'PURCHASE_HOLD_NOT_HOLDABLE',
  AMOUNT_INVALID: 'PURCHASE_HOLD_AMOUNT_INVALID',
  UNTIL_PAST: 'PURCHASE_HOLD_UNTIL_PAST',
  NOTE_REQUIRED: 'PURCHASE_HOLD_NOTE_REQUIRED',
  CHANGE_NOT_ALLOWED: 'PURCHASE_HOLD_CHANGE_NOT_ALLOWED',
  NOT_HELD: 'PURCHASE_HOLD_NOT_HELD',
  PAYMENT_HELD: 'PURCHASE_PAYMENT_BILL_HELD',
} as const;

/** Statuses a "do not pay" mark (AUT-4911) counts in: a paid or reversed bill has nothing left to hold. */
export const HOLDABLE_STATUSES: PurchaseInvoiceStatus[] = [
  PurchaseInvoiceStatus.DRAFT,
  PurchaseInvoiceStatus.POSTED,
];

/** The mark that is not released yet; it may have run past its last day. */
export const UNRELEASED_HOLD = {
  where: { released_at: null },
  select: { reason: true, note: true, amount: true, hold_until: true },
} satisfies Prisma.PurchaseInvoice$holdsArgs;

export type HoldRow = {
  reason: PurchaseInvoiceHoldReason;
  note: string | null;
  amount: Prisma.Decimal.Value | null;
  hold_until: Date | null;
  released_at?: Date | null;
};

/** What a list, the payment dialog and the bank matching show of an active mark. */
export type PurchaseInvoiceHoldView = {
  reason: PurchaseInvoiceHoldReason;
  note: string | null;
  /** Last day the mark holds (YYYY-MM-DD). */
  until: string | null;
  held_amount: string;
  /** Open amount less the held part. */
  payable_amount: string;
};

const startOfToday = (now: Date) =>
  new Date(`${viennaIsoDay(now)}T00:00:00.000Z`);

/** The mark that counts today; one past its last day does not. */
export function activeHold<T extends HoldRow>(
  holds: readonly T[] | undefined,
  now: Date = new Date(),
): T | null {
  const today = startOfToday(now);
  return (
    holds?.find(
      (hold) =>
        !hold.released_at && (!hold.hold_until || hold.hold_until >= today),
    ) ?? null
  );
}

/** Held part of the open amount: never more than what is still open. */
export function heldAmount(hold: HoldRow, open: Decimal): Decimal {
  return hold.amount === null ? open : Decimal.min(hold.amount, open);
}

type HeldBill = { status: string; holds?: readonly HoldRow[] };

/** Whether there is something to hold: a draft, or a posted bill with an open amount. */
const isHoldable = (status: string, open: Decimal) =>
  status === 'DRAFT' || (status === 'POSTED' && open.gt(0));

/** The active mark of a bill, or null. `open` is its open amount (0 for a reversed bill). */
export function toHoldView(
  bill: HeldBill,
  open: Decimal,
  now: Date = new Date(),
): PurchaseInvoiceHoldView | null {
  const hold = activeHold(bill.holds, now);
  if (!hold || !isHoldable(bill.status, open)) return null;
  const held = heldAmount(hold, open);
  return {
    reason: hold.reason,
    note: hold.note,
    until: hold.hold_until?.toISOString().slice(0, 10) ?? null,
    held_amount: held.toFixed(2),
    payable_amount: open.minus(held).toFixed(2),
  };
}

/** List row with its payment summary and its active mark; the mark rows themselves stay out of the response. */
export function toPurchaseInvoiceListRow<
  T extends Parameters<typeof toListRowWithPaymentSummary>[0] & HeldBill,
>(row: T) {
  const { holds, ...rest } = row;
  const view = toListRowWithPaymentSummary(rest as Omit<T, 'holds'> & T);
  return {
    ...view,
    hold: toHoldView(
      { status: row.status, holds },
      new Decimal(view.open_amount),
    ),
  };
}

/** Detail fields: the active mark, whether one ran out, and whether the supplier's credit note has arrived since. */
export function holdDetail(
  bill: {
    status: string;
    holds: readonly (HoldRow & { created_at: Date })[];
    vendorCreditNotes: readonly { createdAt: Date }[];
  },
  open: Decimal,
  now: Date = new Date(),
) {
  const unreleased = bill.holds.find((hold) => !hold.released_at);
  const hold = toHoldView(bill, open, now);
  return {
    hold,
    hold_expired: !hold && !!unreleased && isHoldable(bill.status, open),
    hold_credit_received:
      !!hold &&
      bill.vendorCreditNotes.some(
        (credit) => credit.createdAt > unreleased!.created_at,
      ),
  };
}

const HOLDABLE_WHERE = {
  status: { in: HOLDABLE_STATUSES },
  ...NOT_REVERSED_WHERE,
} satisfies Prisma.PurchaseInvoiceWhereInput;

/** Bills with a mark that counts today. */
export function activeHoldWhere(
  tenantId: string,
  now: Date,
): Prisma.PurchaseInvoiceWhereInput {
  return {
    ...HOLDABLE_WHERE,
    holds: {
      some: {
        tenant_id: tenantId,
        released_at: null,
        OR: [{ hold_until: null }, { hold_until: { gte: startOfToday(now) } }],
      },
    },
  };
}

/** Bills whose mark ran out and that nobody decided on yet. */
export function expiredHoldWhere(
  tenantId: string,
  now: Date,
): Prisma.PurchaseInvoiceWhereInput {
  return {
    ...HOLDABLE_WHERE,
    holds: {
      some: {
        tenant_id: tenantId,
        released_at: null,
        hold_until: { lt: startOfToday(now) },
      },
    },
  };
}

/**
 * True when a payment of `settles` (money plus Skonto) reaches into the held part. Recording it is allowed, because
 * the bank already did it, but it needs a confirmation with a note.
 */
export function paymentTouchesHold(
  holds: readonly HoldRow[] | undefined,
  open: Decimal,
  settles: Decimal,
  now: Date = new Date(),
): boolean {
  const hold = activeHold(holds, now);
  return !!hold && settles.gt(open.minus(heldAmount(hold, open)));
}

/** Refuses a payment on a held bill that was not confirmed with a note. */
export function assertHoldConfirmed(
  confirmed: boolean,
  note: string | null | undefined,
): void {
  if (confirmed && note) return;
  throw new BadRequestException({
    code: PURCHASE_HOLD_ERROR_CODES.PAYMENT_HELD,
    message:
      'The bill is marked "do not pay". Confirm the payment with a note.',
  });
}
