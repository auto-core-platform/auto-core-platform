import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { serializeCsv } from '../src/import/csv-parse.util.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  FIXTURE_SUPPLIER_NAME,
  SUPPLIER_CSV_HEADERS,
  SUPPLIER_CSV_MAPPING,
} from './fixtures/supplier-price-list.fixture.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
} from './tenant-test-utils.js';

describe('Supplier price list: main supplier of a part (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let token: string;
  let mainVendorId: string;
  let otherVendorId: string;
  let makeId: number;
  let unclaimedMakeId: number;
  let run = 0;

  const inTenant = <T>(work: () => Promise<T>) =>
    runWithTenantContext(tenant.tenantId, work);

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'spl-main-supplier');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant);
    await inTenant(async () => {
      const tenantId = tenant.tenantId;
      await tenantPrisma.importSource.create({
        data: { tenant_id: tenantId, key: 'supplier', label: 'Supplier' },
      });
      const brand = (name: string) =>
        tenantPrisma.brand.create({
          data: {
            tenant_id: tenantId,
            name,
            normalized_name: name.toUpperCase(),
          },
        });
      makeId = (await brand('Testmarke')).id;
      unclaimedMakeId = (await brand('Freimarke')).id;
      const main = await tenantPrisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: FIXTURE_SUPPLIER_NAME,
          supportedBrands: { connect: [{ id: makeId }] },
        },
      });
      const other = await tenantPrisma.vendor.create({
        data: { tenant_id: tenantId, name: 'Zweitlieferant Test GmbH' },
      });
      mainVendorId = main.id;
      otherVendorId = other.id;
    });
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

  const post = (path: string) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token}`);

  async function createPart(brandId = makeId) {
    run += 1;
    const sku = `AUT4367-${run}`;
    const item = await inTenant(() =>
      tenantPrisma.catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku,
          name: sku,
          brand_id: brandId,
          cost_price: 10,
          retail_price: 15,
        },
      }),
    );
    return { id: item.id, sku };
  }

  async function dryRun(
    vendorId: string,
    sku: string,
    cost: string,
    options: Record<string, unknown> = {},
  ) {
    run += 1;
    const csv = serializeCsv(
      SUPPLIER_CSV_HEADERS,
      [[sku, '', 'Teil', '', cost, '', 'STK']],
      ';',
    );
    const res = await post('/api/imports')
      .field('entityType', 'SUPPLIER_PRICE_LIST')
      .field('sourceSystem', 'supplier')
      .field('mapping', JSON.stringify(SUPPLIER_CSV_MAPPING))
      .field('options', JSON.stringify({ vendor_id: vendorId, ...options }))
      .attach('file', Buffer.from(csv, 'utf8'), `list-${run}.csv`)
      .expect(201);
    return res.body as { id: string; totals: Record<string, number> };
  }

  async function applyList(
    vendorId: string,
    sku: string,
    cost: string,
    options: Record<string, unknown> = {},
  ) {
    const job = await dryRun(vendorId, sku, cost, options);
    const applied = await post(`/api/imports/${job.id}/apply`)
      .send({ accept_all_price_jumps: true, accept_all_price_losses: true })
      .expect(202);
    expect(applied.body.status).toBe('APPLIED');
    return job;
  }

  const partCost = (id: string) =>
    inTenant(async () => {
      const item = await tenantPrisma.catalogItem.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId, id },
      });
      return Number(item.cost_price);
    });

  const supplierCost = (vendorId: string, catalogItemId: string) =>
    inTenant(async () => {
      const article = await tenantPrisma.vendorArticle.findFirst({
        where: {
          tenant_id: tenant.tenantId,
          vendor_id: vendorId,
          catalog_item_id: catalogItemId,
        },
      });
      return article ? Number(article.last_cost) : null;
    });

  async function undo(jobId: string) {
    const preview = await post(`/api/imports/${jobId}/undo/preview`).expect(
      200,
    );
    expect(preview.body.counts).toMatchObject({ blocked: 0, conflicts: 0 });
    const res = await post(`/api/imports/${jobId}/undo`).expect(200);
    expect(res.body.status).toBe('UNDONE');
  }

  it.each([
    ['main supplier first', ['main', 'other'] as const],
    ['other supplier first', ['other', 'main'] as const],
  ])(
    'WHEN two suppliers import one part, %s, THEN the part keeps the main supplier price and each article its own',
    async (_label, order) => {
      const part = await createPart();
      for (const who of order) {
        await applyList(
          who === 'main' ? mainVendorId : otherVendorId,
          part.sku,
          who === 'main' ? '11,00' : '12,00',
        );
      }

      expect(await partCost(part.id)).toBe(11);
      expect(await supplierCost(mainVendorId, part.id)).toBe(11);
      expect(await supplierCost(otherVendorId, part.id)).toBe(12);
    },
  );

  it('WHEN a list of another supplier is previewed THEN it counts as supplier offer only', async () => {
    const part = await createPart();

    const offer = await dryRun(otherVendorId, part.sku, '12,00');
    const price = await dryRun(mainVendorId, part.sku, '12,00');

    expect(offer.totals).toMatchObject({ update: 1, supplier_offer_only: 1 });
    expect(price.totals.update).toBe(1);
    expect(price.totals.supplier_offer_only).toBeUndefined();
  });

  it('WHEN the offer-only list is imported again THEN nothing is written', async () => {
    const part = await createPart();
    await applyList(otherVendorId, part.sku, '12,00');

    const again = await dryRun(otherVendorId, part.sku, '12,00');

    expect(again.totals).toMatchObject({ update: 0, skip: 1 });
  });

  it('WHEN an offer-only list is undone after the main list changed the part THEN only the supplier article is removed', async () => {
    const part = await createPart();
    const offer = await applyList(otherVendorId, part.sku, '12,00');
    await applyList(mainVendorId, part.sku, '11,00');

    await undo(offer.id);

    expect(await supplierCost(otherVendorId, part.id)).toBeNull();
    expect(await supplierCost(mainVendorId, part.id)).toBe(11);
    expect(await partCost(part.id)).toBe(11);
  });

  it('WHEN "also use as the part\'s price" is set and then undone THEN part price and supplier article come back', async () => {
    const part = await createPart();
    await applyList(otherVendorId, part.sku, '12,00');

    const forced = await applyList(otherVendorId, part.sku, '13,00', {
      use_as_part_price: true,
    });
    expect(await partCost(part.id)).toBe(13);
    expect(await supplierCost(otherVendorId, part.id)).toBe(13);

    await undo(forced.id);

    expect(await partCost(part.id)).toBe(10);
    expect(await supplierCost(otherVendorId, part.id)).toBe(12);
  });

  it('WHEN no supplier carries the make of the part THEN the list still sets its price', async () => {
    const part = await createPart(unclaimedMakeId);

    await applyList(otherVendorId, part.sku, '12,00');

    expect(await partCost(part.id)).toBe(12);
  });
});
