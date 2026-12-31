import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  purgeTestInventoryTransactions,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

describe('Supplier articles from receipts and by hand (e2e, AUT-3712)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let tenantId: string;
  let siteId: string;
  let vendorId: string;
  let authorization = '';
  let sequence = 0;
  const api = () => request(app.getHttpServer());
  const today = () => new Date().toISOString().slice(0, 10);

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut3712');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authorization = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    await purgeTestInventoryTransactions(basePrisma, tenantId);
    siteId = (await prisma.site.findFirstOrThrow({ where: { code: 'MAIN' } }))
      .id;
    const warehouse = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: 'WH-3712',
        name: 'Warehouse',
        type: 'warehouse',
      },
    });
    await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: 'WH-3712-GEN',
        name: 'General',
        type: 'bin',
        parent_id: warehouse.id,
      },
    });
    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: 'Counter wholesaler',
          email: 'counter@vendor.test',
          account_number: 'AUT3712',
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  const createPart = () => {
    sequence += 1;
    return prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `PAD-${sequence}`,
        name: 'Brake pad',
        cost_price: 8,
        retail_price: 20,
      },
    });
  };

  const daysAgo = (days: number) =>
    new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

  const receive = (
    catalogItemId: string,
    unitCost?: number,
    receivedOn = today(),
  ) =>
    api()
      .post('/api/purchase-orders/direct-receipt')
      .set('Authorization', authorization)
      .send({
        vendorId,
        receivedOn,
        deliveryNoteNumber: `LS-${(sequence += 1)}`,
        lines: [{ catalogItemId, quantity: 2, unitCost }],
      })
      .expect(201);

  const articles = async (catalogItemId: string) =>
    (
      await api()
        .get(`/api/vendors/${vendorId}/articles?catalogItemId=${catalogItemId}`)
        .set('Authorization', authorization)
        .expect(200)
    ).body as Array<Record<string, string | null>>;

  const assign = (body: Record<string, unknown>) =>
    api()
      .post(`/api/vendors/${vendorId}/articles`)
      .set('Authorization', authorization)
      .send(body);

  it('WHEN a receipt is booked THEN the supplier article carries the last price with its date', async () => {
    const part = await createPart();

    await receive(part.id, 12.5);
    const [first] = await articles(part.id);
    expect(first).toMatchObject({ vendor_article_no: '' });
    expect(Number(first.last_cost)).toBe(12.5);
    expect(first.last_cost_at).not.toBeNull();

    await receive(part.id, 13.25);
    const after = await articles(part.id);
    expect(after).toHaveLength(1);
    expect(Number(after[0].last_cost)).toBe(13.25);
  });

  it('WHEN sales reads the supplier articles THEN the last price is missing (S10)', async () => {
    const part = await createPart();
    await receive(part.id, 12.5);
    const sales = await createSiteMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'SALES',
      siteId,
    );

    const seen = await api()
      .get(`/api/vendors/${vendorId}/articles?catalogItemId=${part.id}`)
      .set('Authorization', sales)
      .expect(200);

    expect(seen.body).toHaveLength(1);
    expect(seen.body[0]).toHaveProperty('vendor_article_no');
    expect(seen.body[0]).not.toHaveProperty('last_cost');
    expect(seen.body[0]).not.toHaveProperty('last_cost_at');
    expect((await articles(part.id))[0]).toHaveProperty('last_cost');
  });

  it('WHEN a delivery is booked late THEN its date counts and a newer price stays', async () => {
    const part = await createPart();
    const earlier = daysAgo(8);

    await receive(part.id, 10, earlier);
    const [backdated] = await articles(part.id);
    expect(backdated.last_cost_at).toBe(`${earlier}T00:00:00.000Z`);

    await receive(part.id, 12, daysAgo(2));
    await receive(part.id, 11, daysAgo(5));

    const after = await articles(part.id);
    expect(after).toHaveLength(1);
    expect(Number(after[0].last_cost)).toBe(12);
    expect(after[0].last_cost_at).toBe(`${daysAgo(2)}T00:00:00.000Z`);
  });

  it('WHEN a receipt has only an estimated price THEN no supplier price is remembered', async () => {
    const part = await createPart();

    await receive(part.id);

    expect(await articles(part.id)).toEqual([]);
  });

  it('WHEN a supplier article is assigned, changed and removed THEN the list follows', async () => {
    const part = await createPart();

    const created = await assign({
      catalogItemId: part.id,
      vendorArticleNo: 'BP-1',
      lastCost: 12.5,
    }).expect(201);
    const conflict = await assign({
      catalogItemId: part.id,
      vendorArticleNo: 'bp-1',
    }).expect(409);
    expect(conflict.body.code).toBe('VENDOR_ARTICLE_EXISTS');

    const url = `/api/vendors/${vendorId}/articles/${created.body.id as string}`;
    await api()
      .patch(url)
      .set('Authorization', authorization)
      .send({ vendorArticleNo: 'BP-2', lastCost: 14 })
      .expect(200);
    const [changed] = await articles(part.id);
    expect(changed.vendor_article_no).toBe('BP-2');
    expect(Number(changed.last_cost)).toBe(14);

    await api().delete(url).set('Authorization', authorization).expect(204);
    expect(await articles(part.id)).toEqual([]);
    await api().delete(url).set('Authorization', authorization).expect(404);
  });

  it('WHEN the part belongs to another tenant THEN it cannot be assigned', async () => {
    const other = await createTestTenant(basePrisma, 'aut3712-other');
    try {
      const foreign = await createTenantAwarePrisma(
        basePrisma,
        other.tenantId,
      ).catalogItem.create({
        data: {
          tenant_id: other.tenantId,
          sku: 'FOREIGN',
          name: 'Foreign',
          cost_price: 1,
          retail_price: 2,
        },
      });

      await assign({ catalogItemId: foreign.id }).expect(404);
    } finally {
      await cleanupTestTenantGraph(basePrisma, other.tenantId);
    }
  });
});
