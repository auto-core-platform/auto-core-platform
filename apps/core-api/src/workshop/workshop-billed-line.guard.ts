import { ConflictException } from '@nestjs/common';
import { InvoiceStatus, type Prisma } from '@prisma/client';

export const WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED =
  'WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED';

/**
 * The invoices that bill their lines: issued and not cancelled. One that is credited in full bills nothing
 * any more (AUT-4049); a draft is regenerated or discarded (AUT-2422).
 */
export const BILLING_INVOICE_STATUS = {
  notIn: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED],
};

/**
 * AUT-4393, AUT-4050: a line on an issued invoice stays as billed until that invoice is credited in full,
 * whatever the order status says.
 */
const billedItemsOf = (tenantId: string, lineItemIds: string[]) => ({
  tenant_id: tenantId,
  workshop_task_line_item_id: { in: lineItemIds },
  invoice: { fully_credited_at: null, status: BILLING_INVOICE_STATUS },
});

export async function assertLinesNotBilled(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lineItemIds: string[],
): Promise<void> {
  if (lineItemIds.length === 0) return;
  const billed = await tx.invoiceItem.findFirst({
    where: billedItemsOf(tenantId, lineItemIds),
    select: { id: true },
  });
  if (billed) throw billedLineConflict();
}

/** The ids among `lineItemIds` that are billed. */
export async function findBilledLineIds(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lineItemIds: string[],
): Promise<Set<string>> {
  if (lineItemIds.length === 0) return new Set();
  const items = await tx.invoiceItem.findMany({
    where: billedItemsOf(tenantId, lineItemIds),
    select: { workshop_task_line_item_id: true },
  });
  return new Set(
    items.flatMap((item) => item.workshop_task_line_item_id ?? []),
  );
}

export function billedLineConflict(): ConflictException {
  return new ConflictException({
    code: WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED,
    message: 'This line is on an issued invoice. Create a credit note first.',
  });
}
