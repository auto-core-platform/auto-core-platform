import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export const CUSTOMER_PRICE_GROUP_NOT_FOUND_CODE =
  'CUSTOMER_PRICE_GROUP_NOT_FOUND';
export const CUSTOMER_PRICE_GROUP_INACTIVE_CODE =
  'CUSTOMER_PRICE_GROUP_INACTIVE';

type PriceGroupReader = Pick<Prisma.TransactionClient, 'laborPriceGroup'>;

/**
 * A customer's labor price group must exist in the tenant and be active when it is newly assigned.
 * Keeping an already assigned group that was deactivated later is allowed (unchanged value, null or undefined skip).
 */
export async function assertCustomerPriceGroupWrite(
  db: PriceGroupReader,
  tenantId: string,
  nextGroupId: string | null | undefined,
  currentGroupId?: string | null,
): Promise<void> {
  if (!nextGroupId || nextGroupId === currentGroupId) {
    return;
  }
  const group = await db.laborPriceGroup.findFirst({
    where: { id: nextGroupId, tenant_id: tenantId },
    select: { is_active: true },
  });
  if (!group) {
    throw new BadRequestException({
      code: CUSTOMER_PRICE_GROUP_NOT_FOUND_CODE,
      message: 'Labor price group not found.',
    });
  }
  if (!group.is_active) {
    throw new BadRequestException({
      code: CUSTOMER_PRICE_GROUP_INACTIVE_CODE,
      message: 'Labor price group is inactive.',
    });
  }
}
