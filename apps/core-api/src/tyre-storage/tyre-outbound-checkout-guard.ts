import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/**
 * AUT-4162: a check-out for an order whose assigned set is still stored, but names another set, needs an explicit
 * confirmation. A confirmed one releases the assignment, so it does not stay open next to the set that went out.
 */
export async function settleOtherSetAssignment(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    siteId: string;
    workshopOrderId: string;
    tyreSetId: string;
    confirmed: boolean;
    userId: string | null;
    now: Date;
  },
): Promise<void> {
  const other = await tx.tyreSetOutboundAssignment.findFirst({
    where: {
      tenant_id: input.tenantId,
      site_id: input.siteId,
      workshop_order_id: input.workshopOrderId,
      released_at: null,
      tyre_set_id: { not: input.tyreSetId },
      tyre_set: { status: 'IN_STORAGE' },
    },
    select: { id: true },
  });
  if (!other) return;
  if (!input.confirmed) {
    throw new ConflictException({ code: 'TYRE_OUTBOUND_OTHER_SET_ASSIGNED' });
  }
  await tx.tyreSetOutboundAssignment.updateMany({
    where: { id: other.id, tenant_id: input.tenantId, released_at: null },
    data: { released_at: input.now, released_by_user_id: input.userId },
  });
}
