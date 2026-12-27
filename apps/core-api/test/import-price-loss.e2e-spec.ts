import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  seedSupplierImportTenant,
  SUPPLIER_CSV_HEADERS,
  SUPPLIER_CSV_MAPPING,
} from './fixtures/supplier-price-list.fixture.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const NO_COUNTS = {
  updatesExpected: 0,
  unchangedExpected: 0,
  unmatchedExpected: 0,
  priceJumpsExpected: 0,
  errorsExpected: 0,
  totalRows: 0,
};

/** One row per case of the ticket: VK = EK, VK < EK, EK 0, unreadable values. */
const PRICE_LIST = [
  SUPPLIER_CSV_HEADERS.join(';'),
  'LOSS-NEW;;Ohne Regel ohne UVP;;12,50;;STK',
  'LOSS-OLD;;EK steigt ueber VK;;14,00;;STK',
  'LOSS-CENT;;EK unter einem Cent;;0,004;;STK',
  'LOSS-TEXT;4,00612E+12;Unlesbare Werte;Boschh;10,00;abc;STK',
  'CLEAN;;Mit Aufschlag;;10,00;15,00;STK',
].join('\n');

const PART_FILE = [
  'external_id,sku,name,unit,cost_price,retail_price',
  'p-loss,PART-LOSS,Teil unter EK,pcs,12.50,10.00',
  'p-zero,PART-ZERO,Teil ohne EK,pcs,0,5.00',
].join('\n');

type Row = {
  external_id: string;
  warnings: Array<{ code: string }>;
  normalized: { price_check: string | null };
};

