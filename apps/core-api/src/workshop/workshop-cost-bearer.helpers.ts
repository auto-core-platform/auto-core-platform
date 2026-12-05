import { ConflictException, NotFoundException } from '@nestjs/common';
import { CostBearer, Prisma } from '@prisma/client';

export const SPLIT_INVOICING_DISABLED_CODE = 'SPLIT_INVOICING_DISABLED';

/** AUT-640: a cost bearer other than CUSTOMER needs the tenant flag; flag OFF = today's behaviour. */
export async function assertSplitInvoicingAllowedFor(
  tx: Prisma.TransactionClient,
  tenantId: string,
  bearers: Array<CostBearer | null | undefined>,
): Promise<void> {
  if (!bearers.some((bearer) => bearer && bearer !== CostBearer.CUSTOMER)) {
    return;
  }
  const settings = await tx.financeSettings.findFirst({
    where: { tenant_id: tenantId },
    select: { split_invoicing_enabled: true },
  });
  if (settings?.split_invoicing_enabled !== true) {
    throw new ConflictException({
      code: SPLIT_INVOICING_DISABLED_CODE,
      message:
        'Split invoicing is not enabled: only the cost bearer CUSTOMER can be used.',
    });
  }
}

/** The warranty claim linked to a task must belong to the same workshop order. */
export async function assertWarrantyClaimBelongsToOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
  warrantyClaimId: string | null | undefined,
): Promise<void> {
  if (!warrantyClaimId) {
    return;
  }
  const claim = await tx.warrantyClaim.findFirst({
    where: {
      id: warrantyClaimId,
      tenant_id: tenantId,
      workshop_order_id: orderId,
    },
    select: { id: true },
  });
  if (!claim) {
    throw new NotFoundException(
      `Warranty claim ${warrantyClaimId} not found for this order`,
    );
  }
}

/** Only GOODWILL lines carry a customer share. */
export function customerSharePctFor(
  costBearer: CostBearer | null | undefined,
  pct: number | null | undefined,
): Prisma.Decimal | null {
  return costBearer === CostBearer.GOODWILL && pct != null
    ? new Prisma.Decimal(pct)
    : null;
}
