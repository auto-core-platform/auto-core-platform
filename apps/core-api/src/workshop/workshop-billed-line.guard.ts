import { ConflictException } from '@nestjs/common';
import { InvoiceStatus, type Prisma } from '@prisma/client';

export const WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED =
  'WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED';

/**
 * AUT-4393: a part line on an issued invoice stays as billed until that invoice is credited in full, whatever the
 * order status says. A draft does not count: it is regenerated or discarded (AUT-2422).
 */
export async function assertPartLinesNotBilled(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lineItemIds: string[],
): Promise<void> {
  if (lineItemIds.length === 0) return;
  const billed = await tx.invoiceItem.findFirst({
    where: {
      tenant_id: tenantId,
      workshop_task_line_item_id: { in: lineItemIds },
      invoice: {
        fully_credited_at: null,
        status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED] },
      },
    },
    select: { id: true },
  });
  if (billed) {
    throw new ConflictException({
      code: WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED,
      message: 'This part is on an issued invoice. Create a credit note first.',
    });
  }
}
