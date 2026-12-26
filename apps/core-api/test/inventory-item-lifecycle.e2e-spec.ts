import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  LocationType,
  TenantMemberRole,
} from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
  createTenantAwarePrisma,
  resolveTestMainSiteId,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Inventory item deactivate and delete (AUT-3143, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let testTenant: Awaited<ReturnType<typeof createTestTenant>>;
  let tenantId: string;
  let token: string;
  let itemId: string;
  let vendorId: string;
  let binId: string;

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    testTenant = await createTestTenant(prisma, 'inventory-lifecycle');
    tenantId = testTenant.tenantId;
    token = createTestAuthToken(app.get(AuthService), testTenant);
    const db = createTenantAwarePrisma(prisma, tenantId);
    const siteId = await resolveTestMainSiteId(prisma, tenantId);
    const item = await db.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: 'OLD-4711',
        name: 'Discontinued filter',
        retail_price: 10,
      },
    });
    itemId = item.id;
    const vendor = await db.vendor.create({
      data: { tenant_id: tenantId, name: 'Vendor' },
    });
    vendorId = vendor.id;
    const bin = await db.storageLocation.create({
      data: {
        tenant_id: tenantId,
        code: 'BIN-3143',
        name: 'Bin',
        type: LocationType.bin,
        site_id: siteId,
      },
    });
    binId = bin.id;
  });

  afterEach(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(prisma, tenantId);
      tenantId = '';
    }
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const http = () => request(app.getHttpServer());
  const get = (path: string) =>
    http().get(path).set('Authorization', `Bearer ${token}`);
  const post = (path: string, body: object = {}) =>
    http().post(path).set('Authorization', `Bearer ${token}`).send(body);
  const remove = (path: string) =>
    http().delete(path).set('Authorization', `Bearer ${token}`);

  const listedSkus = async (query = '') => {
    const res = await get(`/api/inventory?search=OLD-4711${query}`).expect(200);
    return (res.body.data as { sku: string }[]).map((row) => row.sku);
  };
  const searchedParts = async () => {
    const res = await get('/api/search?q=OLD-4711&types=part').expect(200);
    return JSON.stringify(res.body);
  };
  const bookStock = (quantity: number) =>
    post(`/api/inventory/${itemId}/receive`, {
      locationId: binId,
      quantity,
    }).expect(204);
  const order = () =>
    post('/api/purchase-orders', {
      vendorId,
      items: [{ catalogItemId: itemId, quantity: 1 }],
    });

  it('WHEN a part without stock is deactivated THEN list and search drop it until it is reactivated', async () => {
    await post(`/api/inventory/${itemId}/deactivate`).expect(204);

    expect(await listedSkus()).toEqual([]);
    expect(await searchedParts()).not.toContain('OLD-4711');
    expect(await listedSkus('&includeInactive=true')).toEqual(['OLD-4711']);
    const lookup = await get('/api/inventory/sku-lookup/old-4711').expect(200);
    expect(lookup.body).toMatchObject({ itemId, inactive: true });

    await post(`/api/inventory/${itemId}/reactivate`).expect(204);
    expect(await listedSkus()).toEqual(['OLD-4711']);
    expect(await searchedParts()).toContain('OLD-4711');
  });

  it('WHEN a part with stock is deactivated THEN it stays listed as discontinued and cannot be ordered', async () => {
    await bookStock(3);
    await post(`/api/inventory/${itemId}/deactivate`).expect(204);

    const res = await get('/api/inventory?search=OLD-4711').expect(200);
    expect(res.body.data).toMatchObject([
      { sku: 'OLD-4711', inactive: true, quantity_available: 3 },
    ]);
    const refused = await order().expect(409);
    expect(refused.body.code).toBe('CATALOG_ITEM_INACTIVE');
  });

  it('WHEN stock and an open order exist THEN the confirmation data names them', async () => {
    await bookStock(2);
    await order().expect(201);

    const res = await get(`/api/inventory/${itemId}/lifecycle`).expect(200);

    expect(res.body).toEqual({
      inactive: false,
      stock: 2,
      reserved: 0,
      openOrders: 1,
      openOrderQuantity: 1,
    });
  });

  it('WHEN an unused part is deleted THEN it is gone and audited', async () => {
    await remove(`/api/inventory/${itemId}`).expect(204);

    await get(`/api/inventory/${itemId}`).expect(404);
    const audit = await createTenantAwarePrisma(
      prisma,
      tenantId,
    ).auditLog.findFirst({
      where: { tenant_id: tenantId, entity_id: itemId, action: 'DELETE' },
    });
    expect(audit).not.toBeNull();
  });

  it.each([
    ['a purchase order line', async () => void (await order().expect(201))],
    ['a stock booking', async () => void (await bookStock(1))],
  ])(
    'WHEN a part with %s is deleted THEN it is refused with CATALOG_ITEM_IN_USE',
    async (_case, use) => {
      await use();

      const res = await remove(`/api/inventory/${itemId}`).expect(409);

      expect(res.body.code).toBe('CATALOG_ITEM_IN_USE');
      await get(`/api/inventory/${itemId}`).expect(200);
    },
  );

  it('WHEN another tenant addresses the part THEN nothing is read or changed', async () => {
    const foreign = await createTestTenant(prisma, 'inventory-lifecycle-other');
    try {
      const other = createTestAuthToken(app.get(AuthService), foreign);
      const as = `Bearer ${other}`;
      const base = `/api/inventory/${itemId}`;
      await http().get(`${base}/lifecycle`).set('Authorization', as).expect(404);
      await http()
        .post(`${base}/deactivate`)
        .set('Authorization', as)
        .expect(404);
      await http().delete(base).set('Authorization', as).expect(404);

      expect(await listedSkus()).toEqual(['OLD-4711']);
    } finally {
      await cleanupTestTenantGraph(prisma, foreign.tenantId);
    }
  });

  it.each<TenantMemberRole>(['SALES', 'ACCOUNTING', 'TECH'])(
    'WHEN role %s calls deactivate, reactivate or delete THEN it gets 403',
    async (role) => {
      await runWithTenantContext(tenantId, async () => {
        await prisma.tenantMember.updateMany({
          where: { tenant_id: tenantId },
          data: { role },
        });
      });
      const as = `Bearer ${createTestAuthToken(
        app.get(AuthService),
        { ...testTenant, role },
        { role },
      )}`;
      const base = `/api/inventory/${itemId}`;

      await http().get(`${base}/lifecycle`).set('Authorization', as).expect(403);
      await http()
        .post(`${base}/deactivate`)
        .set('Authorization', as)
        .expect(403);
      await http()
        .post(`${base}/reactivate`)
        .set('Authorization', as)
        .expect(403);
      await http().delete(base).set('Authorization', as).expect(403);
    },
  );
});
