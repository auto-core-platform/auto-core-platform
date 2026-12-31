import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, VehicleSaleStatus } from '@prisma/client';
import {
  assertPersistedSiteId,
  lockSitesAndAssertActive,
} from '../../site/document-retarget.helpers.js';
import { SALE_STATE_CHANGED_MESSAGE } from '../vehicle-sale.guards.js';
import { isStandardSale } from '../vehicle-sale-tax.js';
import { lockInternalOrderTasks } from './vehicle-sale-internal-order.js';
import { findSaleLines, writeVehicleLine } from './vehicle-sale-line.store.js';

export type LockedDraft = Awaited<ReturnType<typeof lockSaleDraft>>;

/** A draft sale of the caller's sites, under its row lock, with its lines (the car's line is written if missing). */
export async function lockSaleDraft(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteIds: string[],
  saleId: string,
  /** The change takes positions off the internal order. */
  leavesInternalOrder = false,
) {
  const where = {
    id: saleId,
    tenant_id: tenantId,
    site_id: { in: siteIds },
    vehicle: { is: { tenant_id: tenantId, site_id: { in: siteIds } } },
  };
  const found = await tx.vehicleSale.findFirst({ where });
  if (!found) {
    throw new NotFoundException({
      code: 'VEHICLE_SALE_NOT_FOUND',
      message: `Vehicle sale ${saleId} not found`,
    });
  }
  const siteId = assertPersistedSiteId(
    found.site_id,
    'Vehicle sale site ownership is required',
  );
  const lockedTaskIds = leavesInternalOrder
    ? await lockInternalOrderTasks(tx, tenantId, saleId)
    : [];
  // Same order as finalize and the trade-in: site first, then the sale row.
  await lockSitesAndAssertActive(tx, tenantId, [siteId], 'FOR NO KEY UPDATE');
  const locked = await tx.vehicleSale.updateMany({
    where: {
      id: saleId,
      tenant_id: tenantId,
      site_id: siteId,
      status: VehicleSaleStatus.DRAFT,
    },
    data: { status: VehicleSaleStatus.DRAFT },
  });
  if (locked.count === 0) {
    throw new ConflictException({
      code: 'VEHICLE_SALE_STATE_CHANGED',
      message: SALE_STATE_CHANGED_MESSAGE,
    });
  }
  const sale = await tx.vehicleSale.findFirstOrThrow({
    where: { id: saleId, tenant_id: tenantId },
    include: { vehicle: true },
  });
  let lines = await findSaleLines(tx, tenantId, saleId);
  if (lines.length === 0) {
    await writeVehicleLine(tx, { tenantId, saleId, siteId }, sale.sale_price);
    lines = await findSaleLines(tx, tenantId, saleId);
  }
  return {
    tx,
    tenantId,
    saleId,
    saleNumber: sale.sale_number,
    siteId,
    vehicle: sale.vehicle,
    handedOverAt: sale.handed_over_at,
    standard: isStandardSale(sale.vehicle, sale.margin_waived),
    tradeInPurchaseId: sale.trade_in_purchase_id,
    lines,
    lockedTaskIds,
  };
}
