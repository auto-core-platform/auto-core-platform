import { Prisma } from '@prisma/client';
import {
  bankAllocationExceedsBalance,
  bankAllocationInvalidAmount,
  bankCollectiveOnePartial,
  bankCollectiveRestReasonRequired,
  bankCollectiveSumMismatch,
} from './bank-matching.errors.js';

type Decimal = Prisma.Decimal;
const ZERO = new Prisma.Decimal(0);
const CENT = new Prisma.Decimal('0.01');

/** Largest rest between the debit and the net of bills and credits that may be written off. */
export const COLLECTIVE_REST_LIMIT = new Prisma.Decimal('0.05');

export type CollectiveBill = {
  invoiceId: string;
  open: Decimal;
  discount: Decimal;
  /** Part of the bill to pay (money or credit); null pays everything that is open less the discount. */
  amount: Decimal | null;
};

export type CollectiveCredit = { creditNoteId: string; amount: Decimal };

export type CollectiveRow = {
  invoiceId: string;
  amount: Decimal;
  discount: Decimal;
  creditNoteId: string | null;
  note: string | null;
};

type Line = CollectiveBill & { pay: Decimal; partial: boolean };

export type CollectivePlan = {
  rows: CollectiveRow[];
  paidInvoiceIds: string[];
  /** Debit less the net of bills and credits, as written off (0 when they are equal). */
  rest: Decimal;
};

const total = (values: readonly Decimal[]) =>
  values.reduce((sum, value) => sum.plus(value), ZERO);

function toLine(bill: CollectiveBill): Line {
  const pay = bill.amount ?? bill.open.minus(bill.discount);
  if (!pay.gt(0) || bill.discount.lt(0)) throw bankAllocationInvalidAmount();
  const settled = pay.plus(bill.discount);
  if (settled.gt(bill.open)) throw bankAllocationExceedsBalance();
  return { ...bill, pay, partial: settled.lt(bill.open) };
}

function checkedRest(
  debit: Decimal,
  net: Decimal,
  reason: string | null,
): Decimal {
  const rest = debit.minus(net);
  if (rest.abs().gt(COLLECTIVE_REST_LIMIT)) {
    throw bankCollectiveSumMismatch(rest.abs().toFixed(2));
  }
  if (!rest.isZero() && !reason) {
    throw bankCollectiveRestReasonRequired(rest.abs().toFixed(2));
  }
  return rest;
}

/** Spreads the credits over the lines, largest first; a line with a discount keeps at least a cent of money. */
function spreadCredits(lines: Line[], credits: readonly CollectiveCredit[]) {
  const money = new Map(lines.map((line) => [line.invoiceId, line.pay]));
  const rows: CollectiveRow[] = [];
  const largestFirst = [...lines].sort(
    (a, b) => b.pay.cmp(a.pay) || a.invoiceId.localeCompare(b.invoiceId),
  );
  for (const credit of credits) {
    let left = credit.amount;
    for (const line of largestFirst) {
      const available = money.get(line.invoiceId)!;
      const keep = line.discount.gt(0) ? CENT : ZERO;
      const part = Prisma.Decimal.min(left, available.minus(keep));
      if (!part.gt(0)) continue;
      money.set(line.invoiceId, available.minus(part));
      left = left.minus(part);
      rows.push({
        invoiceId: line.invoiceId,
        amount: part,
        discount: ZERO,
        creditNoteId: credit.creditNoteId,
        note: null,
      });
    }
    if (left.gt(0)) throw bankCollectiveSumMismatch(left.toFixed(2));
  }
  return { money, rows };
}

/** The line the rest is booked on: a fully paid one with the most money, else whatever carries money. */
function restLine(
  lines: Line[],
  money: Map<string, Decimal>,
  rest: Decimal,
): Line {
  const carriers = lines
    .filter((line) => money.get(line.invoiceId)!.plus(rest).gt(0))
    .sort(
      (a, b) =>
        Number(a.partial) - Number(b.partial) ||
        money.get(b.invoiceId)!.cmp(money.get(a.invoiceId)!) ||
        a.invoiceId.localeCompare(b.invoiceId),
    );
  if (!carriers.length) throw bankAllocationInvalidAmount();
  return carriers[0];
}

/**
 * What one debit books on several bills of a supplier: the money of each bill after the credits, its discount, and a
 * rest of up to 0.05 on one bill (as discount when the debit is short, as money when it is over).
 */
export function planCollective(input: {
  debit: Decimal;
  bills: readonly CollectiveBill[];
  credits: readonly CollectiveCredit[];
  restReason: string | null;
}): CollectivePlan {
  const lines = input.bills.map(toLine);
  if (lines.filter((line) => line.partial).length > 1) {
    throw bankCollectiveOnePartial();
  }
  const net = total(lines.map((line) => line.pay)).minus(
    total(input.credits.map((credit) => credit.amount)),
  );
  const rest = checkedRest(input.debit, net, input.restReason);
  const { money, rows } = spreadCredits(lines, input.credits);
  const carrier = rest.isZero() ? null : restLine(lines, money, rest);

  for (const line of lines) {
    const carries = line === carrier;
    const amount = money.get(line.invoiceId)!.plus(carries ? rest : ZERO);
    const discount = line.discount.plus(carries && rest.lt(0) ? rest.neg() : 0);
    if (!amount.gt(0) && !discount.gt(0)) continue;
    rows.push({
      invoiceId: line.invoiceId,
      amount,
      discount,
      creditNoteId: null,
      // Shown as entered on the bill page; rest and reason are in the audit entry too.
      note: carries ? input.restReason : null,
    });
  }

  return {
    rows,
    paidInvoiceIds: lines
      .filter((line) => !line.partial)
      .map((line) => line.invoiceId),
    rest,
  };
}
