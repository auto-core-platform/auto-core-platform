import { INestApplication } from '@nestjs/common';
import { LocationType, Prisma } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Proposal = {
  sku: string;
  available: number;
  onOrder: number;
  quantity: number;
};

describe('Minimum stock and refill proposals (e2e, AUT-3142)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let token: string;
  let tenantId: string;
  let otherTenantId: string;
  let otherToken: string;
  let siteId: string;
  let binId: string;
  let vendorId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get<PrismaService>(PrismaService);
    const tenant = await createTestTenant(basePrisma);
    tenantId = tenant.tenantId;
    token = createTestAuthToken(app.get(AuthService), tenant);
    const other = await createTestTenant(basePrisma);
    otherTenantId = other.tenantId;
    otherToken = createTestAuthToken(app.get(AuthService), other);
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const bin = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: 'RF-01',
        name: 'Refill bin',
        type: LocationType.bin,
      },
    });
    binId = bin.id;
    const vendor = await prisma.vendor.create({
      data: { tenant_id: tenantId, name: 'Refill Vendor' },
    });
    vendorId = vendor.id;
  });

  afterAll(async () => {
    await Promise.all(
      [tenantId, otherTenantId]
        .filter(Boolean)
        .map((id) => cleanupTestTenantGraph(basePrisma, id)),
    );
    await teardownTestApp(app, basePrisma);
  });

  const api = (auth = token) => ({
    get: (url: string) =>
      request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${auth}`),
    post: (url: string, body: object) =>
      request(app.getHttpServer())
        .post(url)
        .set('Authorization', `Bearer ${auth}`)
        .send(body),
    patch: (url: string, body: object) =>
      request(app.getHttpServer())
        .patch(url)
        .set('Authorization', `Bearer ${auth}`)
        .send(body),
  });

  const createItem = async (sku: string, levels: object, onHand = 0) => {
    const res = await api()
      .post('/api/inventory', {
        sku,
        name: `Part ${sku}`,
        cost_price: 4,
        retail_price: 10,
        ...levels,
      })
      .expect(201);
    const id = res.body.id as string;
    if (onHand > 0) {
      await prisma.inventoryStock.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          catalog_item_id: id,
          location_id: binId,
          quantity_on_hand: new Prisma.Decimal(onHand),
        },
      });
    }
    return id;
  };

  const belowMinSkus = async (auth = token) => {
    const res = await api(auth)
      .get('/api/inventory?belowMin=true&pageSize=50')
      .expect(200);
    return (res.body.data as { sku: string }[]).map((row) => row.sku).sort();
  };

  const proposals = async (auth = token) =>
    (await api(auth).get('/api/parts-replenishment').expect(200))
      .body as Proposal[];

  it('stores, returns, changes and clears the values at the active site', async () => {
    const id = await createItem('RF-EDIT', { min_stock: 4, refill_to: 10 });
    const read = async () =>
      (await api().get(`/api/inventory/${id}`).expect(200)).body as {
        min_stock?: number | null;
        refill_to?: number | null;
      };
    expect(await read()).toMatchObject({ min_stock: 4, refill_to: 10 });

    const body = {
      sku: 'RF-EDIT',
      name: 'Part RF-EDIT',
      cost_price: 4,
      retail_price: 10,
    };
    await api()
      .patch(`/api/inventory/${id}`, { ...body, min_stock: 6 })
      .expect(200);
    expect(await read()).toMatchObject({ min_stock: 6, refill_to: 10 });

    const refused = await api()
      .patch(`/api/inventory/${id}`, { ...body, min_stock: 20 })
      .expect(400);
    expect(refused.body.code).toBe('INVENTORY_STOCK_LEVEL_INVALID');

    await api()
      .patch(`/api/inventory/${id}`, { ...body, min_stock: null })
      .expect(200);
    expect((await read()).min_stock ?? null).toBeNull();
    expect(
      await prisma.catalogItemStockLevel.count({
        where: { tenant_id: tenantId, catalog_item_id: id },
      }),
    ).toBe(0);
  });

  it('filters the list by "below minimum" and proposes the missing quantity', async () => {
    // Available 1 of minimum 4 (3 on hand, 2 reserved): propose up to 10.
    const short = await createItem(
      'RF-SHORT',
      { min_stock: 4, refill_to: 10 },
      3,
    );
    await prisma.inventoryStock.updateMany({
      where: { tenant_id: tenantId, catalog_item_id: short },
      data: { quantity_reserved: new Prisma.Decimal(2) },
    });
    await createItem('RF-ENOUGH', { min_stock: 2 }, 5);
    await createItem('RF-NO-LIMIT', {}, 0);

    expect(await belowMinSkus()).toEqual(['RF-SHORT']);
    expect(await proposals()).toEqual([
      expect.objectContaining({
        sku: 'RF-SHORT',
        available: 1,
        onOrder: 0,
        quantity: 9,
      }),
    ]);
  });

  it('counts an order placed from a proposal, so the part is not proposed twice', async () => {
    const [line] = (await proposals()) as (Proposal & {
      catalogItemId: string;
    })[];
    await api()
      .post('/api/purchase-orders', {
        vendorId,
        items: [{ catalogItemId: line.catalogItemId, quantity: line.quantity }],
      })
      .expect(201);

    expect(await proposals()).toEqual([]);
    // The part is still physically below its minimum until the goods arrive.
    expect(await belowMinSkus()).toEqual(['RF-SHORT']);
  });

  it('shows another tenant neither the values nor the proposals', async () => {
    expect(await belowMinSkus(otherToken)).toEqual([]);
    expect(await proposals(otherToken)).toEqual([]);
  });
});
