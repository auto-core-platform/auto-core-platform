import { randomUUID } from 'node:crypto';
import { LocationType, TransactionType } from '@prisma/client';
import { seedFixedStagingTotes } from '../seed-staging-totes.js';
import type {
  BrandContext,
  FinanceContext,
  InventoryContext,
  SeedPrismaClient,
  TenantFoundationContext,
} from './types.js';

export const PART_CATEGORIES = [
  { name: 'Oil Filter', prefix: 'OF' },
  { name: 'Brake Pads', prefix: 'BP' },
  { name: 'Synthetic Oil (5W-30)', prefix: 'OIL' },
  { name: 'Wiper Blades', prefix: 'WB' },
  { name: 'Spark Plug', prefix: 'SP' },
  { name: 'Air Filter', prefix: 'AF' },
];

export async function seedInventory(
  prisma: SeedPrismaClient,
  foundation: TenantFoundationContext,
  finance: FinanceContext,
  allBrands: BrandContext['allBrands'],
): Promise<InventoryContext> {
  const tenantId = foundation.defaultTenant.id;
  const mainSiteId = foundation.mainSite.id;
  const grzSiteId = foundation.grzSite.id;
  const defaultRevenueGroup = finance.defaultRevenueGroup;

  const upsertWarehouse = (siteId: string, code: string, name: string) =>
    prisma.storageLocation.upsert({
      where: {
        tenant_id_site_id_code: {
          tenant_id: tenantId,
          site_id: siteId,
          code,
        },
      },
      update: { name, type: LocationType.warehouse },
      create: {
        tenant_id: tenantId,
        site_id: siteId,
        name,
        code,
        type: LocationType.warehouse,
      },
    });

  console.log('Seeding warehouses (per-site storage trees)...');
  const [showroom, tireHotel, storage] = await Promise.all([
    upsertWarehouse(mainSiteId, 'WH-VIE-01', 'Main Showroom (Vienna)'),
    upsertWarehouse(mainSiteId, 'WH-TIRE-01', 'Tire Hotel (Basement)'),
    upsertWarehouse(grzSiteId, 'WH-GRZ-01', 'Workshop Storage (Graz)'),
  ]);

  const locations = [showroom, tireHotel, storage];

  // Only bins and staging totes may hold stock, so each warehouse gets one default bin
  // and all demo stock is booked there (AUT-1286).
  const upsertDefaultBin = (warehouse: (typeof locations)[number]) =>
    prisma.storageLocation.upsert({
      where: {
        tenant_id_site_id_code: {
          tenant_id: tenantId,
          site_id: warehouse.site_id,
          code: `${warehouse.code}-BIN-01`,
        },
      },
      update: { name: 'Standardplatz', parent_id: warehouse.id },
      create: {
        tenant_id: tenantId,
        site_id: warehouse.site_id,
        name: 'Standardplatz',
        code: `${warehouse.code}-BIN-01`,
        type: LocationType.bin,
        parent_id: warehouse.id,
      },
    });
  const [showroomBin, tireHotelBin, storageBin] = await Promise.all(
    locations.map(upsertDefaultBin),
  );
  const stockBins = [showroomBin, tireHotelBin, storageBin];

  console.log('Seeding fixed staging totes...');
  const stagingToteSummary = await seedFixedStagingTotes(prisma, {
    parentLocationId: storage.id,
    tenantId,
    siteId: grzSiteId,
  });
  console.log(
    `Staging totes summary: created=${stagingToteSummary.created}, updated=${stagingToteSummary.updated}, unchanged=${stagingToteSummary.unchanged}`,
  );

  console.log('Seeding supersession items (Phase 1: Creation)...');
  const vwBrand = allBrands.find((b) => b.name === 'Volkswagen');

  const upsertCatalogPart = (
    sku: string,
    name: string,
    cost: number,
    retail: number,
  ) =>
    prisma.catalogItem.upsert({
      where: { tenant_id_sku: { tenant_id: tenantId, sku } },
      update: {
        name,
        cost_price: cost,
        retail_price: retail,
        revenue_group_id: defaultRevenueGroup.id,
        brand_id: vwBrand?.id,
      },
      create: {
        tenant_id: tenantId,
        sku,
        name,
        cost_price: cost,
        retail_price: retail,
        revenue_group_id: defaultRevenueGroup.id,
        brand_id: vwBrand?.id,
      },
    });

  const [partA, partB, partC] = await Promise.all([
    upsertCatalogPart('06J-115-403-C', 'Oil Filter (Legacy)', 8.5, 15.0),
    upsertCatalogPart('06J-115-403-Q', 'Oil Filter (Improved)', 9.0, 16.5),
    upsertCatalogPart('06J-115-561-B', 'Oil Filter (Current)', 10.2, 18.0),
  ]);

  console.log('Seeding supersession items (Phase 2: Linking)...');
  await Promise.all([
    prisma.catalogItem.update({
      where: { id: partA.id },
      data: { superseded_by_id: partB.id },
    }),
    prisma.catalogItem.update({
      where: { id: partB.id },
      data: { superseded_by_id: partC.id },
    }),
  ]);

  console.log('Seeding 47 more auto parts in batch...');
  const brandsForParts = allBrands.filter((b) => b.isPartManufacturer);
  if (brandsForParts.length === 0) {
    throw new Error(
      'No part manufacturer brands available for inventory seeding',
    );
  }

  const partDefinitions: Array<{
    tenant_id: string;
    sku: string;
    name: string;
    cost_price: number;
    retail_price: number;
    revenue_group_id: number;
    brand_id: number;
  }> = [];

  for (let i = 1; i <= 47; i++) {
    const brand = brandsForParts[(i - 1) % brandsForParts.length];
    const category = PART_CATEGORIES[(i - 1) % PART_CATEGORIES.length];
    const sku = `${category.prefix}-${1000 + i}-${brand.name.substring(0, 3).toUpperCase()}`;

    partDefinitions.push({
      tenant_id: tenantId,
      sku,
      name: `${category.name} - ${brand.name} model ${i}`,
      cost_price: 10 + (i % 50),
      retail_price: 60 + (i % 100),
      revenue_group_id: defaultRevenueGroup.id,
      brand_id: brand.id,
    });
  }

  const otherParts = await Promise.all(
    partDefinitions.map((part) =>
      prisma.catalogItem.upsert({
        where: { tenant_id_sku: { tenant_id: tenantId, sku: part.sku } },
        update: {
          name: part.name,
          cost_price: part.cost_price,
          retail_price: part.retail_price,
          revenue_group_id: part.revenue_group_id,
          brand_id: part.brand_id,
        },
        create: part,
      }),
    ),
  );

  const seedLedgerExists = await prisma.inventoryTransaction.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: mainSiteId,
      reference_id: 'SEED_SCRIPT',
    },
    select: { id: true },
  });

  if (seedLedgerExists) {
    console.log(
      '  → seed inventory ledger already present, moving legacy warehouse stock to default bins',
    );
    await moveLegacyWarehouseStockToBins(
      prisma,
      tenantId,
      [partC.id, ...otherParts.map((part) => part.id)],
      locations.map((warehouse, i) => ({
        warehouseId: warehouse.id,
        siteId: warehouse.site_id,
        binId: stockBins[i].id,
      })),
    );
  } else {
    console.log('Seeding stock using batched ledger-based transactions...');
  }
  const initialStockEntries: Array<{
    itemId: string;
    locationId: string;
    siteId: string;
    quantity: number;
    costBasis: number;
  }> = [];

  // Part C initial stock (Vienna showroom)
  initialStockEntries.push({
    itemId: partC.id,
    locationId: showroomBin.id,
    siteId: mainSiteId,
    quantity: 25,
    costBasis: Number(partC.cost_price),
  });

  // Deterministic stock for other parts (70% of parts receive stock)
  otherParts.forEach((part, index) => {
    if (index % 10 < 7) {
      const quantity = (index % 50) + 1;
      const location = stockBins[index % stockBins.length];

      initialStockEntries.push({
        itemId: part.id,
        locationId: location.id,
        siteId: location.site_id,
        quantity,
        costBasis: Number(part.cost_price),
      });
    }
  });

  // Batch insert ledger transactions
  const transactionsData = initialStockEntries.map((entry) => ({
    tenant_id: tenantId,
    site_id: entry.siteId,
    item_id: entry.itemId,
    location_id: entry.locationId,
    quantity: entry.quantity,
    type: TransactionType.INITIAL_BALANCE,
    reference_id: 'SEED_SCRIPT',
    cost_basis: entry.costBasis,
  }));

  if (!seedLedgerExists && transactionsData.length > 0) {
    await prisma.inventoryTransaction.createMany({
      data: transactionsData,
    });
  }

  // Batch insert cached stocks
  const stocksData = initialStockEntries.map((entry) => ({
    tenant_id: tenantId,
    site_id: entry.siteId,
    catalog_item_id: entry.itemId,
    location_id: entry.locationId,
    quantity_on_hand: entry.quantity,
    quantity_reserved: 0,
  }));

  if (!seedLedgerExists && stocksData.length > 0) {
    await prisma.inventoryStock.createMany({
      data: stocksData,
      skipDuplicates: true,
    });
  }

  return {
    locations,
    showroom,
    storage,
    tireHotel,
    partA,
    partB,
    partC,
    otherParts,
  };
}

