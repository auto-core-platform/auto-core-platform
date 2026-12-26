import { ConflictException } from '@nestjs/common';
import { Prisma, PurchaseShortageChoice } from '@prisma/client';

import {
  BILLED_GOODS_ERROR_CODES,
  BILLED_LINES_SELECT,
  BILLED_STATUSES,
  billedNotReceived,
} from './purchase-billed-goods.helpers.js';

import Decimal = Prisma.Decimal;

export type CancelledGoods = {
  itemId: string;
  /** Quantity still expected from the supplier after the change; 0 when the line is cancelled. */
  stillExpected: Prisma.Decimal.Value;
};

async function loadWaitingLines(
  tx: Prisma.TransactionClient,
  tenantId: string,
  itemIds: string[],
) {
  return tx.purchaseInvoiceLine.findMany({
    where: {
      tenant_id: tenantId,
      purchase_order_item_id: { in: itemIds },
      shortage_choice: PurchaseShortageChoice.GOODS_FOLLOW,
      purchase_invoice: {
        status: { in: BILLED_STATUSES },
        reversals: { none: {} },
      },
    },
    include: {
      purchase_order_item: {
        include: { purchase_invoice_lines: BILLED_LINES_SELECT },
      },
    },
    orderBy: { createdAt: 'desc' },
  });
}

type WaitingLine = Awaited<ReturnType<typeof loadWaitingLines>>[number];

/** How much of each waiting line's goods will never come, newest bill first. */
function cancelledPerLine(
  lines: WaitingLine[],
  changes: readonly CancelledGoods[],
): Array<{ line: WaitingLine; quantity: Decimal }> {
  const gone = new Map<string, Decimal>();
  for (const line of lines) {
    const item = line.purchase_order_item;
    if (!item) continue;
    const change = changes.find((c) => c.itemId === item.id);
    gone.set(
      item.id,
      Decimal.max(
        billedNotReceived(item).minus(change?.stillExpected ?? 0),
        0,
      ),
    );
  }
  return lines.flatMap((line) => {
    const itemId = line.purchase_order_item_id ?? '';
    const open = gone.get(itemId) ?? new Decimal(0);
    const quantity = Decimal.min(open, line.shortage_quantity);
    if (quantity.lte(0)) return [];
    gone.set(itemId, open.minus(quantity));
    return [{ line, quantity }];
  });
}

async function openComplaint(
  tx: Prisma.TransactionClient,
  tenantId: string,
  { line, quantity }: { line: WaitingLine; quantity: Decimal },
): Promise<void> {
  const net = quantity.times(line.unit_price).toDecimalPlaces(2);
  const tax = net.times(line.tax_rate).div(100).toDecimalPlaces(2);
  await tx.purchaseInvoiceLine.updateMany({
    where: { id: line.id, tenant_id: tenantId },
    data: {
      shortage_choice: PurchaseShortageChoice.COMPLAINT,
      expected_credit: { increment: net.plus(tax) },
    },
  });
}

/**
 * AUT-4594: goods a posted bill waits for are cancelled on the order. The user must choose the complaint, which
 * opens the expected credit over the goods that will not come.
 */
export async function complainAboutCancelledGoods(
  tx: Prisma.TransactionClient,
  tenantId: string,
  changes: readonly CancelledGoods[],
  complaintChosen: boolean,
): Promise<void> {
  if (changes.length === 0) return;
  const lines = await loadWaitingLines(
    tx,
    tenantId,
    changes.map((change) => change.itemId),
  );
  const cancelled = cancelledPerLine(lines, changes);
  if (cancelled.length === 0) return;
  if (!complaintChosen) {
    const quantity = cancelled.reduce(
      (sum, entry) => sum.plus(entry.quantity),
      new Decimal(0),
    );
    throw new ConflictException({
      code: BILLED_GOODS_ERROR_CODES.ORDER_BILLED_NOT_RECEIVED,
      message: `${quantity.toString()} pcs are billed but not delivered. Open a complaint to cancel them.`,
      quantity: quantity.toString(),
    });
  }
  for (const entry of cancelled) {
    await openComplaint(tx, tenantId, entry);
  }
}
