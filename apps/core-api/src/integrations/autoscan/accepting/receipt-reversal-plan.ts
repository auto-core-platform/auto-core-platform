import { Prisma } from '@prisma/client';

import Decimal = Prisma.Decimal;

/** A scanner receipt with the quantity not yet taken back. */
export type OpenReceipt = {
  id: string;
  locationId: string;
  unitCost: Decimal | null;
  ledgerTransactionId: string;
  open: Decimal;
  /** Booked to free stock, not to the job: the tote does not limit it (AUT-3293). */
  free?: boolean;
};

export type ReversalPart = { receipt: OpenReceipt; quantity: Decimal };

const ZERO = new Decimal(0);

const nonNegative = (value: Decimal): Decimal => (value.lt(0) ? ZERO : value);

/**
 * Receipts newest first, each limited by what its bin still has free. Bins shared by several receipts are
 * spent once, so the same free stock is never counted twice.
 */
export function allocateReversal(
  receipts: readonly OpenReceipt[],
  freeByBin: ReadonlyMap<string, Decimal>,
  wanted: Decimal,
): ReversalPart[] {
  const left = new Map(freeByBin);
  const parts: ReversalPart[] = [];
  let remaining = wanted;
  for (const receipt of receipts) {
    if (remaining.lte(0)) {
      break;
    }
    const free = nonNegative(left.get(receipt.locationId) ?? ZERO);
    const take = Decimal.min(receipt.open, free, remaining);
    if (take.lte(0)) {
      continue;
    }
    left.set(receipt.locationId, free.sub(take));
    remaining = remaining.sub(take);
    parts.push({ receipt, quantity: take });
  }
  return parts;
}

/** Takes no more from the job's receipts, newest first, than its tote still holds. */
export function limitToStaged(
  receipts: readonly OpenReceipt[],
  staged: Decimal | null,
): OpenReceipt[] {
  let left = staged && nonNegative(staged);
  return receipts.map((receipt) => {
    if (!left || receipt.free) return receipt;
    const open = Decimal.min(receipt.open, left);
    left = left.sub(open);
    return { ...receipt, open };
  });
}

/**
 * The most a scanner may take back from one line: the least of what its scanner receipts still hold in free bin
 * stock, what is received but not yet invoiced, what is still staged in the job tote (reserved line) and what is
 * not yet put away from the receiving bin (line with put-away).
 */
export function reversalCap(input: {
  receipts: readonly OpenReceipt[];
  freeByBin: ReadonlyMap<string, Decimal>;
  notInvoiced: Decimal;
  staged: Decimal | null;
  notStored?: Decimal | null;
}): Decimal {
  const receipts = limitToStaged(input.receipts, input.staged);
  const everything = receipts.reduce(
    (sum, receipt) => sum.add(receipt.open),
    ZERO,
  );
  const fromBins = allocateReversal(
    receipts,
    input.freeByBin,
    everything,
  ).reduce((sum, part) => sum.add(part.quantity), ZERO);
  const limits = [fromBins, nonNegative(input.notInvoiced)];
  if (input.notStored) {
    limits.push(nonNegative(input.notStored));
  }
  return Decimal.min(...limits);
}
