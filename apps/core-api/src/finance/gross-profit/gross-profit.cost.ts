import { Prisma } from '@prisma/client';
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
  /** Items sharing this key bill the same work once (e.g. a goodwill split). */
  group: string;
  net: Prisma.Decimal;
};

/**
 * The cost of an order line, shared over the invoice items that bill it, by net amount
 * (evenly when all are zero).
 */
export function shareLineCost(
  siblings: readonly LineSibling[],
  issues: readonly StockIssue[],
  lineQuantity: Prisma.Decimal,
): Map<string, ItemCost> {
  const { quantity, cost } = sumIssues(issues);
  const coverage = coverageOf(quantity, lineQuantity);
  const result = new Map<string, ItemCost>();
  for (const sibling of siblings) {
    const peers = siblings.filter((other) => other.group === sibling.group);
    const total = peers.reduce((sum, peer) => sum.add(peer.net.abs()), ZERO);
    const share = total.isZero()
      ? ONE.dividedBy(peers.length)
      : sibling.net.abs().dividedBy(total);
    result.set(sibling.id, { cost: cost.mul(share), coverage });
  }
  return result;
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
