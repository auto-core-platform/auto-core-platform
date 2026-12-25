import { CostBearer, Prisma } from '@prisma/client';
import type { ItemCost } from './gross-profit.types.js';

const ZERO = new Prisma.Decimal(0);
const ONE = new Prisma.Decimal(1);

export type StockIssue = {
  quantity: Prisma.Decimal;
  cost_basis: Prisma.Decimal | null;
};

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

function coverageOf(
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

function shareOf(
  item: LineSibling,
  siblings: readonly LineSibling[],
): Prisma.Decimal {
  const counterpart = counterpartOf(item, siblings);
  const peers = item.payer
    ? [item, ...(counterpart ? [counterpart] : [])]
    : siblings.filter((other) => other.group === item.group);
  const total = peers.reduce((sum, peer) => sum.add(peer.net.abs()), ZERO);
  return total.isZero()
    ? ONE.dividedBy(peers.length)
    : item.net.abs().dividedBy(total);
}

/**
 * The cost of an order line, shared over the invoice items that bill it, by net amount
 * (evenly when all are zero). A goodwill split keeps each payer's share when one invoice is
 * credited and billed again.
 */
export function shareLineCost(
  siblings: readonly LineSibling[],
  issues: readonly StockIssue[],
  lineQuantity: Prisma.Decimal,
): Map<string, ItemCost> {
  const { quantity, cost } = sumIssues(issues);
  const coverage = coverageOf(quantity, lineQuantity);
  return new Map(
    siblings.map((sibling) => [
      sibling.id,
      { cost: cost.mul(shareOf(sibling, siblings)), coverage },
    ]),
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
