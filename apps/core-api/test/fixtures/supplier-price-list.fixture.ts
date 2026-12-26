import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { serializeCsv } from '../../src/import/csv-parse.util.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  runWithTenantContext,
} from '../tenant-test-utils.js';

/**
 * Fictitious supplier name strictly for tests and benchmarks.
 * Under NO circumstances should real customer or pilot customer names be used.
 */
export const FIXTURE_SUPPLIER_NAME = 'Autoteile Direktvertrieb GmbH';

export const SUPPLIER_CSV_HEADERS = [
  'Lieferanten-Artikelnummer',
  'EAN',
  'Beschreibung',
  'Marke',
  'Einkaufspreis',
  'UVP',
  'Einheit',
];

export const SUPPLIER_CSV_MAPPING = {
  supplier_article_no: 'Lieferanten-Artikelnummer',
  ean: 'EAN',
  description: 'Beschreibung',
  brand: 'Marke',
  cost_price: 'Einkaufspreis',
  rrp: 'UVP',
  unit: 'Einheit',
};

export interface FixtureBreakdownCounts {
  updatesExpected: number;
  unchangedExpected: number;
  unmatchedExpected: number;
  priceJumpsExpected: number;
  errorsExpected: number;
  totalRows: number;
}

/** 5,000-row breakdown for the nightly performance benchmark. */
export const FIXTURE_COUNTS_LARGE: FixtureBreakdownCounts = {
  updatesExpected: 2500,
  unchangedExpected: 1000,
  unmatchedExpected: 1000,
  priceJumpsExpected: 400,
  errorsExpected: 100,
  totalRows: 5000,
};

/** 200-row breakdown with the same shape, used by the PR e2e suite. */
export const FIXTURE_COUNTS_SMALL: FixtureBreakdownCounts = {
  updatesExpected: 100,
  unchangedExpected: 40,
  unmatchedExpected: 40,
  priceJumpsExpected: 16,
  errorsExpected: 4,
  totalRows: 200,
};

export function expectedDryRunTotals(counts: FixtureBreakdownCounts) {
  return {
    rows: counts.totalRows,
    update: counts.updatesExpected + counts.priceJumpsExpected,
    skip: counts.unchangedExpected + counts.unmatchedExpected,
    create: 0,
    error: counts.errorsExpected,
    flagged_jumps: counts.priceJumpsExpected,
    // Jump rows raise the cost to 25.00 while the sales price stays at 15.00.
    price_below_cost: counts.priceJumpsExpected,
  };
}

/**
 * Generates the catalog items to seed before running an import:
 * updates + unchanged + price-jump items, each with a known starting price.
 */
export function generateCatalogSeedItems(
  tenantId: string,
  counts: FixtureBreakdownCounts,
): Array<{
  tenant_id: string;
  sku: string;
  name: string;
  cost_price: number;
  retail_price: number;
  ean: string;
  unit: string;
}> {
  const items: Array<{
    tenant_id: string;
    sku: string;
    name: string;
    cost_price: number;
    retail_price: number;
    ean: string;
    unit: string;
  }> = [];

  // 1. Items for cost updates (initial cost 10.00, retail 15.00)
  for (let i = 1; i <= counts.updatesExpected; i++) {
    const pad = i.toString().padStart(5, '0');
    items.push({
      tenant_id: tenantId,
      sku: `ADV-UPD-${pad}`,
      name: `Bremsbelagsatz Standard ${pad}`,
      cost_price: 10.0,
      retail_price: 15.0,
      ean: `4012345${pad}`,
      unit: 'pcs',
    });
  }

  // 2. Items for unchanged prices (cost 20.00, retail 30.00)
  for (let i = 1; i <= counts.unchangedExpected; i++) {
    const pad = i.toString().padStart(5, '0');
    items.push({
      tenant_id: tenantId,
      sku: `ADV-UNCH-${pad}`,
      name: `Oelfilter Premium ${pad}`,
      cost_price: 20.0,
      retail_price: 30.0,
      ean: `4023456${pad}`,
      unit: 'pcs',
    });
  }

  // 3. Items for price jump tests (initial cost 10.00, retail 15.00)
  for (let i = 1; i <= counts.priceJumpsExpected; i++) {
    const pad = i.toString().padStart(5, '0');
    items.push({
      tenant_id: tenantId,
      sku: `ADV-JUMP-${pad}`,
      name: `Zahnriemensatz ${pad}`,
      cost_price: 10.0,
      retail_price: 15.0,
      ean: `4045678${pad}`,
      unit: 'pcs',
    });
  }

  return items;
}

interface RowGroupSpec {
  from: number;
  to: number;
  /** Empty string yields a missing supplier article number. */
  skuPrefix: string;
  eanPrefix: string;
  name: string;
  brand: string;
  cost: string;
  rrp: string;
}

/**
 * Generates CSV rows matching the breakdown:
 * - updates rows matching existing catalog items (cost 10.00 -> 11.00, +10%)
 * - unchanged rows matching existing catalog items (20.00 -> 20.00)
 * - unmatched rows (new items, not in catalog)
 * - price jump rows > 20% (cost 10.00 -> 25.00, +150%)
 * - error rows (half empty article no, half invalid cost)
 */
