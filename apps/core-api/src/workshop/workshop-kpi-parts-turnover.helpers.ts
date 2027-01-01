import { Prisma, TransactionType } from '@prisma/client';

export type IssueTransaction = {
  quantity: Prisma.Decimal;
  type: TransactionType;
  cost_basis: Prisma.Decimal | null;
  createdAt: Date;
};

/**
 * Workshop issues and counter sales, with their sign: the undo of an issue (AUT-4681) and a return
 * before billing (AUT-4534) are positive and take their cost back out.
 */
function countsTowardsIssuedCost(transaction: IssueTransaction): boolean {
  return (
    transaction.type === TransactionType.WORKSHOP_CONSUMPTION ||
    transaction.type === TransactionType.SALE_ISSUE
  );
}

/**
 * Cost of workshop consumption and counter sales in the range; transfers and
 * adjustments are no issue. The last issue of a part: `summarizePartMovements`.
 */
export function summarizeIssues(
  transactions: IssueTransaction[],
  rangeStart: Date,
  rangeEnd: Date,
) {
  let workshopIssuedCost = new Prisma.Decimal(0);
  let counterIssuedCost = new Prisma.Decimal(0);
  for (const transaction of transactions) {
    if (!countsTowardsIssuedCost(transaction)) continue;
    const inRange =
      transaction.createdAt >= rangeStart && transaction.createdAt < rangeEnd;
    if (inRange && transaction.cost_basis) {
      const cost = transaction.quantity.negated().mul(transaction.cost_basis);
      if (transaction.type === TransactionType.WORKSHOP_CONSUMPTION) {
        workshopIssuedCost = workshopIssuedCost.plus(cost);
      } else counterIssuedCost = counterIssuedCost.plus(cost);
    }
  }
  return { workshopIssuedCost, counterIssuedCost };
}
