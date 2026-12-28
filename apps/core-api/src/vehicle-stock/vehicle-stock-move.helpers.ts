import { ConflictException } from '@nestjs/common';
import { Prisma, VehicleSaleStatus, VehicleStockStatus } from '@prisma/client';
import {
  moveSaleLines,
  type LineSaleRef,
} from './lines/vehicle-sale-line.store.js';
import { openStockPrepWhere } from './lines/vehicle-sale-internal-order.js';

export const VEHICLE_MOVE_PREP_OPEN = 'VEHICLE_MOVE_PREP_OPEN';
export const VEHICLE_MOVE_OPEN_SALE_DRAFT = 'VEHICLE_MOVE_OPEN_SALE_DRAFT';
export const VEHICLE_MOVE_DRAFT_HAS_TRADE_IN =
  'VEHICLE_MOVE_DRAFT_HAS_TRADE_IN';

/** A running preparation is owned by the old site, so the car stays until it is finished (AUT-3590). */
export async function assertNoRunningPrep(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; siteId: string; vehicleId: string },
  stockStatus: VehicleStockStatus | null,
): Promise<void> {
  const openOrder = await tx.workshopOrder.findFirst({
    where: { ...openStockPrepWhere(scope), site_id: scope.siteId },
    select: { id: true },
  });
  if (!openOrder && stockStatus !== VehicleStockStatus.IN_PREP) return;
  throw new ConflictException({
    code: VEHICLE_MOVE_PREP_OPEN,
    message: 'A preparation is running. Finish it before moving the vehicle.',
  });
}

/**
 * A draft sale belongs to a site and can only be invoiced there, so it moves with the car once the
 * caller confirmed it. A trade-in is owned by the old site and blocks the move. The sale rows must
 * already be locked.
 */
export async function moveDraftSales(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    vehicleId: string;
    toSiteId: string;
    authorizedSiteIds: string[];
    confirmed: boolean;
  },
): Promise<void> {
  const { tenantId, toSiteId } = input;
  const drafts = await tx.vehicleSale.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: input.authorizedSiteIds },
      vehicle_id: input.vehicleId,
      status: VehicleSaleStatus.DRAFT,
    },
    select: { id: true, sale_number: true, trade_in_purchase_id: true },
    orderBy: { sale_number: 'asc' },
  });
  if (drafts.length === 0) return;

  const withTradeIn = drafts.find((draft) => draft.trade_in_purchase_id);
  if (withTradeIn) {
    throw new ConflictException({
      code: VEHICLE_MOVE_DRAFT_HAS_TRADE_IN,
      message: `Sale ${withTradeIn.sale_number} has a trade-in. Remove it before moving the vehicle.`,
      saleNumber: withTradeIn.sale_number,
    });
  }
  if (!input.confirmed) {
    throw new ConflictException({
      code: VEHICLE_MOVE_OPEN_SALE_DRAFT,
      message: `Sale ${drafts[0].sale_number} is an open draft and has to move with the vehicle.`,
      saleNumber: drafts[0].sale_number,
    });
  }

  await tx.vehicleSale.updateMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: input.authorizedSiteIds },
      id: { in: drafts.map((draft) => draft.id) },
      status: VehicleSaleStatus.DRAFT,
    },
    data: { site_id: toSiteId },
  });
  for (const draft of drafts) {
    const ref: LineSaleRef = { tenantId, saleId: draft.id, siteId: toSiteId };
    await moveSaleLines(tx, ref);
  }
}