/**
 * Older seeds booked part stock directly on the warehouses. The ledger is immutable, so each such stock row is
 * moved to the warehouse's default bin with a TRANSFER_OUT/TRANSFER_IN pair and its stock row is re-pointed
 * (reserved reset to 0: the old seed reserved quantity without a reservation row). A re-run finds nothing left.
 */
async function moveLegacyWarehouseStockToBins(
  prisma: SeedPrismaClient,
  tenantId: string,
  itemIds: string[],
  pairs: Array<{ warehouseId: string; siteId: string; binId: string }>,
): Promise<void> {
  for (const { warehouseId, siteId, binId } of pairs) {
    const rows = await prisma.inventoryStock.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        location_id: warehouseId,
        catalog_item_id: { in: itemIds },
      },
    });
    for (const row of rows) {
      const quantity = Number(row.quantity_on_hand);
      const movementGroupId = randomUUID();
      const base = {
        tenant_id: tenantId,
        site_id: row.site_id,
        item_id: row.catalog_item_id,
        reference_id: 'SEED_SCRIPT_REBIN',
        movement_group_id: movementGroupId,
      };
      await prisma.inventoryTransaction.createMany({
        data: [
          {
            ...base,
            location_id: warehouseId,
            quantity: -quantity,
            type: TransactionType.TRANSFER_OUT,
          },
          {
            ...base,
            location_id: binId,
            quantity,
            type: TransactionType.TRANSFER_IN,
          },
        ],
      });
      await prisma.inventoryStock.update({
        where: { id: row.id },
        data: { location_id: binId, quantity_reserved: 0 },
      });
    }
  }
}
