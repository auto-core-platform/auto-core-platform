import { LocationType } from '@prisma/client';
import { InventoryItemMutationsService } from '../../inventory/inventory-item-mutations.service.js';
import { LocationService } from '../../inventory/location.service.js';
import {
  retryExpiredTransaction as retry,
  runAs,
  service,
  type UiAuditSeedContext,
} from './ui-audit-context.js';

export type UiAuditBinSpec = {
  site: keyof UiAuditSeedContext['sites'];
  /** Warehouse from "prisma db seed" that the bin sits in. */
  warehouseCode: string;
  code: string;
  name: string;
  stock: { sku: string; quantity: number }[];
};

/**
 * AUT-1273: older seeds booked stock on warehouse locations, which can hold no ledger stock (since AUT-1286
 * "prisma db seed" books it on one default bin per warehouse). Stock transfers ship from and receive into bins, so every site gets
 * two stocked bins. The same parts lie at both sites, so a transfer works in either direction.
 */
export const UI_AUDIT_BINS: UiAuditBinSpec[] = [
  {
    site: 'main',
    warehouseCode: 'WH-VIE-01',
    code: 'WH-VIE-01-A01',
    name: 'Regal A, Fach 01',
    stock: [
      { sku: 'OF-1007-MAH', quantity: 8 },
      { sku: 'BP-1026-HEL', quantity: 6 },
      { sku: 'OF-1013-CON', quantity: 6 },
    ],
  },
  {
    site: 'main',
    warehouseCode: 'WH-VIE-01',
    code: 'WH-VIE-01-A02',
    name: 'Regal A, Fach 02',
    stock: [
      { sku: 'AF-1006-BOS', quantity: 10 },
      { sku: 'WB-1034-BOS', quantity: 4 },
      { sku: 'BP-1014-ZF', quantity: 4 },
    ],
  },
  {
    site: 'graz',
    warehouseCode: 'WH-GRZ-01',
    code: 'WH-GRZ-01-A01',
    name: 'Regal A, Fach 01',
    stock: [
      { sku: 'OF-1007-MAH', quantity: 5 },
      { sku: 'OF-1043-VOL', quantity: 6 },
    ],
  },
  {
    site: 'graz',
    warehouseCode: 'WH-GRZ-01',
    code: 'WH-GRZ-01-A02',
    name: 'Regal A, Fach 02',
    stock: [
      { sku: 'BP-1026-HEL', quantity: 4 },
      { sku: 'AF-1006-BOS', quantity: 6 },
    ],
  },
];

/** The bin's stock entries whose part has no stock row in that bin yet. */
export function missingBinStock(
  bin: UiAuditBinSpec,
  stockedSkus: ReadonlySet<string>,
): UiAuditBinSpec['stock'] {
  return bin.stock.filter((entry) => !stockedSkus.has(entry.sku));
}

/**
 * Creates the bins through LocationService and books their stock as manual receipts
 * (InventoryItemMutationsService.receiveStock: ledger row, stock row and audit entry, as in /inventory).
 * A bin that already has a stock row for a part is left alone, so a second run books nothing.
 */
export async function seedUiAuditBins(ctx: UiAuditSeedContext): Promise<void> {
  let createdBins = 0;
  let receipts = 0;
  for (const bin of UI_AUDIT_BINS) {
    const siteId = ctx.sites[bin.site];
    await runAs(ctx, siteId, async () => {
      const { id: binId, created } = await ensureBin(ctx, siteId, bin);
      if (created) createdBins += 1;
      const stocked = await ctx.prisma.inventoryStock.findMany({
        where: { tenant_id: ctx.tenantId, site_id: siteId, location_id: binId },
        select: { catalog_item: { select: { sku: true } } },
      });
      const missing = missingBinStock(
        bin,
        new Set(stocked.map((row) => row.catalog_item.sku)),
      );
      const mutations = service(ctx, InventoryItemMutationsService);
      for (const entry of missing) {
        const itemId = await catalogItemId(ctx, entry.sku);
        await retry(() =>
          mutations.receiveStock(itemId, {
            locationId: binId,
            quantity: entry.quantity,
          }),
        );
        receipts += 1;
      }
    });
  }
  ctx.log(`bins: ${createdBins} bins created, ${receipts} stock receipts`);
}

async function ensureBin(
  ctx: UiAuditSeedContext,
  siteId: string,
  bin: UiAuditBinSpec,
): Promise<{ id: string; created: boolean }> {
  const existing = await ctx.prisma.storageLocation.findFirst({
    where: { tenant_id: ctx.tenantId, site_id: siteId, code: bin.code },
    select: { id: true },
  });
  if (existing) return { id: existing.id, created: false };
  const warehouse = await ctx.prisma.storageLocation.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      site_id: siteId,
      code: bin.warehouseCode,
    },
    select: { id: true },
  });
  if (!warehouse) {
    throw new Error(
      `Warehouse ${bin.warehouseCode} from "prisma db seed" is missing`,
    );
  }
  const created = await service(ctx, LocationService).create({
    name: bin.name,
    code: bin.code,
    type: LocationType.bin,
    parentId: warehouse.id,
  });
  return { id: created.id, created: true };
}

async function catalogItemId(
  ctx: UiAuditSeedContext,
  sku: string,
): Promise<string> {
  const item = await ctx.prisma.catalogItem.findFirst({
    where: { tenant_id: ctx.tenantId, sku },
    select: { id: true },
  });
  if (!item)
    throw new Error(`Catalog item ${sku} from "prisma db seed" is missing`);
  return item.id;
}
