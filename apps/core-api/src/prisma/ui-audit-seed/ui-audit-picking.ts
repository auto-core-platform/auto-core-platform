import {
  LocationType,
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { LocationService } from '../../inventory/location.service.js';
import { AtpService } from '../../inventory/atp.service.js';
import { tryReserveLineQuantity } from '../../workshop/workshop-pick-auto-reserve.helpers.js';
import { lockReservationRows } from '../../workshop/workshop-task.helpers.js';
import { WorkshopPickPartsService } from '../../workshop/workshop-pick-parts.service.js';
import { UI_AUDIT_REQUISITION_ORDER } from './ui-audit-requisition.js';
import {
  retryExpiredTransaction as retry,
  runAs,
  service,
  type UiAuditSeedContext,
} from './ui-audit-context.js';

/** AUT-2059: staging totes per site; the pick list needs one at the active site as destination. */
export const UI_AUDIT_TOTES_PER_SITE = 5;

const TOTE_PREFIX: Record<keyof UiAuditSeedContext['sites'], string> = {
  main: 'VIE',
  graz: 'GRZ',
};

/** Warehouse from "prisma db seed" that a site's totes sit in (a tote needs a warehouse as parent). */
const TOTE_WAREHOUSE: Record<keyof UiAuditSeedContext['sites'], string> = {
  main: 'WH-VIE-01',
  graz: 'WH-GRZ-01',
};

/** Orders whose lines are (partly) staged into a tote by the seed; all other pick lines stay open. */
export const UI_AUDIT_STAGED_PICKS: {
  orderKey: string;
  sku: string;
  quantity: number;
  toteCode: string;
}[] = [
  {
    orderKey: 'UIA-WO-10',
    sku: 'OF-1007-MAH',
    quantity: 2,
    toteCode: 'VIE-TOTE-01',
  },
  {
    orderKey: 'UIA-WO-11',
    sku: 'BP-1026-HEL',
    quantity: 1,
    toteCode: 'VIE-TOTE-02',
  },
];

export function toteCodes(site: keyof UiAuditSeedContext['sites']): string[] {
  return Array.from(
    { length: UI_AUDIT_TOTES_PER_SITE },
    (_, index) =>
      `${TOTE_PREFIX[site]}-TOTE-${String(index + 1).padStart(2, '0')}`,
  );
}

/** Quantity to reserve for a line: all it needs, or what is free (the rest stays a Fehlmenge); 0 when nothing is free. */
export function reservableQuantity(
  lineQuantity: Prisma.Decimal,
  alreadyReserved: Prisma.Decimal,
  free: Prisma.Decimal,
): Prisma.Decimal {
  const needed = lineQuantity.sub(alreadyReserved);
  if (needed.lte(0) || free.lte(0)) return new Prisma.Decimal(0);
  return Prisma.Decimal.min(needed, free);
}

/** The line that gets a Fehlmenge: asks for one unit more than the site's bins hold. */
export const UI_AUDIT_SHORTAGE_PICK = {
  orderKey: 'UIA-WO-11',
  sku: 'WB-1034-BOS',
};

/** Quantity that exceeds the free stock by exactly one unit, never below what the line already asks for. */
export function shortageQuantity(
  lineQuantity: Prisma.Decimal,
  free: Prisma.Decimal,
): Prisma.Decimal {
  return Prisma.Decimal.max(lineQuantity, free.add(1));
}

/**
 * Creates 5 staging totes per site, books open ON_HAND reservations for the PENDING_PICK lines
 * (a line the stock cannot cover completely keeps a Fehlmenge), stages one order completely and one
 * partly, and makes `quantity_reserved` of stock outside bins match the (non-existent) reservations.
 */
export async function seedUiAuditPicking(
  ctx: UiAuditSeedContext,
  orderIds: Record<string, string>,
): Promise<void> {
  const totes = await seedTotes(ctx);
  await ensureShortageLine(ctx, orderIds);
  const reservations = await reserveOpenPickLines(ctx, orderIds);
  const staged = await stagePicks(ctx, orderIds, totes);
  const reconciled = await reconcileReservedOutsideBins(ctx);
  ctx.log(
    `picking: ${totes.created} totes created, ${reservations} reservations, ${staged} picks staged, ${reconciled} stock rows reconciled`,
  );
}

async function seedTotes(ctx: UiAuditSeedContext) {
  const byCode = new Map<string, string>();
  let created = 0;
  for (const site of ['main', 'graz'] as const) {
    const siteId = ctx.sites[site];
    await runAs(ctx, siteId, async () => {
      const warehouse = await ctx.prisma.storageLocation.findFirst({
        where: {
          tenant_id: ctx.tenantId,
          site_id: siteId,
          code: TOTE_WAREHOUSE[site],
        },
        select: { id: true },
      });
      if (!warehouse) {
        throw new Error(
          `Warehouse ${TOTE_WAREHOUSE[site]} from "prisma db seed" is missing`,
        );
      }
      for (const code of toteCodes(site)) {
        const existing = await ctx.prisma.storageLocation.findFirst({
          where: { tenant_id: ctx.tenantId, site_id: siteId, code },
          select: { id: true },
        });
        if (existing) {
          byCode.set(code, existing.id);
          continue;
        }
        const tote = await service(ctx, LocationService).create({
          name: `Bereitstellungsbehälter ${code}`,
          code,
          type: LocationType.staging_tote,
          parentId: warehouse.id,
        });
        byCode.set(code, tote.id);
        created += 1;
      }
    });
  }
  return { byCode, created };
}

/**
 * Purchasing and transfers also stock this part at the Vienna bins, so a fixed line quantity may be covered.
 * Raises the line above the free bin stock (only while it holds no reservation) so it keeps a Fehlmenge.
 */
async function ensureShortageLine(
  ctx: UiAuditSeedContext,
  orderIds: Record<string, string>,
): Promise<void> {
  const orderId = orderIds[UI_AUDIT_SHORTAGE_PICK.orderKey];
  if (!orderId) return;
  const line = await ctx.prisma.workshopTaskLineItem.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      catalog_item: { sku: UI_AUDIT_SHORTAGE_PICK.sku },
      workshop_task: { workshop_order_id: orderId },
      parts_reservations: { none: {} },
    },
    select: { id: true, quantity: true, catalog_item_id: true },
  });
  if (!line) return;
  const free = await freeQuantity(ctx, ctx.sites.main, line.catalog_item_id);
  const quantity = shortageQuantity(line.quantity, free);
  if (quantity.eq(line.quantity)) return;
  await ctx.prisma.workshopTaskLineItem.updateMany({
    where: { id: line.id, tenant_id: ctx.tenantId },
    data: { quantity },
  });
}

