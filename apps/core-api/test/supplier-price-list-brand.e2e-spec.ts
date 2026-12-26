import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { serializeCsv } from '../src/import/csv-parse.util.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  SUPPLIER_CSV_HEADERS,
  SUPPLIER_CSV_MAPPING,
  removeSupplierImportTenant,
} from './fixtures/supplier-price-list.fixture.js';

const MIGRATION_SQL = readFileSync(
  resolve(
    process.cwd(),
    'prisma/migrations/20270105100000_aut4668_supplier_number_per_part/migration.sql',
  ),
  'utf8',
);
const CONFLICT_LISTING = MIGRATION_SQL.slice(
  0,
  MIGRATION_SQL.indexOf('CREATE UNIQUE INDEX'),
);

describe('AUT-4668 supplier price list: brand of the row (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let tenant: TestTenantResult;
  let token: string;
  let vendorId: string;
  let audiId: number;
  let bmwId: number;
  let run = 0;

  const inTenant = <T>(work: () => Promise<T>) =>
    runWithTenantContext(tenant.tenantId, work);

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'spl-brand');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant);
    await inTenant(async () => {
      const brand = (name: string) =>
        tenantPrisma.brand.create({
          data: {
            tenant_id: tenant.tenantId,
            name,
            normalized_name: name.toLowerCase(),
            isPartManufacturer: true,
          },
        });
      audiId = (await brand('Audi')).id;
      bmwId = (await brand('BMW')).id;
      await tenantPrisma.importSource.create({
        data: {
          tenant_id: tenant.tenantId,
          key: 'supplier',
          label: 'Supplier',
        },
      });
      const vendor = await tenantPrisma.vendor.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Zwei Marken Lieferant',
          supportedBrands: { connect: [{ id: audiId }, { id: bmwId }] },
        },
      });
      vendorId = vendor.id;
    });
  });

  afterAll(async () => {
    await removeSupplierImportTenant(prisma, tenantPrisma, tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  const row = (articleNo: string, brand: string, cost: string) => [
    articleNo,
    '',
    `Teil ${articleNo} ${brand}`,
    brand,
    cost,
    '',
    'STK',
  ];

  function upload(
    rows: string[][],
    options: Record<string, unknown> = {},
    mapping: Record<string, string> = SUPPLIER_CSV_MAPPING,
  ) {
    run += 1;
    return request(app.getHttpServer())
      .post('/api/imports')
      .set('Authorization', `Bearer ${token}`)
      .field('entityType', 'SUPPLIER_PRICE_LIST')
      .field('sourceSystem', 'supplier')
      .field('mapping', JSON.stringify(mapping))
      .field('options', JSON.stringify({ vendor_id: vendorId, ...options }))
      .attach(
        'file',
        Buffer.from(serializeCsv(SUPPLIER_CSV_HEADERS, rows, ';'), 'utf8'),
        `brand-${run}.csv`,
      );
  }

  const apply = (jobId: string) =>
    request(app.getHttpServer())
      .post(`/api/imports/${jobId}/apply`)
      .set('Authorization', `Bearer ${token}`)
      .send({ accept_all_price_jumps: true, accept_all_price_losses: true })
      .expect(202);

  const addPart = (sku: string, brandId: number | null) =>
    inTenant(() =>
      tenantPrisma.catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku,
          name: sku,
          brand_id: brandId,
          cost_price: 10,
          retail_price: 20,
        },
      }),
    );

  const parts = (prefix: string) =>
    inTenant(async () => {
      const items = await tenantPrisma.catalogItem.findMany({
        where: { tenant_id: tenant.tenantId, sku: { contains: prefix } },
        include: { vendorArticles: true },
        orderBy: { sku: 'asc' },
      });
      return items.map((item) => ({
        sku: item.sku,
        brand: item.brand_id,
        cost: Number(item.cost_price),
        links: item.vendorArticles.map((link) => link.vendor_article_no),
      }));
    });

  it('WHEN brand B lists the number of a brand A part THEN A keeps its price and B gets its own part', async () => {
    await addPart('E1001', audiId);
    const rows = [row('E1001', 'BMW', '30,00')];

    const dryRun = await upload(rows, {
      create_new_catalog_items: true,
    }).expect(201);
    await apply(dryRun.body.id);

    await expect(parts('E1001')).resolves.toEqual([
      { sku: 'BMW-E1001', brand: bmwId, cost: 30, links: ['E1001'] },
      { sku: 'E1001', brand: audiId, cost: 10, links: [] },
    ]);
    const again = await upload(rows).expect(201);
    expect(again.body.totals).toMatchObject({ create: 0, error: 0 });
  });

  it('WHEN both brands are in one file THEN there is no duplicate and each keeps its link', async () => {
    const dryRun = await upload(
      [row('E2002', 'Audi', '11,00'), row('E2002', 'BMW', '22,00')],
      { create_new_catalog_items: true },
    ).expect(201);
    expect(dryRun.body.totals).toMatchObject({ create: 2, error: 0 });
    await apply(dryRun.body.id);

    await expect(parts('E2002')).resolves.toEqual([
      { sku: 'BMW-E2002', brand: bmwId, cost: 22, links: ['E2002'] },
      { sku: 'E2002', brand: audiId, cost: 11, links: ['E2002'] },
    ]);

    // Each brand's next list moves only its own part.
    const next = await upload([
      row('E2002', 'Audi', '12,00'),
      row('E2002', 'BMW', '23,00'),
    ]).expect(201);
    await apply(next.body.id);
    const costs = (await parts('E2002')).map((part) => part.cost);
    expect(costs).toEqual([23, 12]);
  });

  it('WHEN the supplier has several brands, no brand column and no choice THEN the import does not start', async () => {
    const mapping: Record<string, string> = { ...SUPPLIER_CSV_MAPPING };
    delete mapping.brand;
    const rows = [row('E3003', '', '5,00')];

    const refused = await upload(rows, {}, mapping).expect(400);
    expect(refused.body.code).toBe('IMPORT_FILE_BRAND_REQUIRED');

    const chosen = await upload(
      rows,
      { brand_id: bmwId, create_new_catalog_items: true },
      mapping,
    ).expect(201);
    expect(chosen.body.totals).toMatchObject({ create: 1, error: 0 });
  });

  it('WHEN a part has no brand THEN it changes only after the brand is confirmed', async () => {
    await addPart('E4004', null);
    const rows = [row('E4004', 'BMW', '15,00')];

    const unconfirmed = await upload(rows).expect(201);
    expect(unconfirmed.body.totals).toMatchObject({
      update: 0,
      skip: 1,
      brand_unconfirmed: 1,
    });

    const confirmed = await upload(rows, {
      confirm_unbranded_brand: true,
    }).expect(201);
    await apply(confirmed.body.id);

    await expect(parts('E4004')).resolves.toEqual([
      { sku: 'E4004', brand: bmwId, cost: 15, links: ['E4004'] },
    ]);
  });

  it('WHEN a confirmation at an unchanged price is undone THEN the supplier article is removed again', async () => {
    const item = await addPart('E6006', null);
    // The part already costs what the list says, so only brand and supplier article are written.
    const confirmed = await upload([row('E6006', 'BMW', '10,00')], {
      confirm_unbranded_brand: true,
    }).expect(201);
    await apply(confirmed.body.id);
    await expect(parts('E6006')).resolves.toEqual([
      { sku: item.sku, brand: bmwId, cost: 10, links: ['E6006'] },
    ]);

    const post = (path: string) =>
      request(app.getHttpServer())
        .post(`/api/imports/${confirmed.body.id}/${path}`)
        .set('Authorization', `Bearer ${token}`);
    const preview = await post('undo/preview').expect(200);
    expect(preview.body.counts).toMatchObject({ blocked: 0, conflicts: 0 });
    const undone = await post('undo').expect(200);
    expect(undone.body.status).toBe('UNDONE');

    await expect(parts('E6006')).resolves.toEqual([
      { sku: item.sku, brand: bmwId, cost: 10, links: [] },
    ]);
  });

  it('WHEN the migration runs over numbers that conflict THEN it lists them and keeps every row', async () => {
    const first = await addPart('E5005-A', audiId);
    const second = await addPart('E5005-B', audiId);
    await inTenant(() =>
      tenantPrisma.vendorArticle.createMany({
        data: [first, second].map((item, index) => ({
          tenant_id: tenant.tenantId,
          vendor_id: vendorId,
          catalog_item_id: item.id,
          vendor_article_no: index === 0 ? 'e5005' : 'E5005',
        })),
      }),
    );
    const client = new Client({
      connectionString: process.env.DATABASE_URL,
    });
    const warnings: string[] = [];
    client.on('notice', (notice) => warnings.push(notice.message ?? ''));
    await client.connect();
    try {
      await client.query(CONFLICT_LISTING);
    } finally {
      await client.end();
    }

    const own = warnings.filter((message) => message.includes(tenant.tenantId));
    expect(own).toHaveLength(1);
    expect(own[0]).toContain('e5005 -> E5005-A');
    expect(own[0]).toContain('E5005 -> E5005-B');
    await expect(
      inTenant(() =>
        tenantPrisma.vendorArticle.count({
          where: {
            tenant_id: tenant.tenantId,
            vendor_article_no: { equals: 'e5005', mode: 'insensitive' },
          },
        }),
      ),
    ).resolves.toBe(2);
  });
});
