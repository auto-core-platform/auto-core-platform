import request from 'supertest';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';
import { resolveTestMainSiteId } from './tenant-test-utils.js';

const SOURCE = 'legacy-dms';
const HEADERS = ['part_number', 'site_code', 'min_stock', 'refill_to'];
const LARGE_FILE_ROWS = 3_000;

// Also covers afterEach, which deletes the 3,000 parts and their rows.
jest.setTimeout(180_000);

type Proposal = { sku: string; quantity: number };

describe('Stock limits per part and site import (AUT-4903, e2e)', () => {
  const suite = setupImportE2eSuite('aut4903-limits');
  const limits = createImportTestClient(suite, {
    entityType: 'PART_SITE_SETTING',
    sourceSystem: SOURCE,
    headers: HEADERS,
    auditEntityTypes: ['CatalogItem'],
  });

  const limitRow = (
    partNumber: string,
    min = '',
    refill = '',
    siteCode = 'MAIN',
  ) => ({
    part_number: partNumber,
    site_code: siteCode,
    min_stock: min,
    refill_to: refill,
  });

  async function createParts(skus: string[]) {
    const { tenantId } = suite.tenant;
    await suite.prisma.catalogItem.createMany({
      data: skus.map((sku) => ({
        tenant_id: tenantId,
        sku,
        name: `Part ${sku}`,
        unit: 'pcs',
        retail_price: 10,
      })),
    });
  }

  const storedLimits = async () =>
    (
      await suite.prisma.catalogItemStockLevel.findMany({
        where: { tenant_id: suite.tenant.tenantId },
        include: { catalog_item: { select: { sku: true } } },
        orderBy: { catalog_item: { sku: 'asc' } },
      })
    ).map((level) => [
      level.catalog_item.sku,
      Number(level.min_quantity),
      level.refill_to === null ? null : Number(level.refill_to),
    ]);

  it('imports 3,000 rows in one file, and the order proposal uses the values', async () => {
    const skus = Array.from(
      { length: LARGE_FILE_ROWS },
      (_, index) => `L-${String(index + 1).padStart(4, '0')}`,
    );
    await createParts(skus);

    const job = await limits.dryRun(
      skus.map((sku) => limitRow(sku, '4', '10')),
    );
    await limits.applyWithTotals(job, {
      rows: LARGE_FILE_ROWS,
      create: LARGE_FILE_ROWS,
      error: 0,
    });

    const response = await request(suite.app.getHttpServer())
      .get('/api/parts-replenishment')
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(200);
    const proposals = response.body as Proposal[];
    expect(proposals).toHaveLength(LARGE_FILE_ROWS);
    expect(proposals.every((line) => line.quantity === 10)).toBe(true);
  });

  it('reports wrong rows, imports the others and changes nothing the second time', async () => {
    await createParts(['A-1', 'A-2', 'A-3']);
    const rows = [
      limitRow('A-1', '4', '10'),
      limitRow('UNKNOWN', '4'),
      limitRow('A-2', '4', '', 'NOWHERE'),
      limitRow('A-2', '5', '3'),
      limitRow('a-3', '2'),
      limitRow('A-1', '7'),
    ];
    const job = await limits.dryRun(rows);
    await limits.applyWithTotals(job, { rows: 6, create: 2, error: 4 });

    expect(
      (await limits.rowsOf(job.id)).map((row) =>
        row.errors.map((issue) => issue.code),
      ),
    ).toEqual([
      [],
      ['CATALOG_ITEM_NOT_FOUND'],
      ['IMPORT_PART_SITE_UNKNOWN_SITE'],
      ['INVENTORY_STOCK_LEVEL_INVALID'],
      [],
      ['IMPORT_PART_SITE_DUPLICATE'],
    ]);
    const expected = [
      ['A-1', 4, 10],
      ['A-3', 2, null],
    ];
    expect(await storedLimits()).toEqual(expected);

    const again = await limits.dryRun([rows[0], rows[4]]);
    await limits.applyWithTotals(again, { create: 0, update: 0, skip: 2 });
    expect(await storedLimits()).toEqual(expected);
    expect(await limits.audits(again.id)).toHaveLength(0);
  });

  it('keeps, changes and removes values, logs them, and only for people who may change parts', async () => {
    await createParts(['B-1', 'B-2']);
    const siteId = await resolveTestMainSiteId(
      suite.basePrisma,
      suite.tenant.tenantId,
    );
    const first = await limits.dryRun([
      limitRow('B-1', '4', '10'),
      limitRow('B-2', '1', '5'),
    ]);
    await limits.applyWithTotals(first, { create: 2 });

    const second = await limits.dryRun([
      limitRow('B-1', '', '12'),
      limitRow('B-2', 'löschen'),
    ]);
    await limits.applyWithTotals(second, { update: 2, error: 0 });
    expect(await storedLimits()).toEqual([['B-1', 4, 12]]);

    const part = await suite.prisma.catalogItem.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, sku: 'B-2' },
    });
    const audits = await limits.audits(second.id);
    expect(audits).toHaveLength(2);
    expect(audits.find((audit) => audit.entity_id === part.id)).toMatchObject({
      action: 'UPDATE',
      before: { site_id: siteId, min_stock: 1, refill_to: 5 },
      after: { site_id: siteId, min_stock: null, refill_to: null },
    });

    // Removed limits can be imported again.
    const third = await limits.dryRun([limitRow('B-2', '3')]);
    await limits.applyWithTotals(third, { create: 1, error: 0 });
    expect(await limits.mappings()).toHaveLength(0);

    const open = await limits.dryRun([limitRow('B-1', '6')]);
    await limits.expectHidden(open.id, suite.otherToken);
    // Changes the role of the user, so it stays last.
    await limits.expectForbidden(open.id, [limitRow('B-1', '6')], 'SALES');
  });
});
