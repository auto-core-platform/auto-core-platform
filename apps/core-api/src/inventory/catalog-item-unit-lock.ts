import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { chunkArray } from '../common/utils/promise.util.js';

export const CATALOG_ITEM_UNIT_LOCKED = 'CATALOG_ITEM_UNIT_LOCKED';

type UnitLockClient = Pick<
  Prisma.TransactionClient,
  | 'inventoryStock'
  | 'inventoryTransaction'
  | 'stockTransferLine'
  | 'purchaseOrderItem'
  | 'workshopTaskLineItem'
>;

/** What locks a unit, per table; shared by the single and the set-based lookup. */
function unitLockingWhere(tenantId: string, itemId: string | { in: string[] }) {
  return {
    stock: {
      tenant_id: tenantId,
      catalog_item_id: itemId,
      OR: [{ quantity_on_hand: { not: 0 } }, { quantity_reserved: { not: 0 } }],
    },
    transaction: { tenant_id: tenantId, item_id: itemId },
    transferLine: { tenant_id: tenantId, catalog_item_id: itemId },
    orderItem: { tenant_id: tenantId, catalog_item_id: itemId },
    reservation: {
      catalog_item_id: itemId,
      parts_reservations: { some: { tenant_id: tenantId } },
    },
  };
}

/** True once the item has stock, reservations, open transfer/order lines or any ledger entry (AUT-2554). */
export async function hasUnitLockingActivity(
  client: UnitLockClient,
  tenantId: string,
  itemId: string,
): Promise<boolean> {
  const where = unitLockingWhere(tenantId, itemId);
  const select = { id: true };
  const [stock, transaction, transferLine, orderItem, reservation] =
    await Promise.all([
      client.inventoryStock.findFirst({ where: where.stock, select }),
      client.inventoryTransaction.findFirst({
        where: where.transaction,
        select,
      }),
      client.stockTransferLine.findFirst({ where: where.transferLine, select }),
      client.purchaseOrderItem.findFirst({ where: where.orderItem, select }),
      client.workshopTaskLineItem.findFirst({
        where: where.reservation,
        select,
      }),
    ]);
  return Boolean(
    stock ?? transaction ?? transferLine ?? orderItem ?? reservation,
  );
}

const UNIT_LOCK_LOOKUP_CHUNK_SIZE = 1_000;

/** The items of the list that `hasUnitLockingActivity` is true for, in five queries per chunk. */
export async function findUnitLockedItemIds(
  client: UnitLockClient,
  tenantId: string,
  itemIds: string[],
): Promise<Set<string>> {
  const locked = new Set<string | null>();
  for (const chunk of chunkArray(itemIds, UNIT_LOCK_LOOKUP_CHUNK_SIZE)) {
    const where = unitLockingWhere(tenantId, { in: chunk });
    // groupBy returns one row per item from the database, however long its ledger is.
    const [stock, transaction, transferLine, orderItem, reservation] =
      await Promise.all([
        client.inventoryStock.groupBy({
          by: ['catalog_item_id'],
          where: where.stock,
        }),
        client.inventoryTransaction.groupBy({
          by: ['item_id'],
          where: where.transaction,
        }),
        client.stockTransferLine.groupBy({
          by: ['catalog_item_id'],
          where: where.transferLine,
        }),
        client.purchaseOrderItem.groupBy({
          by: ['catalog_item_id'],
          where: where.orderItem,
        }),
        client.workshopTaskLineItem.groupBy({
          by: ['catalog_item_id'],
          where: where.reservation,
        }),
      ]);
    for (const row of [
      ...stock,
      ...transferLine,
      ...orderItem,
      ...reservation,
    ]) {
      locked.add(row.catalog_item_id);
    }
    for (const row of transaction) locked.add(row.item_id);
  }
  return new Set([...locked].filter((id) => id !== null));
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
