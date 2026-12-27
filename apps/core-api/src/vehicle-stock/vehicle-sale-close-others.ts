import { ConflictException } from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  VehiclePurchaseStatus,
  VehicleSaleStatus,
} from '@prisma/client';
import { openDownPaymentWhere } from '../invoices/down-payment-settlement.js';
import type { AuditService } from '../audit/audit.service.js';
import type { AuditSource } from '../common/services/request-context.service.js';
import { SALE_STATE_CHANGED_MESSAGE } from './vehicle-sale.guards.js';
import { removeDraftTradeIn } from './vehicle-sale-trade-in.service.js';

/**
 * Stored as `cancel_reason` of a draft that another sale of the car closed, followed by that sale's number.
 * The sale page translates it.
 */
const SOLD_ELSEWHERE_REASON_PREFIX = 'VEHICLE_SOLD:';

type SoldSale = {
  tenantId: string;
  /** Sites the seller may act on. */
  siteIds: string[];
  vehicleId: string;
  saleId: string;
  saleNumber: string;
  actorUserId: string | undefined;
  source: AuditSource;
};

/** Closes the car's other drafts once it is sold, their draft trade-ins with them (AUT-3581). */
export async function closeOtherDrafts(
  tx: Prisma.TransactionClient,
  auditService: AuditService,
  sold: SoldSale,
): Promise<void> {
  const { tenantId } = sold;
  const drafts = await tx.vehicleSale.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: sold.siteIds },
      vehicle_id: sold.vehicleId,
      status: VehicleSaleStatus.DRAFT,
      id: { not: sold.saleId },
    },
    select: { id: true, site_id: true, trade_in_purchase_id: true },
  });
  for (const draft of drafts) {
    if (await needsAPerson(tx, tenantId, draft)) continue;
    await closeDraft(tx, auditService, sold, draft);
  }
}

/**
 * A draft that holds money (open down payment invoice) or whose trade-in is already received, which can no longer
 * be removed. It stays open: closing it, or failing the other sale's invoice over it, would both be wrong.
 */
async function needsAPerson(
  tx: Prisma.TransactionClient,
  tenantId: string,
  draft: {
    id: string;
    site_id: string | null;
    trade_in_purchase_id: string | null;
  },
): Promise<boolean> {
  const openDownPayments = await tx.invoiceDownPayment.count({
    where: openDownPaymentWhere(tenantId, { vehicle_sale_id: draft.id }),
  });
  const { trade_in_purchase_id: tradeInId, site_id: siteId } = draft;
  if (openDownPayments > 0 || !tradeInId || !siteId) {
    return openDownPayments > 0;
  }
  const received = await tx.vehiclePurchase.count({
    where: {
      id: tradeInId,
      tenant_id: tenantId,
      site_id: siteId,
      status: { not: VehiclePurchaseStatus.DRAFT },
    },
  });
  return received > 0;
}

async function closeDraft(
  tx: Prisma.TransactionClient,
  auditService: AuditService,
  { tenantId, saleNumber, actorUserId, source }: SoldSale,
  draft: {
    id: string;
    site_id: string | null;
    trade_in_purchase_id: string | null;
  },
): Promise<void> {
  const reason = `${SOLD_ELSEWHERE_REASON_PREFIX}${saleNumber}`;
  const closed = await tx.vehicleSale.updateMany({
    where: {
      id: draft.id,
      tenant_id: tenantId,
      status: VehicleSaleStatus.DRAFT,
      trade_in_purchase_id: draft.trade_in_purchase_id,
    },
    data: {
      status: VehicleSaleStatus.CANCELLED,
      cancel_reason: reason,
      cancelled_at: new Date(),
      trade_in_purchase_id: null,
    },
  });
  if (closed.count !== 1) {
    throw new ConflictException({
      code: 'VEHICLE_SALE_STATE_CHANGED',
      message: SALE_STATE_CHANGED_MESSAGE,
    });
  }
  const { trade_in_purchase_id: tradeInId, site_id: siteId } = draft;
  const tradeIn =
    tradeInId && siteId
      ? await removeDraftTradeIn(tx, { id: tradeInId, tenantId, siteId })
      : null;
  await auditService.recordTenantMutation(
    {
      entityType: 'VehicleSale',
      entityId: draft.id,
      action: AuditLogAction.UPDATE,
      actorUserId,
      source,
      before: { status: VehicleSaleStatus.DRAFT, trade_in: tradeIn },
      after: { status: VehicleSaleStatus.CANCELLED, trade_in: null },
      diff: { status: VehicleSaleStatus.CANCELLED, cancel_reason: reason },
    },
    tx,
  );
}
