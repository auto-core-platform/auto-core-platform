import { CostBearer, Prisma } from '@prisma/client';
import type { ItemCost } from './gross-profit.types.js';

const ZERO = new Prisma.Decimal(0);
const ONE = new Prisma.Decimal(1);

export type StockIssue = {
  quantity: Prisma.Decimal;
  cost_basis: Prisma.Decimal | null;
};

/** A stock booking of an order line, with the time it was made. */
export type LineIssue = StockIssue & { createdAt: Date };

/** Quantity and value of issues that have a cost; returns (positive quantities) take both back. */
export function sumIssues(issues: readonly StockIssue[]) {
  return issues.reduce(
    (sum, issue) =>
      issue.cost_basis === null
        ? sum
        : {
            quantity: sum.quantity.sub(issue.quantity),
            cost: sum.cost.sub(issue.quantity.mul(issue.cost_basis)),
          },
    { quantity: ZERO, cost: ZERO },
  );
}

export function coverageOf(
  costed: Prisma.Decimal,
  billed: Prisma.Decimal,
): Prisma.Decimal {
  if (costed.lte(0) || billed.lte(0)) return ZERO;
  return Prisma.Decimal.min(ONE, costed.dividedBy(billed));
}

export type LineSibling = {
  id: string;
  /** Items sharing this key bill the same work once. */
  group: string;
  net: Prisma.Decimal;
  /** Set for a fully credited item: when it was credited, and the quantity it billed. */
  credited?: { at: Date; quantity: Prisma.Decimal };
  /** Set for an item of a line that a goodwill split spreads over two payers. */
  payer?: { bearer: CostBearer; round: number };
};

/**
 * The other payer's item that belongs to this one: the latest of its billing round or an earlier
 * one. None means this item billed the whole line.
 */
function counterpartOf(
  item: LineSibling,
  siblings: readonly LineSibling[],
): LineSibling | undefined {
  const { payer } = item;
  if (!payer) return undefined;
  return siblings
    .filter(
      (other) =>
        other.payer &&
        other.payer.bearer !== payer.bearer &&
        other.payer.round <= payer.round,
    )
    .sort((a, b) => b.payer!.round - a.payer!.round)[0];
}

/** The items that bill the same work as this one, itself included. */
function peersOf(
  item: LineSibling,
  siblings: readonly LineSibling[],
): LineSibling[] {
  if (!item.payer) {
    return siblings.filter((other) => other.group === item.group);
  }
  const counterpart = counterpartOf(item, siblings);
  return counterpart ? [item, counterpart] : [item];
}

function shareOf(
  item: LineSibling,
  peers: readonly LineSibling[],
): Prisma.Decimal {
  const total = peers.reduce((sum, peer) => sum.add(peer.net.abs()), ZERO);
  return total.isZero()
    ? ONE.dividedBy(peers.length)
    : item.net.abs().dividedBy(total);
}

/**
 * The line quantity a credited billing covered. A split part that could not keep it is booked as
 * quantity 1; when no part kept it, it is what the stock had issued by then.
 */
function creditedQuantity(
  peers: readonly LineSibling[],
  issues: readonly LineIssue[],
): Prisma.Decimal {
  const quantities = peers.flatMap((peer) => peer.credited?.quantity ?? []);
  const kept = quantities.find((quantity) => !quantity.eq(ONE));
  if (kept) return kept;
  if (peers.length === 1) return ONE;
  return issues.reduce((sum, issue) => sum.sub(issue.quantity), ZERO);
}

/**
 * The cost of an order line, shared over the invoice items that bill it, by net amount
 * (evenly when all are zero). A goodwill split keeps each payer's share when one invoice is
 * credited and billed again. A fully credited item keeps the cost it had then: parts may be
 * undone or changed only after the credit note.
 */
export function shareLineCost(
  siblings: readonly LineSibling[],
  issues: readonly LineIssue[],
  lineQuantity: Prisma.Decimal,
): Map<string, ItemCost> {
  return new Map(
    siblings.map((sibling) => {
      const peers = peersOf(sibling, siblings);
      const until = sibling.credited?.at;
      const booked = until
        ? issues.filter((issue) => issue.createdAt <= until)
        : issues;
      const { quantity, cost } = sumIssues(booked);
      const billed = until ? creditedQuantity(peers, booked) : lineQuantity;
      return [
        sibling.id,
        {
          cost: cost.mul(shareOf(sibling, peers)),
          coverage: coverageOf(quantity, billed),
        },
      ];
    }),
  );
}

/** Counter sale: the issues of one article on one invoice, shared over its lines by quantity. */
export function shareInvoiceCost(
  items: ReadonlyArray<{ id: string; quantity: Prisma.Decimal }>,
  issues: readonly StockIssue[],
): Map<string, ItemCost> {
  const { quantity, cost } = sumIssues(issues);
  const billed = items.reduce((sum, item) => sum.add(item.quantity), ZERO);
  const coverage = coverageOf(quantity, billed);
  return new Map(
    items.map((item) => [
      item.id,
      {
        cost: billed.isZero() ? ZERO : cost.mul(item.quantity).div(billed),
        coverage,
      },
    ]),
  );
}
