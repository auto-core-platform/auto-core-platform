import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export const CATALOG_ITEM_UNIT_LOCKED = 'CATALOG_ITEM_UNIT_LOCKED';

type UnitLockClient = Pick<
  Prisma.TransactionClient,
  | 'inventoryStock'
  | 'inventoryTransaction'
  | 'stockTransferLine'
  | 'purchaseOrderItem'
  | 'workshopTaskLineItem'
>;

/** True once the item has stock, reservations, open transfer/order lines or any ledger entry (AUT-2554). */
export async function hasUnitLockingActivity(
  client: UnitLockClient,
  tenantId: string,
  itemId: string,
): Promise<boolean> {
  const [stock, transaction, transferLine, orderItem, reservation] =
    await Promise.all([
      client.inventoryStock.findFirst({
        where: {
          tenant_id: tenantId,
          catalog_item_id: itemId,
          OR: [
            { quantity_on_hand: { not: 0 } },
            { quantity_reserved: { not: 0 } },
          ],
        },
        select: { id: true },
      }),
      client.inventoryTransaction.findFirst({
        where: { tenant_id: tenantId, item_id: itemId },
        select: { id: true },
      }),
      client.stockTransferLine.findFirst({
        where: { tenant_id: tenantId, catalog_item_id: itemId },
        select: { id: true },
      }),
      client.purchaseOrderItem.findFirst({
        where: { tenant_id: tenantId, catalog_item_id: itemId },
        select: { id: true },
      }),
      client.workshopTaskLineItem.findFirst({
        where: {
          catalog_item_id: itemId,
          parts_reservations: { some: { tenant_id: tenantId } },
        },
        select: { id: true },
      }),
    ]);
  return Boolean(
    stock ?? transaction ?? transferLine ?? orderItem ?? reservation,
  );
}

/** Throws 409 CATALOG_ITEM_UNIT_LOCKED when the unit changes after the first booking. */
export async function assertUnitChangeAllowed(
  client: UnitLockClient,
  tenantId: string,
  itemId: string,
  currentUnit: string,
  nextUnit: string | undefined,
): Promise<void> {
  if (nextUnit === undefined || nextUnit === currentUnit) return;
  if (await hasUnitLockingActivity(client, tenantId, itemId)) {
    throw new ConflictException({
      code: CATALOG_ITEM_UNIT_LOCKED,
      message:
        'The unit cannot be changed once stock, reservations, open orders or movements exist.',
    });
  }
}
