import { ACTIVE_AGAIN } from '../vehicle/lifecycle/vehicle-active-again.js';
import {
  AuditLogAction,
  ImportEntityType,
  LocationType,
  Prisma,
  VehicleAcquisitionKind,
  VehicleLedgerEntryType,
  VehiclePurchaseStatus,
  VehicleRecordSource,
  VehicleSaleStatus,
  VehicleStockStatus,
} from '@prisma/client';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import {
  partyWriteContext,
  setOwnerInTx,
} from '../vehicle/vehicle-party.writer.js';
import { nextVehiclePurchaseNumberInTx } from '../vehicle-stock/vehicle-purchase.helpers.js';
import { purchaseTaxScheme } from '../vehicle-stock/vehicle-tax.js';
import { ApplyRowStaleError } from './import-apply.errors.js';
import type { ImportAuditWriter } from './import-audit.writer.js';
import { upsertExternalMapping } from './import-external-id.store.js';
import { recordImportRowEntityId } from './import-row-snapshot.util.js';
import type { ImportApplyJob, ImportApplyRow } from './import-type-handler.js';
import {
  everySiteId,
  loadCostTargets,
  loadOpeningSites,
} from './vehicle-stock-opening.context.js';
import {
  netBookValue,
  type CostPayload,
} from './vehicle-stock-opening-cost.logic.js';
import type { OpeningPayload } from './vehicle-stock-opening.logic.js';

export type OpeningApplyContext = {
  tenantId: string;
  job: ImportApplyJob;
  actorUserId: string;
  audit: ImportAuditWriter;
};

/** Noon UTC keeps the calendar day in Vienna and in UTC. */
function dayAtNoon(day: string): Date {
  return new Date(`${day}T12:00:00.000Z`);
}

/** A mapping that points at a standing record means another run already wrote the row. */
async function assertNotImported(
  tx: Prisma.TransactionClient,
  ctx: OpeningApplyContext,
  entityType: ImportEntityType,
  externalId: string,
  isStanding: (entityId: string) => Promise<boolean>,
): Promise<void> {
  const mapping = await tx.externalIdMapping.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      entity_type: entityType,
      source_system: ctx.job.source_system,
      external_id: externalId,
    },
    select: { entity_id: true },
  });
  if (mapping && (await isStanding(mapping.entity_id))) {
    throw new ApplyRowStaleError();
  }
}

async function loadFreeVehicle(
  tx: Prisma.TransactionClient,
  tenantId: string,
  payload: OpeningPayload,
) {
  const siteIds = await everySiteId(tx, tenantId);
  const where = { tenant_id: tenantId, vehicle_id: payload.vehicle_id };
  const [vehicle, sales, loaners, lot] = await Promise.all([
    tx.vehicle.findFirst({
      where: { id: payload.vehicle_id, tenant_id: tenantId },
    }),
    tx.vehicleSale.count({
      where: {
        ...where,
        site_id: { in: siteIds },
        status: {
          in: [VehicleSaleStatus.INVOICED, VehicleSaleStatus.REVERSED],
        },
      },
    }),
    tx.loanerVehicle.count({
      where: { ...where, site_id: { in: siteIds }, active: true },
    }),
    tx.storageLocation.count({
      where: {
        id: payload.location_id,
        tenant_id: tenantId,
        site_id: payload.site_id,
        type: LocationType.vehicle_lot,
        deletedAt: null,
      },
    }),
  ]);
  if (!vehicle || vehicle.stock_status !== null || sales || loaners || !lot) {
    throw new ApplyRowStaleError();
  }
  return vehicle;
}

