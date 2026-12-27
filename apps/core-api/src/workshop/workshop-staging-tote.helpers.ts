import { ConflictException } from '@nestjs/common';
import { LocationType, WorkshopOrderStatus } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * Statuses of a workshop order that keep its staging tote occupied. A cancelled order only still has a tote
 * while its box waits to go back to stock (AUT-4079).
 */
export const TOTE_OCCUPYING_ORDER_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.SCHEDULED,
  WorkshopOrderStatus.INTAKE,
  WorkshopOrderStatus.IN_PROGRESS,
  WorkshopOrderStatus.CANCELLED,
];

/**
 * The orders whose tote is taken: the open ones, and a stopped one in any later status (completed, invoiced),
 * whose box waits to go back to stock like a cancelled one's (AUT-3202).
 */
export const TOTE_HOLDING_ORDER_WHERE: Prisma.WorkshopOrderWhereInput = {
  OR: [
    { status: { in: TOTE_OCCUPYING_ORDER_STATUSES } },
    { aborted_at: { not: null } },
  ],
};

export const STAGING_TOTE_OCCUPIED_CODE = 'STAGING_TOTE_OCCUPIED';

type Db = PrismaService | Prisma.TransactionClient;

export interface StagingToteOption {
  id: string;
  code: string;
  name: string;
  occupiedByOrderNumber: string | null;
}

/**
 * The one tote rule of web and scanner: every active staging tote of the site with the open order (other than
 * `exceptOrderId`) that holds it, lowest code first. `ownToteId` is listed even when it was deactivated while
 * filled.
 */
export async function loadStagingToteOptions(
  db: Db,
  tenantId: string,
  siteId: string,
  exceptOrderId?: string,
  ownToteId?: string | null,
): Promise<StagingToteOption[]> {
  const [totes, holders] = await Promise.all([
    db.storageLocation.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        type: LocationType.staging_tote,
        deletedAt: null,
        // A deactivated tote takes no stock, so it is never offered.
        ...(ownToteId
          ? { OR: [{ is_active: true }, { id: ownToteId }] }
          : { is_active: true }),
      },
      orderBy: { code: 'asc' },
      select: { id: true, code: true, name: true },
    }),
    db.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        staging_location_id: { not: null },
        ...TOTE_HOLDING_ORDER_WHERE,
        ...(exceptOrderId ? { id: { not: exceptOrderId } } : {}),
      },
      orderBy: { order_number: 'asc' },
      select: { staging_location_id: true, order_number: true },
    }),
  ]);
  const holderByTote = new Map<string, string>();
  for (const holder of holders) {
    if (
      holder.staging_location_id &&
      !holderByTote.has(holder.staging_location_id)
    ) {
      holderByTote.set(holder.staging_location_id, holder.order_number);
    }
  }
  return totes.map((tote) => ({
    ...tote,
    occupiedByOrderNumber: holderByTote.get(tote.id) ?? null,
  }));
}

/** The free tote with the lowest code, or `null` when all are taken. */
export function suggestFreeTote(
  options: readonly StagingToteOption[],
): StagingToteOption | null {
  return (
    options.find((option) => option.occupiedByOrderNumber === null) ?? null
  );
}

/** Refuses a tote that another open order of the site already holds (names that order). */
export async function assertToteNotOccupied(
  db: Db,
  tenantId: string,
  siteId: string,
  orderId: string,
  toteId: string,
): Promise<void> {
  const [holder] = await db.workshopOrder.findMany({
    take: 1,
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      staging_location_id: toteId,
      id: { not: orderId },
      ...TOTE_HOLDING_ORDER_WHERE,
    },
    select: { order_number: true },
  });
  if (holder) {
    throw new ConflictException({
      code: STAGING_TOTE_OCCUPIED_CODE,
      message: `Staging tote is occupied by order ${holder.order_number}.`,
      orderNumber: holder.order_number,
    });
  }
}

/**
 * Gives an order without a tote the next free tote of the site (AUT-2759). Each candidate's row is locked by a
 * touch first, so two receipts never take the same tote: the second waits, then sees the first one's holder.
 * `preferredToteId` is tried first when it is free.
 * Returns the tote, or `null` when all totes are taken.
 */
export async function assignFreeToteToOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  orderId: string,
  preferredToteId?: string,
): Promise<StagingToteOption | null> {
  const loaded = await loadStagingToteOptions(tx, tenantId, siteId, orderId);
  const options = [...loaded].sort(
    (a, b) =>
      Number(b.id === preferredToteId) - Number(a.id === preferredToteId),
  );
  for (const option of options) {
    if (option.occupiedByOrderNumber !== null) continue;
    const locked = await tx.storageLocation.updateMany({
      where: {
        id: option.id,
        tenant_id: tenantId,
        site_id: siteId,
        deletedAt: null,
        // Deactivated since the list was read.
        is_active: true,
      },
      data: { updatedAt: new Date() },
    });
    if (locked.count !== 1) continue;
    const [holder] = await tx.workshopOrder.findMany({
      take: 1,
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        staging_location_id: option.id,
        id: { not: orderId },
        ...TOTE_HOLDING_ORDER_WHERE,
      },
      select: { id: true },
    });
    if (holder) continue;
    const updated = await tx.workshopOrder.updateMany({
      where: {
        id: orderId,
        tenant_id: tenantId,
        site_id: siteId,
        staging_location_id: null,
      },
      data: { staging_location_id: option.id },
    });
    return updated.count === 1 ? option : null;
  }
  return null;
}
