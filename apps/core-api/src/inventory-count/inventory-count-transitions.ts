import { ConflictException, NotFoundException } from '@nestjs/common';
import { InventoryCountStatus, Prisma } from '@prisma/client';

type Status = InventoryCountStatus;

/** Tenant and active site of the caller; counts of other sites do not exist for them. */
export interface CountAccess {
  tenantId: string;
  siteId: string;
}

/** ADR-0011 guarded transitions: the only legal status moves of a count. */
export const INVENTORY_COUNT_TRANSITIONS: Readonly<
  Record<Status, readonly Status[]>
> = {
  DRAFT: ['OPEN', 'CANCELLED'],
  OPEN: ['COUNTING', 'CANCELLED'],
  COUNTING: ['COMPLETED', 'CANCELLED'],
  COMPLETED: ['POSTED', 'COUNTING', 'CANCELLED'],
  POSTED: [],
  CANCELLED: [],
};

export function invalidCountState(current: Status): ConflictException {
  return new ConflictException({
    code: 'INVENTORY_COUNT_INVALID_STATE',
    message: `The inventory count is ${current} and does not allow this action.`,
    status: current,
  });
}

/**
 * Moves a count to `to` only while it is still in one of the `from` states and
 * legal per the table; the status filter makes concurrent callers lose cleanly.
 */
export async function transitionInventoryCount(
  tx: Prisma.TransactionClient,
  access: CountAccess,
  countId: string,
  from: readonly Status[],
  to: Status,
  data: Prisma.InventoryCountUncheckedUpdateManyInput = {},
): Promise<void> {
  const legal = from.filter((status) =>
    INVENTORY_COUNT_TRANSITIONS[status].includes(to),
  );
  const result = await tx.inventoryCount.updateMany({
    where: {
      id: countId,
      tenant_id: access.tenantId,
      site_id: access.siteId,
      status: { in: legal },
    },
    data: { ...data, status: to, version: { increment: 1 } },
  });
  if (result.count === 1) {
    return;
  }
  const current = await tx.inventoryCount.findFirst({
    where: {
      id: countId,
      tenant_id: access.tenantId,
      site_id: access.siteId,
    },
    select: { status: true },
  });
  if (!current) {
    throw new NotFoundException(`Inventory count ${countId} not found`);
  }
  throw invalidCountState(current.status);
}
