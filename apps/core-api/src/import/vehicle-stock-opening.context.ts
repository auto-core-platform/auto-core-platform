import {
  ImportEntityType,
  LocationType,
  Prisma,
  VehicleLedgerEntryType,
  VehiclePurchaseStatus,
  VehicleSaleStatus,
} from '@prisma/client';
import { withoutReversed } from '../vehicle-stock/vehicle-ledger-reversed.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { vehicleSaleVatRate } from '../vehicle-stock/vehicle-sale-vat.js';
import { cell, loadImportMappingRows } from './canonical-csv-cell.util.js';
import type {
  CostPlanContext,
  CostTarget,
} from './vehicle-stock-opening-cost.logic.js';
import type {
  OpeningPlanContext,
  OpeningSeller,
  OpeningSite,
  OpeningVehicle,
} from './vehicle-stock-opening.logic.js';
import type { ImportDryRunInput } from './import-type-handler.js';

/** The cutover day of the migration manifest; without one, today. */
export function openingCutoverDate(input: ImportDryRunInput): string {
  return input.options.cutover_date ?? viennaIsoDay(new Date());
}

async function mappingsOf(
  prisma: PrismaService,
  input: ImportDryRunInput,
  type: ImportEntityType,
  records: Record<string, string>[],
  field: string,
): Promise<Map<string, string>> {
  const rows = await loadImportMappingRows(
    prisma,
    input,
    type,
    'external_id',
    records.map((record) => cell(record, input.mapping, field)),
  );
  return new Map(rows.map((row) => [row.external_id, row.entity_id]));
}

/**
 * Every site of the tenant, inactive ones too: whether a car was sold, is a loaner or was already
 * imported does not depend on the site.
 */
export async function everySiteId(
  db: Pick<Prisma.TransactionClient, 'site'>,
  tenantId: string,
): Promise<string[]> {
  const sites = await db.site.findMany({
    where: { tenant_id: tenantId },
    select: { id: true },
  });
  return sites.map((site) => site.id);
}

async function loadVehicles(
  prisma: PrismaService,
  tenantId: string,
  idByExternalId: Map<string, string>,
): Promise<Map<string, OpeningVehicle>> {
  const ids = [...idByExternalId.values()];
  const siteIds = await everySiteId(prisma, tenantId);
  const [vehicles, sales, loaners] = await Promise.all([
    prisma.vehicle.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
      select: {
        id: true,
        make: true,
        model: true,
        year: true,
        vin: true,
        stock_status: true,
      },
    }),
    prisma.vehicleSale.findMany({
      where: {
        tenant_id: tenantId,
        site_id: { in: siteIds },
        vehicle_id: { in: ids },
        status: {
          in: [VehicleSaleStatus.INVOICED, VehicleSaleStatus.REVERSED],
        },
      },
      select: { vehicle_id: true },
    }),
    prisma.loanerVehicle.findMany({
      where: {
        tenant_id: tenantId,
        site_id: { in: siteIds },
        vehicle_id: { in: ids },
        active: true,
      },
      select: { vehicle_id: true },
    }),
  ]);
  const sold = new Set(sales.map((sale) => sale.vehicle_id));
  const fleet = new Set(loaners.map((loaner) => loaner.vehicle_id));
  const byId = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle]));
  const result = new Map<string, OpeningVehicle>();
  for (const [externalId, id] of idByExternalId) {
    const vehicle = byId.get(id);
    if (!vehicle) continue;
    result.set(externalId, {
      id,
      make: vehicle.make,
      model: vehicle.model,
      year: vehicle.year,
      vin: vehicle.vin,
      inStock: vehicle.stock_status !== null,
      soldBefore: sold.has(id),
      fleet: fleet.has(id),
    });
  }
  return result;
}

