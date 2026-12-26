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

/** AUT-4354: a newly assigned parts price group must exist in the tenant and be active. */
export async function assertPartsPriceGroupWrite(
  db: Pick<Prisma.TransactionClient, 'partsPriceGroup'>,
  tenantId: string,
  nextGroupId: string | null | undefined,
  currentGroupId?: string | null,
): Promise<void> {
  if (!nextGroupId || nextGroupId === currentGroupId) {
    return;
  }
  const group = await db.partsPriceGroup.findFirst({
    where: { id: nextGroupId, tenant_id: tenantId, is_active: true },
    select: { id: true },
  });
  if (!group) {
    throw new BadRequestException({
      code: 'PARTS_PRICING_REFERENCE_UNKNOWN',
      message: 'Parts price group not found.',
    });
  }
}

/** The group a new customer starts with: the given one, else the tenant's default group. */
export async function newCustomerPartsPriceGroup(
  db: Pick<Prisma.TransactionClient, 'partsPriceGroup'>,
  tenantId: string,
  requested: string | null | undefined,
): Promise<string | null> {
  if (requested !== undefined) {
    await assertPartsPriceGroupWrite(db, tenantId, requested);
    return requested;
  }
  const fallback = await db.partsPriceGroup.findFirst({
    where: { tenant_id: tenantId, is_default: true, is_active: true },
    select: { id: true },
  });
  return fallback?.id ?? null;
}
