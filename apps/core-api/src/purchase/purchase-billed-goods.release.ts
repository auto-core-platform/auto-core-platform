import { Prisma } from '@prisma/client';

import {
  BILLED_LINES_SELECT,
  expectedCredit,
  openExpectedCredit,
} from './purchase-billed-goods.helpers.js';
import { lockPurchaseOrderItems } from './purchase-lock.helpers.js';

import Decimal = Prisma.Decimal;

type ReleasableLine = {
  id: string;
  purchase_order_item_id: string | null;
  released_quantity: Decimal;
};

/** Gives complained pieces of a bill line back to its order line (or takes them again when `target` is lower). */
export async function setReleasedQuantity(
  tx: Prisma.TransactionClient,
  tenantId: string,
  line: ReleasableLine,
  target: Decimal,
): Promise<void> {
  const delta = target.minus(line.released_quantity);
  if (delta.isZero()) return;
  await tx.purchaseInvoiceLine.updateMany({
    where: { id: line.id, tenant_id: tenantId },
    data: { released_quantity: target },
  });
  if (!line.purchase_order_item_id) return;
  await tx.purchaseOrderItem.updateMany({
    where: { id: line.purchase_order_item_id, tenant_id: tenantId },
    data: { quantity_invoiced: { decrement: delta } },
  });
}

/**
 * AUT-4594: complained pieces stop counting as billed and missing once the supplier credit covers the bill's
 * expected credit. `reopen` after a cancelled offset: only cancelled goods stay released.
 */
export async function releaseSettledGoods(
  tx: Prisma.TransactionClient,
  tenantId: string,
  billId: string,
  { reopen = false }: { reopen?: boolean } = {},
): Promise<void> {
  const complained = await tx.purchaseInvoiceLine.findMany({
    where: {
      tenant_id: tenantId,
      purchase_invoice_id: billId,
      complaint_quantity: { gt: 0 },
      purchase_invoice: BILLED_LINES_SELECT.where.purchase_invoice,
    },
    select: { purchase_order_item_id: true },
  });
  if (complained.length === 0) return;
  await lockPurchaseOrderItems(
    tx,
    tenantId,
    complained.flatMap((line) => line.purchase_order_item_id ?? []),
  );
  const bill = await tx.purchaseInvoice.findFirstOrThrow({
    where: { id: billId, tenant_id: tenantId },
    select: {
      id: true,
      lines: {
        select: {
          id: true,
          purchase_order_item_id: true,
          complaint_quantity: true,
          cancelled_quantity: true,
          released_quantity: true,
          expected_credit: true,
        },
      },
      vendorCreditNotes: { select: { total_amount: true } },
      payments: {
        select: {
          amount: true,
          cancelled_at: true,
          vendor_credit_note: { select: { purchase_invoice_id: true } },
        },
      },
    },
  });
  const settled =
    expectedCredit(bill).gt(0) && openExpectedCredit(bill).isZero();
  for (const line of bill.lines) {
    if (line.complaint_quantity.isZero()) continue;
    const open = reopen
      ? line.cancelled_quantity
      : Decimal.max(line.cancelled_quantity, line.released_quantity);
    await setReleasedQuantity(
      tx,
      tenantId,
      line,
      settled ? line.complaint_quantity : open,
    );
  }
}