export async function loadOpeningSites(
  prisma: Pick<Prisma.TransactionClient, 'site' | 'storageLocation'>,
  tenantId: string,
): Promise<Map<string, OpeningSite>> {
  const sites = await prisma.site.findMany({
    where: { tenant_id: tenantId, is_active: true },
    select: {
      id: true,
      code: true,
      legal_entity: { select: { country_iso: true } },
    },
  });
  const lots = await prisma.storageLocation.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: sites.map((site) => site.id) },
      type: LocationType.vehicle_lot,
      deletedAt: null,
    },
    select: { id: true, site_id: true, code: true, is_system: true },
    orderBy: { code: 'asc' },
  });
  return new Map(
    sites.map((site) => {
      const own = lots.filter((lot) => lot.site_id === site.id);
      return [
        site.code,
        {
          id: site.id,
          countryIso: site.legal_entity.country_iso,
          vatRate: vehicleSaleVatRate(site.legal_entity.country_iso),
          defaultLotId: own.find((lot) => !lot.is_system)?.id ?? null,
          lotIdByCode: new Map(own.map((lot) => [lot.code, lot.id])),
        },
      ];
    }),
  );
}

/** The mappings whose record does not stand any more. */
function cancelledOf(
  idByExternalId: Map<string, string>,
  standing: Set<string>,
): Map<string, string> {
  return new Map(
    [...idByExternalId].filter(([externalId]) => !standing.has(externalId)),
  );
}

/** External ids of opening cars whose purchase still stands. */
export async function standingOpenings(
  prisma: PrismaService,
  tenantId: string,
  idByExternalId: Map<string, string>,
): Promise<Set<string>> {
  const siteIds = await everySiteId(prisma, tenantId);
  const standing = await prisma.vehiclePurchase.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: siteIds },
      id: { in: [...idByExternalId.values()] },
      status: { not: VehiclePurchaseStatus.CANCELLED },
    },
    select: { id: true },
  });
  const ids = new Set(standing.map((purchase) => purchase.id));
  return new Set(
    [...idByExternalId].filter(([, id]) => ids.has(id)).map(([key]) => key),
  );
}

export async function loadOpeningContext(
  prisma: PrismaService,
  input: ImportDryRunInput,
  records: Record<string, string>[],
): Promise<OpeningPlanContext> {
  const { tenantId } = input;
  const [vehicleIds, vendorIds, customerIds, openingIds, siteByCode] =
    await Promise.all([
      mappingsOf(
        prisma,
        input,
        ImportEntityType.VEHICLE,
        records,
        'vehicle_external_id',
      ),
      mappingsOf(
        prisma,
        input,
        ImportEntityType.VENDOR,
        records,
        'seller_vendor_external_id',
      ),
      mappingsOf(
        prisma,
        input,
        ImportEntityType.CUSTOMER,
        records,
        'seller_customer_external_id',
      ),
      mappingsOf(
        prisma,
        input,
        ImportEntityType.VEHICLE_STOCK_OPENING,
        records,
        'external_id',
      ),
      loadOpeningSites(prisma, tenantId),
    ]);
  const [vehicleByExternalId, vendors, customers, importedExternalIds] =
    await Promise.all([
      loadVehicles(prisma, tenantId, vehicleIds),
      prisma.vendor.findMany({
        where: { tenant_id: tenantId, id: { in: [...vendorIds.values()] } },
        select: { id: true },
      }),
      prisma.customer.findMany({
        where: { tenant_id: tenantId, id: { in: [...customerIds.values()] } },
        select: { id: true, type: true },
      }),
      standingOpenings(prisma, tenantId, openingIds),
    ]);
  const sellers = (
    ids: Map<string, string>,
    found: Array<{ id: string; type?: OpeningSeller['customerType'] }>,
  ) => {
    const byId = new Map(found.map((row) => [row.id, row.type ?? null]));
    return new Map<string, OpeningSeller>(
      [...ids]
        .filter(([, id]) => byId.has(id))
        .map(([key, id]) => [key, { id, customerType: byId.get(id) ?? null }]),
    );
  };
  return {
    cutoverDate: openingCutoverDate(input),
    vehicleByExternalId,
    siteByCode,
    vendorByExternalId: sellers(vendorIds, vendors),
    customerByExternalId: sellers(customerIds, customers),
    importedExternalIds,
    cancelledByExternalId: cancelledOf(openingIds, importedExternalIds),
    externalIdSeenInFile: new Map(),
    vehicleSeenInFile: new Map(),
  };
}