export function generateSupplierPriceListRows(
  counts: FixtureBreakdownCounts,
): string[][] {
  const emptyIdErrors = Math.ceil(counts.errorsExpected / 2);
  const groups: RowGroupSpec[] = [
    {
      from: 1,
      to: counts.updatesExpected,
      skuPrefix: 'ADV-UPD-',
      eanPrefix: '4012345',
      name: 'Bremsbelagsatz Standard',
      brand: 'Bosch',
      cost: '11,00',
      rrp: '16,50',
    },
    {
      from: 1,
      to: counts.unchangedExpected,
      skuPrefix: 'ADV-UNCH-',
      eanPrefix: '4023456',
      name: 'Oelfilter Premium',
      brand: 'Mann',
      cost: '20,00',
      rrp: '30,00',
    },
    {
      from: 1,
      to: counts.unmatchedExpected,
      skuPrefix: 'ADV-NEW-',
      eanPrefix: '4034567',
      name: 'Luftfilter Neu',
      brand: 'Mahle',
      cost: '12,50',
      rrp: '18,75',
    },
    {
      from: 1,
      to: counts.priceJumpsExpected,
      skuPrefix: 'ADV-JUMP-',
      eanPrefix: '4045678',
      name: 'Zahnriemensatz',
      brand: 'Gates',
      cost: '25,00',
      rrp: '35,00',
    },
    {
      from: 1,
      to: emptyIdErrors,
      skuPrefix: '',
      eanPrefix: '4056789',
      name: 'Fehlerhafter Artikel Leer-Nummer',
      brand: 'Ate',
      cost: '10,00',
      rrp: '15,00',
    },
    {
      from: emptyIdErrors + 1,
      to: counts.errorsExpected,
      skuPrefix: 'ADV-ERR-',
      eanPrefix: '4067890',
      name: 'Fehlerhafter Artikel Ungueltiger-Preis',
      brand: 'Ate',
      cost: 'INVALID_PRICE',
      rrp: '15,00',
    },
  ];

  const rows: string[][] = [];
  for (const g of groups) {
    for (let i = g.from; i <= g.to; i++) {
      const pad = i.toString().padStart(5, '0');
      rows.push([
        g.skuPrefix && `${g.skuPrefix}${pad}`,
        `${g.eanPrefix}${pad}`,
        `${g.name} ${pad}`,
        g.brand,
        g.cost,
        g.rrp,
        'STK',
      ]);
    }
  }
  return rows;
}

/**
 * Serializes the generated rows into a CSV buffer.
 */
export function generateSupplierPriceListCsvBuffer(
  counts: FixtureBreakdownCounts,
  delimiter: ';' | ',' = ';',
): Buffer {
  const rows = generateSupplierPriceListRows(counts);
  const csvString = serializeCsv(SUPPLIER_CSV_HEADERS, rows, delimiter);
  return Buffer.from(csvString, 'utf8');
}

/**
 * The brand the CSV rows name for each seeded group. A part without a brand would not take a row
 * of an unknown one, and a known one would first need to be confirmed.
 */
const SEED_BRAND_BY_SKU_PREFIX: Record<string, string> = {
  'ADV-UPD-': 'Bosch',
  'ADV-UNCH-': 'Mann',
  'ADV-JUMP-': 'Gates',
};

async function seedCatalogItems(
  tenantPrisma: PrismaService,
  tenantId: string,
  counts: FixtureBreakdownCounts,
): Promise<void> {
  const items = generateCatalogSeedItems(tenantId, counts);
  for (const [prefix, name] of Object.entries(SEED_BRAND_BY_SKU_PREFIX)) {
    const ofBrand = items.filter((item) => item.sku.startsWith(prefix));
    if (ofBrand.length === 0) continue;
    const brand = await tenantPrisma.brand.create({
      data: {
        tenant_id: tenantId,
        name,
        normalized_name: name.toLowerCase(),
        isPartManufacturer: true,
      },
    });
    await tenantPrisma.catalogItem.createMany({
      data: ofBrand.map((item) => ({ ...item, brand_id: brand.id })),
    });
  }
}

/**
 * Seeds the supplier import source, the fictitious vendor and the catalog
 * items a dry-run of the given breakdown matches against.
 */
export async function seedSupplierImportTenant(
  tenantPrisma: PrismaService,
  tenantId: string,
  counts: FixtureBreakdownCounts,
): Promise<{ id: string; name: string }> {
  return runWithTenantContext(tenantId, async () => {
    await tenantPrisma.importSource.create({
      data: { tenant_id: tenantId, key: 'supplier', label: 'Supplier' },
    });
    const vendor = await tenantPrisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: FIXTURE_SUPPLIER_NAME,
        email: 'bestellung@autoteile-direktvertrieb.de',
        account_number: 'VEND-ADV-001',
      },
      select: { id: true, name: true },
    });
    await seedCatalogItems(tenantPrisma, tenantId, counts);
    return vendor;
  });
}

/** POSTs a supplier price list CSV to /api/imports and expects a 201 dry-run. */
export function uploadSupplierDryRun(
  app: INestApplication,
  token: string,
  vendorId: string,
  buffer: Buffer,
  filename: string,
) {
  return request(app.getHttpServer())
    .post('/api/imports')
    .set('Authorization', `Bearer ${token}`)
    .field('entityType', 'SUPPLIER_PRICE_LIST')
    .field('sourceSystem', 'supplier')
    .field('mapping', JSON.stringify(SUPPLIER_CSV_MAPPING))
    .field('options', JSON.stringify({ vendor_id: vendorId }))
    .attach('file', buffer, filename)
    .expect(201);
}

/** Price history rows have a restricting foreign key, so they go before the tenant graph. */
export async function removeSupplierImportTenant(
  prisma: PrismaService,
  tenantPrisma: PrismaService,
  tenantId: string,
): Promise<void> {
  await runWithTenantContext(tenantId, () =>
    tenantPrisma.catalogPriceHistory.deleteMany({
      where: { tenant_id: tenantId },
    }),
  );
  await cleanupTestTenantGraph(prisma, tenantId);
}