/** Lines the seed books ON_HAND reservations for; AUT-1578: a line ordered from a requisition is covered by that order, not by stock. */
export function openPickLinesWhere(
  tenantId: string,
  siteId: string,
  orderIds: Record<string, string>,
): Prisma.WorkshopTaskLineItemWhereInput {
  // The requisition step owns this line, also before it has a reservation (an interrupted run leaves it so).
  const requisitionOrderId = orderIds[UI_AUDIT_REQUISITION_ORDER.orderKey];
  return {
    ...(requisitionOrderId
      ? {
          NOT: {
            catalog_item: { sku: UI_AUDIT_REQUISITION_ORDER.sku },
            workshop_task: { workshop_order_id: requisitionOrderId },
          },
        }
      : {}),
    tenant_id: tenantId,
    part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
    catalog_item_id: { not: null },
    workshop_task: { workshop_order: { site_id: siteId } },
    parts_reservations: { none: { kind: PartsReservationKind.REQUISITION } },
  };
}

async function reserveOpenPickLines(
  ctx: UiAuditSeedContext,
  orderIds: Record<string, string>,
): Promise<number> {
  const siteId = ctx.sites.main;
  const lines = await ctx.prisma.workshopTaskLineItem.findMany({
    where: openPickLinesWhere(ctx.tenantId, siteId, orderIds),
    select: {
      id: true,
      quantity: true,
      catalog_item_id: true,
      parts_reservations: {
        where: { status: PartsReservationStatus.OPEN },
        select: { quantity: true },
      },
    },
  });
  let booked = 0;
  await runAs(ctx, siteId, async () => {
    for (const line of lines) {
      const reserved = line.parts_reservations.reduce(
        (sum, row) => sum.add(row.quantity),
        new Prisma.Decimal(0),
      );
      if (reserved.gt(0)) continue;
      const free = await freeQuantity(ctx, siteId, line.catalog_item_id);
      const quantity = reservableQuantity(line.quantity, reserved, free);
      if (quantity.lte(0)) continue;
      const slices = await retry(() =>
        ctx.prisma.$transaction(
          (tx) =>
            tryReserveLineQuantity(
              tx,
              service(ctx, AtpService),
              lockReservationRows,
              { tenantId: ctx.tenantId, siteId, line, quantity },
            ),
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        ),
      );
      booked += slices.length;
    }
  });
  return booked;
}

