import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { serializeCsv } from '../src/import/csv-parse.util.js';
import { ImportAuditWriter } from '../src/import/import-audit.writer.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  FIXTURE_COUNTS_SMALL,
  SUPPLIER_CSV_HEADERS,
  SUPPLIER_CSV_MAPPING,
  seedSupplierImportTenant,
  uploadSupplierDryRun,
} from './fixtures/supplier-price-list.fixture.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
} from './tenant-test-utils.js';

const NO_COUNTS = {
  ...FIXTURE_COUNTS_SMALL,
  updatesExpected: 0,
  unchangedExpected: 0,
  priceJumpsExpected: 0,
};

describe('Import Undo: supplier price list (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let token: string;
  let vendorId: string;
  let run = 0;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'import-undo-spl');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant);
    vendorId = (
      await seedSupplierImportTenant(tenantPrisma, tenant.tenantId, NO_COUNTS)
    ).id;
  });

  afterAll(async () => {
    await inTenant(() =>
      tenantPrisma.catalogPriceHistory.deleteMany({
        where: { tenant_id: tenant.tenantId },
      }),
    );
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  const inTenant = <T>(work: () => Promise<T>) =>
    runWithTenantContext(tenant.tenantId, work);

  const post = (path: string) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token}`);

  /** Two existing articles (one without a cost price) plus one new article. */
  async function applyPriceList() {
    run += 1;
    const sku = (name: string) => `AUT3478-${run}-${name}`;
    const [priced, unpriced] = await inTenant(() =>
      Promise.all(
        [
          { sku: sku('A'), cost_price: 10, retail_price: 15 },
          { sku: sku('B'), cost_price: null, retail_price: 30 },
        ].map((data) =>
          tenantPrisma.catalogItem.create({
            data: { tenant_id: tenant.tenantId, name: data.sku, ...data },
          }),
        ),
      ),
    );
    const csv = serializeCsv(
      SUPPLIER_CSV_HEADERS,
      [
        [sku('A'), '', 'Teil A', '', '11,00', '16,50', 'STK'],
        [sku('B'), '', 'Teil B', '', '22,00', '33,00', 'STK'],
        [sku('NEW'), '', 'Teil neu', '', '5,00', '8,00', 'STK'],
      ],
      ';',
    );
    const dryRun = await post('/api/imports')
      .field('entityType', 'SUPPLIER_PRICE_LIST')
      .field('sourceSystem', 'supplier')
      .field('mapping', JSON.stringify(SUPPLIER_CSV_MAPPING))
      .field(
        'options',
        JSON.stringify({
          vendor_id: vendorId,
          create_new_catalog_items: true,
        }),
      )
      .attach('file', Buffer.from(csv, 'utf8'), `list-${run}.csv`)
      .expect(201);
    const jobId = dryRun.body.id as string;
    const applied = await post(`/api/imports/${jobId}/apply`)
      .send({ accept_all_price_jumps: true })
      .expect(202);
    expect(applied.body.status).toBe('APPLIED');
    return { jobId, priced, unpriced, newSku: sku('NEW') };
  }

  const prices = (id: string) =>
    inTenant(async () => {
      const item = await tenantPrisma.catalogItem.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId, id },
      });
      return {
        cost: item.cost_price == null ? null : Number(item.cost_price),
        retail: Number(item.retail_price),
      };
    });

  const findBySku = (sku: string) =>
    inTenant(() =>
      tenantPrisma.catalogItem.findFirst({
        where: { tenant_id: tenant.tenantId, sku },
      }),
    );

  it('WHEN an unchanged price list is undone THEN preview shows old and new prices, EK and VK are restored and the new article is removed', async () => {
    const { jobId, priced, unpriced, newSku } = await applyPriceList();
    expect(await prices(priced.id)).toEqual({ cost: 11, retail: 15 });
    expect(await prices(unpriced.id)).toEqual({ cost: 22, retail: 30 });
    expect(await findBySku(newSku)).not.toBeNull();

    const preview = await post(`/api/imports/${jobId}/undo/preview`).expect(
      200,
    );
    expect(preview.body.canUndo).toBe(true);
    expect(preview.body.counts).toMatchObject({
      toRestore: 2,
      toDelete: 1,
      blocked: 0,
      conflicts: 0,
    });
    expect(
      preview.body.restorations.find(
        (row: { entityId: string }) => row.entityId === priced.id,
      ).priceChange,
    ).toMatchObject({
      currentCost: 11,
      previousCost: 10,
      previousRetail: 15,
    });

    const undo = await post(`/api/imports/${jobId}/undo`).expect(200);
    expect(undo.body.status).toBe('UNDONE');
    expect(await prices(priced.id)).toEqual({ cost: 10, retail: 15 });
    expect(await prices(unpriced.id)).toEqual({ cost: null, retail: 30 });
    expect(await findBySku(newSku)).toBeNull();
  });

  it('WHEN a created article has a stock movement THEN it stays and the old prices still come back', async () => {
    const { jobId, priced, newSku } = await applyPriceList();
    const created = await findBySku(newSku);
    expect(created).not.toBeNull();
    const siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await inTenant(async () => {
      const location = await tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          name: `AUT3478-${run}`,
          code: `AUT3478-${run}`,
          type: 'shelf',
        },
      });
      for (const itemId of [created!.id, priced.id]) {
        await tenantPrisma.inventoryTransaction.create({
          data: {
            tenant_id: tenant.tenantId,
            site_id: siteId,
            item_id: itemId,
            location_id: location.id,
            quantity: 1,
            type: 'ADJUSTMENT',
          },
        });
      }
    });

    const undo = await post(`/api/imports/${jobId}/undo`).expect(200);

    expect(undo.body.status).toBe('PARTIALLY_UNDONE');
    expect(undo.body.options.undo.blocked_reasons).toEqual({
      [created!.id]: 'DOWNSTREAM_STOCK_MOVEMENT',
    });
    expect(await findBySku(newSku)).not.toBeNull();
    expect(await prices(priced.id)).toEqual({ cost: 10, retail: 15 });
  });

  it('WHEN every write of the undo fails THEN the answer is an error without database text and nothing changes', async () => {
    const { jobId, priced } = await applyPriceList();
    const applied = await prices(priced.id);
    const audit = jest
      .spyOn(ImportAuditWriter.prototype, 'writeEntityAudit')
      .mockImplementation(() => {
        throw new Error(
          `Invalid \`prisma.catalogItem.update()\` tenant ${tenant.tenantId}`,
        );
      });
    try {
      const res = await post(`/api/imports/${jobId}/undo`).expect(409);
      expect(res.body.code).toBe('IMPORT_JOB_UNDO_FAILED');
      expect(JSON.stringify(res.body)).not.toMatch(/prisma|tenant /i);
    } finally {
      audit.mockRestore();
    }
    expect(await prices(priced.id)).toEqual(applied);
  });

  it('WHEN two supplier numbers share one EAN THEN the undo restores EK, VK and the supplier article from before the list', async () => {
    run += 1;
    const ean = `340000000${run.toString().padStart(4, '0')}`;
    const knownNo = `AUT3478-${run}-KNOWN`;
    const newNo = `AUT3478-${run}-SECOND`;
    const item = await inTenant(async () => {
      const created = await tenantPrisma.catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku: `AUT3478-${run}-EAN`,
          name: 'Teil EAN',
          ean,
          cost_price: 10,
          retail_price: 15,
        },
      });
      await tenantPrisma.vendorArticle.create({
        data: {
          tenant_id: tenant.tenantId,
          vendor_id: vendorId,
          catalog_item_id: created.id,
          vendor_article_no: knownNo,
          last_cost: 9,
          last_rrp: 14,
        },
      });
      return created;
    });
    const csv = serializeCsv(
      SUPPLIER_CSV_HEADERS,
      [
        [knownNo, ean, 'Teil EAN', '', '11,00', '16,50', 'STK'],
        [newNo, ean, 'Teil EAN', '', '12,00', '18,00', 'STK'],
      ],
      ';',
    );
    const dryRun = await uploadSupplierDryRun(
      app,
      token,
      vendorId,
      Buffer.from(csv, 'utf8'),
      `list-${run}.csv`,
    );
    const jobId = dryRun.body.id as string;
    await post(`/api/imports/${jobId}/apply`)
      .send({ accept_all_price_jumps: true })
      .expect(202);
    const historyCount = await inTenant(() =>
      tenantPrisma.catalogPriceHistory.count({
        where: { tenant_id: tenant.tenantId, import_job_id: jobId },
      }),
    );
    expect(historyCount).toBe(2);
    const supplierArticles = () =>
      inTenant(async () => {
        const rows = await tenantPrisma.vendorArticle.findMany({
          where: { tenant_id: tenant.tenantId, catalog_item_id: item.id },
          orderBy: { vendor_article_no: 'asc' },
        });
        return rows.map((row) => ({
          no: row.vendor_article_no,
          cost: row.last_cost == null ? null : Number(row.last_cost),
          rrp: row.last_rrp == null ? null : Number(row.last_rrp),
        }));
      });
    expect(await supplierArticles()).toEqual([
      { no: knownNo, cost: 11, rrp: 16.5 },
      { no: newNo, cost: 12, rrp: 18 },
    ]);

    const preview = await post(`/api/imports/${jobId}/undo/preview`).expect(
      200,
    );
    expect(preview.body.counts).toMatchObject({ total: 1, toRestore: 1 });
    expect(preview.body.restorations[0].priceChange).toMatchObject({
      previousCost: 10,
      previousRetail: 15,
    });

    await post(`/api/imports/${jobId}/undo`).expect(200);

    expect(await prices(item.id)).toEqual({ cost: 10, retail: 15 });
    expect(await supplierArticles()).toEqual([
      { no: knownNo, cost: 9, rrp: 14 },
    ]);
  });
});