/** Writes one stock car as a received opening-balance purchase. Nothing is posted to accounting. */
export async function applyOpeningRow(
  tx: Prisma.TransactionClient,
  ctx: OpeningApplyContext,
  row: ImportApplyRow,
): Promise<void> {
  const payload = row.normalized_json as unknown as OpeningPayload;
  const { tenantId } = ctx;
  await lockSitesAndAssertActive(
    tx,
    tenantId,
    [payload.site_id],
    'FOR NO KEY UPDATE',
  );
  await assertNotImported(
    tx,
    ctx,
    ImportEntityType.VEHICLE_STOCK_OPENING,
    payload.external_id,
    async (id) =>
      (await tx.vehiclePurchase.count({
        where: {
          id,
          tenant_id: tenantId,
          site_id: { in: await everySiteId(tx, tenantId) },
          status: { not: VehiclePurchaseStatus.CANCELLED },
        },
      })) > 0,
  );
  const vehicle = await loadFreeVehicle(tx, tenantId, payload);
  const receivedAt = dayAtNoon(payload.received_on);
  const price = new Prisma.Decimal(payload.purchase_price);
  // Every row of this purchase carries its createdAt, so a price added later stays in the same
  // stock cycle as the imported costs (`vehicle-cost.ts`).
  const bookedAt = new Date();
  const purchase = await tx.vehiclePurchase.create({
    data: {
      tenant_id: tenantId,
      site_id: payload.site_id,
      purchase_number: await nextVehiclePurchaseNumberInTx(tx, tenantId),
      status: VehiclePurchaseStatus.RECEIVED,
      acquisition_kind: VehicleAcquisitionKind.OPENING_BALANCE,
      seller_type: payload.seller_type,
      vendor_id: payload.vendor_id,
      customer_id: payload.customer_id,
      seller_invoice_number: payload.seller_invoice_number,
      tax_basis: payload.tax_basis,
      inventory_role: payload.inventory_role,
      vehicle_id: vehicle.id,
      vin: vehicle.vin,
      make: vehicle.make,
      model: vehicle.model,
      year: vehicle.year,
      engine_code: vehicle.engine_code,
      plate: vehicle.plate,
      color: vehicle.color,
      mileage: vehicle.mileage,
      key_number: vehicle.key_number,
      registration_certificate_no: vehicle.registration_certificate_no,
      first_registration_date: vehicle.first_registration_date,
      fuel_type: vehicle.fuel_type,
      power_kw: vehicle.power_kw,
      purchase_price: price,
      location_id: payload.location_id,
      received_at: receivedAt,
      previous_owner_customer_id: vehicle.customer_id,
      createdAt: bookedAt,
    },
  });
  const flipped = await tx.vehicle.updateMany({
    where: { id: vehicle.id, tenant_id: tenantId, stock_status: null },
    data: {
      site_id: payload.site_id,
      location_id: payload.location_id,
      inventory_role: payload.inventory_role,
      stock_status: VehicleStockStatus.IN_STOCK,
      ...ACTIVE_AGAIN,
      stock_received_at: receivedAt,
      stock_cost_basis: price,
      tax_scheme: purchaseTaxScheme(payload.inventory_role, payload.tax_basis),
    },
  });
  if (flipped.count === 0) {
    throw new ApplyRowStaleError();
  }
  // Dealer stock has no owner, as after a normal intake.
  await setOwnerInTx(
    tx,
    partyWriteContext(tenantId),
    vehicle.id,
    null,
    VehicleRecordSource.MANUAL,
  );
  // Without a price there is no PURCHASE row yet; it is booked once when the price is added.
  if (!price.isZero()) {
    await tx.vehicleLedgerEntry.create({
      data: {
        tenant_id: tenantId,
        vehicle_id: vehicle.id,
        entry_type: VehicleLedgerEntryType.PURCHASE,
        amount: price,
        posting_date: receivedAt,
        vehicle_purchase_id: purchase.id,
        createdAt: bookedAt,
      },
    });
  }
  await ctx.audit.writeEntityAudit(
    tx,
    tenantId,
    ctx.actorUserId,
    ctx.job.id,
    'VehiclePurchase',
    purchase.id,
    AuditLogAction.CREATE,
    null,
    purchase,
  );
  await upsertExternalMapping(
    tx,
    tenantId,
    ImportEntityType.VEHICLE_STOCK_OPENING,
    ctx.job.source_system,
    payload.external_id,
    purchase.id,
    ctx.job.id,
  );
  if (payload.replaces_entity_id) {
    // The purchase page names the file that created this purchase, not the cancelled one.
    await tx.externalIdMapping.updateMany({
      where: {
        tenant_id: tenantId,
        entity_type: ImportEntityType.VEHICLE_STOCK_OPENING,
        source_system: ctx.job.source_system,
        external_id: payload.external_id,
      },
      data: { first_seen_import_job_id: ctx.job.id },
    });
  }
  await recordImportRowEntityId(
    tx,
    tenantId,
    ctx.job.id,
    row.row_no,
    purchase.id,
  );
}

/** Books one later cost of an imported car as its own ADJUSTMENT row, dated as in the old system. */
export async function applyOpeningCostRow(
  tx: Prisma.TransactionClient,
  ctx: OpeningApplyContext,
  row: ImportApplyRow,
): Promise<void> {
  const payload = row.normalized_json as unknown as CostPayload;
  const { tenantId } = ctx;
  await lockSitesAndAssertActive(tx, tenantId, [payload.site_id]);
  await assertNotImported(
    tx,
    ctx,
    ImportEntityType.VEHICLE_STOCK_OPENING_COST,
    payload.external_id,
    async (id) =>
      (await tx.vehicleLedgerEntry.count({
        where: {
          id,
          tenant_id: tenantId,
          vehicle_purchase: {
            status: { not: VehiclePurchaseStatus.CANCELLED },
          },
        },
      })) > 0,
  );
  const targets = await loadCostTargets(
    tx,
    tenantId,
    new Map([[payload.external_id, payload.purchase_id]]),
    await loadOpeningSites(tx, tenantId),
  );
  const target = targets.get(payload.external_id);
  const amount = new Prisma.Decimal(payload.amount);
  if (
    !target?.open ||
    (!target.purchasePrice.isZero() &&
      netBookValue(target, target.bookedCosts.add(amount)).lt(0))
  ) {
    throw new ApplyRowStaleError();
  }
  const purchase = await tx.vehiclePurchase.findFirstOrThrow({
    where: {
      id: target.purchaseId,
      tenant_id: tenantId,
      site_id: target.siteId,
    },
    select: { createdAt: true },
  });
  const entry = await tx.vehicleLedgerEntry.create({
    data: {
      tenant_id: tenantId,
      vehicle_id: target.vehicleId,
      entry_type: VehicleLedgerEntryType.ADJUSTMENT,
      amount,
      posting_date: dayAtNoon(payload.posting_date),
      vehicle_purchase_id: target.purchaseId,
      cost_category: payload.category,
      notes: payload.notes,
      createdAt: purchase.createdAt,
    },
  });
  await tx.vehicle.updateMany({
    where: { id: target.vehicleId, tenant_id: tenantId },
    data: { stock_cost_basis: { increment: amount } },
  });
  await ctx.audit.writeEntityAudit(
    tx,
    tenantId,
    ctx.actorUserId,
    ctx.job.id,
    'VehicleLedgerEntry',
    entry.id,
    AuditLogAction.CREATE,
    null,
    entry,
  );
  await upsertExternalMapping(
    tx,
    tenantId,
    ImportEntityType.VEHICLE_STOCK_OPENING_COST,
    ctx.job.source_system,
    payload.external_id,
    entry.id,
    ctx.job.id,
  );
  await recordImportRowEntityId(tx, tenantId, ctx.job.id, row.row_no, entry.id);
}