async function freeQuantity(
  ctx: UiAuditSeedContext,
  siteId: string,
  catalogItemId: string | null,
): Promise<Prisma.Decimal> {
  const stocks = await ctx.prisma.inventoryStock.findMany({
    where: {
      tenant_id: ctx.tenantId,
      site_id: siteId,
      catalog_item_id: catalogItemId ?? '',
      location: { type: LocationType.bin, deletedAt: null },
    },
    select: { quantity_on_hand: true, quantity_reserved: true },
  });
  return stocks.reduce(
    (sum, stock) =>
      sum.add(stock.quantity_on_hand.sub(stock.quantity_reserved)),
    new Prisma.Decimal(0),
  );
}

async function stagePicks(
  ctx: UiAuditSeedContext,
  orderIds: Record<string, string>,
  totes: { byCode: Map<string, string> },
): Promise<number> {
  let staged = 0;
  await runAs(ctx, ctx.sites.main, async () => {
    for (const pick of UI_AUDIT_STAGED_PICKS) {
      const orderId = orderIds[pick.orderKey];
      const toteId = totes.byCode.get(pick.toteCode);
      if (!orderId || !toteId) continue;
      const line = await ctx.prisma.workshopTaskLineItem.findFirst({
        where: {
          tenant_id: ctx.tenantId,
          part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
          catalog_item: { sku: pick.sku },
          workshop_task: { workshop_order_id: orderId },
          // A partly staged line stays PENDING_PICK: a received quantity means an earlier run staged it.
          parts_reservations: {
            none: {
              OR: [
                { quantity_received: { gt: 0 } },
                { status: PartsReservationStatus.STAGED },
              ],
            },
          },
        },
        select: { id: true },
      });
      if (!line) continue; // already staged by an earlier run
      await retry(() =>
        service(ctx, WorkshopPickPartsService).pickParts(orderId, {
          destinationLocationId: toteId,
          items: [{ workshopTaskLineItemId: line.id, quantity: pick.quantity }],
        }),
      );
      staged += 1;
    }
  });
  return staged;
}

/**
 * Databases seeded before AUT-1286 hold `quantity_reserved` on warehouse stock that has no reservation row.
 * Reservations only ever sit on bins, so reserved quantity outside bins and totes has no source and is reset to 0.
 */
async function reconcileReservedOutsideBins(
  ctx: UiAuditSeedContext,
): Promise<number> {
  const result = await ctx.prisma.inventoryStock.updateMany({
    where: {
      tenant_id: ctx.tenantId,
      quantity_reserved: { gt: 0 },
      location: {
        type: { notIn: [LocationType.bin, LocationType.staging_tote] },
      },
    },
    data: { quantity_reserved: 0 },
  });
  return result.count;
}