export async function loadCostTargets(
  prisma: Pick<
    Prisma.TransactionClient,
    'vehiclePurchase' | 'site' | 'storageLocation' | 'vehicleLedgerEntry'
  >,
  tenantId: string,
  purchaseIdByExternalId: Map<string, string>,
  sites: Map<string, OpeningSite>,
): Promise<Map<string, CostTarget>> {
  const purchases = await prisma.vehiclePurchase.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: [...sites.values()].map((site) => site.id) },
      id: { in: [...purchaseIdByExternalId.values()] },
    },
    select: {
      id: true,
      site_id: true,
      status: true,
      inventory_role: true,
      tax_basis: true,
      received_at: true,
      purchase_price: true,
      vehicle_id: true,
      vehicle: {
        select: { stock_status: true, stock_received_at: true },
      },
      ledger_entries: {
        where: { entry_type: VehicleLedgerEntryType.ADJUSTMENT },
        select: { id: true, amount: true },
      },
    },
  });
  // A cost cancelled on the stock page no longer counts.
  const standingCosts = new Set(
    (
      await withoutReversed(
        prisma,
        tenantId,
        purchases.flatMap((purchase) => purchase.ledger_entries),
      )
    ).map((entry) => entry.id),
  );
  const byId = new Map(purchases.map((purchase) => [purchase.id, purchase]));
  const siteById = new Map(
    [...sites].map(([code, site]) => [site.id, { code, site }]),
  );
  const targets = new Map<string, CostTarget>();
  for (const [externalId, id] of purchaseIdByExternalId) {
    const purchase = byId.get(id);
    const place = purchase?.site_id
      ? siteById.get(purchase.site_id)
      : undefined;
    if (!purchase || !place || !purchase.vehicle_id || !purchase.received_at) {
      continue;
    }
    targets.set(externalId, {
      purchaseId: purchase.id,
      vehicleId: purchase.vehicle_id,
      siteId: place.site.id,
      siteCode: place.code,
      inventoryRole: purchase.inventory_role,
      taxBasis: purchase.tax_basis!,
      receivedOn: viennaIsoDay(purchase.received_at),
      purchasePrice: purchase.purchase_price,
      vatRate: place.site.vatRate,
      bookedCosts: purchase.ledger_entries
        .filter((entry) => standingCosts.has(entry.id))
        .reduce((sum, entry) => sum.add(entry.amount), new Prisma.Decimal(0)),
      open:
        purchase.status === VehiclePurchaseStatus.RECEIVED &&
        Boolean(purchase.vehicle?.stock_status) &&
        purchase.vehicle?.stock_status !== 'SOLD' &&
        purchase.vehicle?.stock_received_at?.getTime() ===
          purchase.received_at.getTime(),
    });
  }
  return targets;
}

/** External ids of cost rows whose purchase still stands. */
async function standingCosts(
  prisma: PrismaService,
  tenantId: string,
  entryIdByExternalId: Map<string, string>,
): Promise<Set<string>> {
  const standing = await prisma.vehicleLedgerEntry.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: [...entryIdByExternalId.values()] },
      vehicle_purchase: { status: { not: VehiclePurchaseStatus.CANCELLED } },
    },
    select: { id: true },
  });
  const ids = new Set(standing.map((entry) => entry.id));
  return new Set(
    [...entryIdByExternalId]
      .filter(([, id]) => ids.has(id))
      .map(([key]) => key),
  );
}

export async function loadCostContext(
  prisma: PrismaService,
  input: ImportDryRunInput,
  records: Record<string, string>[],
): Promise<CostPlanContext> {
  const { tenantId } = input;
  const [openingIds, costIds, sites] = await Promise.all([
    mappingsOf(
      prisma,
      input,
      ImportEntityType.VEHICLE_STOCK_OPENING,
      records,
      'opening_external_id',
    ),
    mappingsOf(
      prisma,
      input,
      ImportEntityType.VEHICLE_STOCK_OPENING_COST,
      records,
      'external_id',
    ),
    loadOpeningSites(prisma, tenantId),
  ]);
  const [targetByOpeningId, importedExternalIds] = await Promise.all([
    loadCostTargets(prisma, tenantId, openingIds, sites),
    standingCosts(prisma, tenantId, costIds),
  ]);
  return {
    cutoverDate: openingCutoverDate(input),
    targetByOpeningId,
    importedExternalIds,
    cancelledByExternalId: cancelledOf(costIds, importedExternalIds),
    externalIdSeenInFile: new Map(),
    plannedCosts: new Map(),
  };
}
