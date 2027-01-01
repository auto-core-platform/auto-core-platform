import { INestApplication } from '@nestjs/common';
import { LocationType, Prisma, PurchaseOrderStatus } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  mintListScopeContext,
  scopedListRequest,
} from './helpers/list-scope-context.js';
import {
  cleanupTestTenantGraph,
  createSiteMemberBearer,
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
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let tenantId: string;
  let otherTenantId: string;
  let otherToken: string;
  let siteId: string;
  let binId: string;
  let vendorId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get<PrismaService>(PrismaService);
    tenant = await createTestTenant(basePrisma);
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

  const api = (auth = token) => {
    const scope = { Authorization: `Bearer ${auth}` };
    return {
      get: (url: string) => request(app.getHttpServer()).get(url).set(scope),
      post: (url: string, body: object) =>
        request(app.getHttpServer()).post(url).set(scope).send(body),
      patch: (url: string, body: object) =>
        request(app.getHttpServer()).patch(url).set(scope).send(body),
    };
  };

  /** Switches the user's active site, as the site switcher of the app does. */
  const activate = (site: string) =>
    api().patch('/api/me/active-site', { siteId: site }).expect(200);

  /** Another site of the tenant; the test admin works there unless told otherwise. */
  const createBranch = async (code: string, name: string, member = true) => {
    const main = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId, id: siteId },
    });
    const branch = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: main.legal_entity_id,
        code,
        name,
        is_active: true,
      },
    });
    if (member) {
      const admin = await prisma.tenantMember.findFirstOrThrow({
        where: { tenant_id: tenantId, role: 'ADMIN' },
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: admin.user_id,
          site_id: branch.id,
        },
      });
    }
    return branch;
  };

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

  it('keeps values and supply of another site of the same tenant apart', async () => {
    const branch = await createBranch('BRANCH-2', 'Branch 2');
    const branchBin = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: branch.id,
        code: 'RF-B1',
        name: 'Branch bin',
        type: LocationType.bin,
      },
    });
    const id = await createItem('RF-SITE', {}, 1);
    const branchOnly = await createItem('RF-BRANCH-ONLY', {});
    // The branch rows come first, so a query without the site filter meets them first.
    await prisma.catalogItemStockLevel.createMany({
      data: [id, branchOnly].map((catalogItemId) => ({
        tenant_id: tenantId,
        site_id: branch.id,
        catalog_item_id: catalogItemId,
        min_quantity: 20,
        refill_to: 50,
      })),
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        site_id: branch.id,
        catalog_item_id: id,
        location_id: branchBin.id,
        quantity_on_hand: new Prisma.Decimal(2),
      },
    });
    await activate(branch.id);
    // At the branch: 3 on a sent order and 2 on a draft.
    for (const [quantity, status] of [
      [3, PurchaseOrderStatus.SENT],
      [2, PurchaseOrderStatus.DRAFT],
    ] as const) {
      const order = await api()
        .post('/api/purchase-orders', {
          vendorId,
          items: [{ catalogItemId: id, quantity }],
        })
        .expect(201);
      await prisma.purchaseOrder.updateMany({
        where: { tenant_id: tenantId, id: order.body.id as string },
        data: { status },
      });
    }
    await activate(siteId);
    await api()
      .patch(`/api/inventory/${id}`, {
        sku: 'RF-SITE',
        name: 'Part RF-SITE',
        cost_price: 4,
        retail_price: 10,
        min_stock: 4,
        refill_to: 10,
      })
      .expect(200);

    const item = await api().get(`/api/inventory/${id}`).expect(200);
    expect(item.body).toMatchObject({ min_stock: 4, refill_to: 10 });
    expect(await belowMinSkus()).toEqual(['RF-SHORT', 'RF-SITE']);
    expect(await proposals()).toEqual([
      expect.objectContaining({
        sku: 'RF-SITE',
        available: 1,
        onOrder: 0,
        minStock: 4,
        quantity: 9,
      }),
    ]);

    await activate(branch.id);
    const atBranch = await api().get('/api/parts-replenishment').expect(200);
    expect(atBranch.body).toEqual([
      expect.objectContaining({ sku: 'RF-BRANCH-ONLY', quantity: 50 }),
      expect.objectContaining({
        sku: 'RF-SITE',
        available: 2,
        onOrder: 5,
        minStock: 20,
        quantity: 43,
      }),
    ]);
    await activate(siteId);

    // The parts list itself pages by cursor and counts separately.
    const context = await mintListScopeContext(app, token);
    const page = await scopedListRequest(
      app,
      '/api/inventory?belowMin=true&pagination=cursor&limit=50',
      `Bearer ${token}`,
      context.scopeContext,
    ).expect(200);
    expect(
      (page.body.data as { sku: string }[]).map((row) => row.sku).sort(),
    ).toEqual(['RF-SHORT', 'RF-SITE']);
    const count = await scopedListRequest(
      app,
      '/api/inventory/capped-count?belowMin=true',
      `Bearer ${token}`,
      context.scopeContext,
    ).expect(200);
    expect(count.body).toMatchObject({ count: 2, isCapped: false });
  });

  it('shows another tenant neither the values nor the proposals', async () => {
    expect(await belowMinSkus(otherToken)).toEqual([]);
    expect(await proposals(otherToken)).toEqual([]);
  });

  describe('bulk change (AUT-4903)', () => {
    const BULK_URL = '/api/inventory/stock-levels/bulk';

    it('changes 200 parts at one site and leaves the other site alone', async () => {
      const branch = await createBranch('BRANCH-3', 'Branch 3');
      const closed = await createBranch('BRANCH-4', 'Branch 4', false);
      await prisma.catalogItem.createMany({
        data: Array.from({ length: 200 }, (_, index) => ({
          tenant_id: tenantId,
          sku: `RF-BULK-${index}`,
          name: `Bulk part ${index}`,
          cost_price: 4,
          retail_price: 10,
        })),
      });
      const parts = await prisma.catalogItem.findMany({
        where: { tenant_id: tenantId, sku: { startsWith: 'RF-BULK-' } },
        select: { id: true },
      });
      const itemIds = parts.map((part) => part.id);
      await prisma.catalogItemStockLevel.createMany({
        data: itemIds.map((id) => ({
          tenant_id: tenantId,
          site_id: branch.id,
          catalog_item_id: id,
          min_quantity: 20,
          refill_to: 50,
        })),
      });
      const levelsAt = (site: string) =>
        prisma.catalogItemStockLevel.findMany({
          where: {
            tenant_id: tenantId,
            site_id: site,
            catalog_item_id: { in: itemIds },
          },
          orderBy: { id: 'asc' },
        });
      const branchBefore = await levelsAt(branch.id);
      expect(branchBefore).toHaveLength(200);
      const body = { siteId, itemIds, min_stock: 4, refill_to: 10 };
      const counts = {
        created: 200,
        changed: 0,
        removed: 0,
        unchanged: 0,
        failed: [],
      };

      const preview = await api()
        .post(BULK_URL, { ...body, dryRun: true })
        .expect(200);
      expect(preview.body).toEqual({ applied: false, ...counts });
      expect(await levelsAt(siteId)).toEqual([]);

      // No access to the site, then no right to change parts.
      const refused = await api()
        .post(BULK_URL, { ...body, siteId: closed.id })
        .expect(422);
      expect(refused.body.code).toBe('ACTIVE_SITE_REQUIRED');
      const sales = await createSiteMemberBearer(
        basePrisma,
        app.get(AuthService),
        tenant,
        'SALES',
        siteId,
      );
      await api(sales.replace('Bearer ', '')).post(BULK_URL, body).expect(403);
      expect(await levelsAt(siteId)).toEqual([]);
      expect(await levelsAt(closed.id)).toEqual([]);

      const applied = await api().post(BULK_URL, body).expect(200);
      expect(applied.body).toEqual({ applied: true, ...counts });
      const levels = await levelsAt(siteId);
      expect(levels).toHaveLength(200);
      expect(
        levels.every(
          (level) =>
            Number(level.min_quantity) === 4 && Number(level.refill_to) === 10,
        ),
      ).toBe(true);
      expect(await levelsAt(branch.id)).toEqual(branchBefore);

      const audits = await prisma.auditLog.findMany({
        where: {
          tenant_id: tenantId,
          entity_type: 'CATALOG_ITEM',
          entity_id: { in: itemIds },
        },
        select: { entity_id: true, before: true, after: true },
      });
      expect(new Set(audits.map((audit) => audit.entity_id)).size).toBe(200);
      expect(audits).toHaveLength(200);
      expect(audits[0]).toMatchObject({
        before: { site_id: siteId, min_stock: null, refill_to: null },
        after: { site_id: siteId, min_stock: 4, refill_to: 10 },
      });

      const repeated = await api().post(BULK_URL, body).expect(200);
      expect(repeated.body).toMatchObject({ created: 0, unchanged: 200 });
    });

    it('refuses a part page opened before the bulk change and keeps the bulk values', async () => {
      const id = await createItem('RF-STALE', { min_stock: 1, refill_to: 2 });
      const read = async () =>
        (await api().get(`/api/inventory/${id}`).expect(200)).body as {
          revision: number;
          min_stock?: number | null;
          refill_to?: number | null;
        };
      const { revision } = await read();

      await api()
        .post(BULK_URL, { siteId, itemIds: [id], min_stock: 4, refill_to: 10 })
        .expect(200);
      const refused = await api()
        .patch(`/api/inventory/${id}`, {
          sku: 'RF-STALE',
          name: 'Part RF-STALE',
          cost_price: 4,
          retail_price: 10,
          min_stock: 1,
          refill_to: 3,
          revision,
        })
        .expect(409);

      expect(refused.body.code).toBe('CATALOG_ITEM_CHANGED');
      expect(await read()).toMatchObject({ min_stock: 4, refill_to: 10 });
    });
  });
});
