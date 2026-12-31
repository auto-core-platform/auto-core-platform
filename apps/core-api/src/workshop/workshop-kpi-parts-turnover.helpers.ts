import { Prisma, TransactionType } from '@prisma/client';

type LedgerTransactionForReceipts = {
  item_id: string;
  quantity: Prisma.Decimal;
  type: TransactionType;
  reference_id: string | null;
  movement_group_id: string | null;
  reversal_of_transaction_id: string | null;
};

function transferKeys(transaction: LedgerTransactionForReceipts): string[] {
  return [transaction.reference_id, transaction.movement_group_id]
    .filter((id): id is string => typeof id === 'string')
    .map((id) => `${transaction.item_id}:${id}`);
}

/** TRANSFER_OUT bookings of this site: their TRANSFER_IN twin is an internal move. */
export function collectInternalTransferKeys(
  transactions: LedgerTransactionForReceipts[],
): Set<string> {
  const keys = new Set<string>();
  for (const transaction of transactions) {
    if (transaction.type === TransactionType.TRANSFER_OUT) {
      for (const key of transferKeys(transaction)) keys.add(key);
    }
  }
  return keys;
}

/**
 * Real stock receipts only: purchase receipts, opening balances and transfers
 * from another site. Bin moves, picks/releases, adjustments and reversals do
 * not make stock "new".
 */
export function isRealReceipt(
  transaction: LedgerTransactionForReceipts,
  internalTransferKeys: Set<string>,
): boolean {
  if (!transaction.quantity.gt(0) || transaction.reversal_of_transaction_id) {
    return false;
  }
  if (
    transaction.type === TransactionType.PURCHASE_RECEIPT ||
    transaction.type === TransactionType.INITIAL_BALANCE
  ) {
    return true;
  }
  return (
    transaction.type === TransactionType.TRANSFER_IN &&
    !transferKeys(transaction).some((key) => internalTransferKeys.has(key))
  );
}

export type IssueTransaction = {
  item_id: string;
  quantity: Prisma.Decimal;
  type: TransactionType;
  cost_basis: Prisma.Decimal | null;
  createdAt: Date;
};

function noteLatestIssue(
  issuesByItem: Map<string, Date>,
  transaction: IssueTransaction,
): void {
  if (!transaction.quantity.lt(0)) return;
  const latestIssue = issuesByItem.get(transaction.item_id);
  if (!latestIssue || transaction.createdAt > latestIssue) {
    issuesByItem.set(transaction.item_id, transaction.createdAt);
  }
}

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
 * Issues are workshop consumption and counter sales; transfers and
 * adjustments are no issue.
 */
export function summarizeIssues(
  transactions: IssueTransaction[],
  rangeStart: Date,
  rangeEnd: Date,
) {
  let workshopIssuedCost = new Prisma.Decimal(0);
  let counterIssuedCost = new Prisma.Decimal(0);
  const issuesByItem = new Map<string, Date>();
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
    noteLatestIssue(issuesByItem, transaction);
  }
  return { workshopIssuedCost, counterIssuedCost, issuesByItem };
}