describe('Import loss prices (e2e, AUT-3488)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantA: Awaited<ReturnType<typeof createTestTenant>>;
  let tenantB: Awaited<ReturnType<typeof createTestTenant>>;
  let tenantPrismaA: PrismaService;
  let adminA: string;
  let adminB: string;
  let jobId: string;

  const get = (path: string, token = adminA) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token}`);

  const apply = (id: string, body: Record<string, unknown> = {}) =>
    request(app.getHttpServer())
      .post(`/api/imports/${id}/apply`)
      .set('Authorization', `Bearer ${adminA}`)
      .send(body);

  const catalogSkus = () =>
    runWithTenantContext(tenantA.tenantId, async () => {
      const items = await tenantPrismaA.catalogItem.findMany({
        where: { tenant_id: tenantA.tenantId },
        orderBy: { sku: 'asc' },
      });
      return items.map((item) => [
        item.sku,
        Number(item.cost_price),
        Number(item.retail_price),
      ]);
    });

  async function waitForApplied(id: string) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const res = await get(`/api/imports/${id}`).expect(200);
      if (res.body.status !== 'APPLYING') return res.body.status as string;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return 'APPLYING';
  }

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    tenantA = await createTestTenant(prisma, 'loss-a');
    tenantB = await createTestTenant(prisma, 'loss-b');
    tenantPrismaA = createTenantAwarePrisma(prisma, tenantA.tenantId);
    adminA = createTestAuthToken(authService, tenantA);
    adminB = createTestAuthToken(authService, tenantB);

    const vendor = await seedSupplierImportTenant(
      tenantPrismaA,
      tenantA.tenantId,
      NO_COUNTS,
    );
    await runWithTenantContext(tenantA.tenantId, () =>
      tenantPrismaA.catalogItem.create({
        data: {
          tenant_id: tenantA.tenantId,
          sku: 'LOSS-OLD',
          name: 'EK steigt ueber VK',
          unit: 'pcs',
          cost_price: 12.5,
          retail_price: 12.5,
        },
      }),
    );
    const res = await request(app.getHttpServer())
      .post('/api/imports')
      .set('Authorization', `Bearer ${adminA}`)
      .field('entityType', 'SUPPLIER_PRICE_LIST')
      .field('sourceSystem', 'supplier')
      .field('mapping', JSON.stringify(SUPPLIER_CSV_MAPPING))
      .field(
        'options',
        JSON.stringify({
          vendor_id: vendor.id,
          create_new_catalog_items: true,
          price_jump_threshold_percent: 500,
        }),
      )
      .attach('file', Buffer.from(PRICE_LIST, 'utf8'), 'loss.csv')
      .expect(201);
    jobId = res.body.id;
    expect(res.body.totals).toMatchObject({
      price_below_cost: 2,
      price_no_markup: 2,
    });
  }, 120000);

  afterAll(async () => {
    await runWithTenantContext(tenantA.tenantId, async () => {
      await tenantPrismaA.catalogPriceHistory.deleteMany({});
      await tenantPrismaA.vendorArticle.deleteMany({});
    });
    await cleanupTestTenantGraph(prisma, tenantA.tenantId);
    await cleanupTestTenantGraph(prisma, tenantB.tenantId);
    await teardownTestApp(app, prisma);
  });

  it('warns per row with a code for every case of the ticket', async () => {
    const res = await get(`/api/imports/${jobId}/rows`).expect(200);
    const codes = Object.fromEntries(
      (res.body.data as Row[]).map((row) => [
        row.external_id,
        row.warnings.map((warning) => warning.code),
      ]),
    );
    expect(codes).toEqual({
      'LOSS-NEW': ['IMPORT_PRICE_NO_MARKUP'],
      'LOSS-OLD': ['IMPORT_PRICE_BELOW_COST'],
      // The sales price in cents is 0.00, below the cost of 0.004 (AUT-3264).
      'LOSS-CENT': ['IMPORT_PRICE_BELOW_COST'],
      'LOSS-TEXT': [
        'IMPORT_EAN_EXCEL_NOTATION',
        'IMPORT_RRP_UNREADABLE',
        'IMPORT_UNKNOWN_BRAND',
        'IMPORT_PRICE_NO_MARKUP',
      ],
      CLEAN: [],
    });
  });

  it('filters the rows by price check within the tenant only', async () => {
    const below = await get(
      `/api/imports/${jobId}/rows?priceCheck=BELOW_COST`,
    ).expect(200);
    expect((below.body.data as Row[]).map((row) => row.external_id)).toEqual([
      'LOSS-OLD',
      'LOSS-CENT',
    ]);
    expect(below.body.meta.total).toBe(2);
    const noMarkup = await get(
      `/api/imports/${jobId}/rows?priceCheck=NO_MARKUP`,
    ).expect(200);
    expect((noMarkup.body.data as Row[]).map((row) => row.external_id)).toEqual(
      ['LOSS-NEW', 'LOSS-TEXT'],
    );
    await get(`/api/imports/${jobId}/rows?priceCheck=ALL`).expect(400);
    await get(
      `/api/imports/${jobId}/rows?priceCheck=BELOW_COST`,
      adminB,
    ).expect(404);
  });

  it('writes nothing until the loss rows are confirmed, then applies them', async () => {
    const before = await catalogSkus();
    for (const body of [
      {},
      { accept_all_price_jumps: true },
      { accepted_loss_row_numbers: [1] },
    ]) {
      const refused = await apply(jobId, body).expect(400);
      expect(refused.body.code).toBe('IMPORT_PRICE_LOSS_REQUIRES_ACCEPTANCE');
    }
    expect(await catalogSkus()).toEqual(before);

    await apply(jobId, { accept_all_price_losses: true }).expect((res) =>
      expect([200, 202]).toContain(res.status),
    );
    expect(await waitForApplied(jobId)).toBe('APPLIED');
    expect(await catalogSkus()).toEqual([
      // The UVP of 15.00 includes 20 % VAT: the net part price is 12.50 (AUT-3495).
      ['CLEAN', 10, 12.5],
      ['LOSS-CENT', 0.004, 0],
      ['LOSS-NEW', 12.5, 12.5],
      ['LOSS-OLD', 14, 12.5],
      ['LOSS-TEXT', 10, 10],
    ]);
  });

  it('asks for the same confirmation in a part import', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/imports')
      .set('Authorization', `Bearer ${adminA}`)
      .field('entityType', 'PART')
      .field('sourceSystem', 'supplier')
      .field(
        'mapping',
        JSON.stringify(
          Object.fromEntries(
            PART_FILE.split('\n')[0]
              .split(',')
              .map((field) => [field, field]),
          ),
        ),
      )
      .attach('file', Buffer.from(PART_FILE, 'utf8'), 'parts.csv')
      .expect(201);
    expect(res.body.totals).toMatchObject({ price_below_cost: 1 });

    const rows = await get(`/api/imports/${res.body.id}/rows`).expect(200);
    expect((rows.body.data as Row[])[1].warnings.map((w) => w.code)).toEqual([
      'IMPORT_ZERO_COST',
    ]);

    const refused = await apply(res.body.id).expect(400);
    expect(refused.body.code).toBe('IMPORT_PRICE_LOSS_REQUIRES_ACCEPTANCE');
    await apply(res.body.id, { accepted_loss_row_numbers: [1] }).expect((ok) =>
      expect([200, 202]).toContain(ok.status),
    );
    expect(await waitForApplied(res.body.id)).toBe('APPLIED');
    expect(await catalogSkus()).toContainEqual(['PART-LOSS', 12.5, 10]);
    expect(await catalogSkus()).toContainEqual(['PART-ZERO', 0, 5]);
  });
});
