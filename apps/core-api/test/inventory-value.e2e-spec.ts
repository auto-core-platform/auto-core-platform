import type { INestApplication } from '@nestjs/common';
import { LocationType, type TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import type { InventoryValueReportDto } from '../src/inventory/dto/inventory-value.dto.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { addCalendarDays } from '../src/sales/helpers/invoice-number.helpers.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const DAY_MS = 86_400_000;

describe('Stock value at a Stichtag (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let admin: string;
  let siteId: string;
  let itemId: string;
  let binId: string;
  let today: string;

  const http = () => request(app.getHttpServer());
  const scoped = () => createTenantAwarePrisma(prisma, tenant.tenantId);

  const report = async (
    query: Record<string, string> = {},
    authorization = admin,
  ): Promise<InventoryValueReportDto> => {
    const res = await http()
      .get('/api/inventory-value')
      .query(query)
      .set('Authorization', authorization)
      .expect(200);
    return res.body as InventoryValueReportDto;
  };

  async function memberBearer(role: TenantMemberRole): Promise<string> {
    const bearer = await createMemberBearer(
      prisma,
      app.get(AuthService),
      tenant,
      role,
    );
    await runWithTenantContext(tenant.tenantId, async () => {
      const { id } = await prisma.user.findFirstOrThrow({
        where: {
          firebaseUid: `e2e-${role.toLowerCase()}-${tenant.tenantId}`,
        },
        select: { id: true },
      });
      await prisma.siteMembership.create({
        data: { tenant_id: tenant.tenantId, user_id: id, site_id: siteId },
      });
      await prisma.user.update({
        where: { id },
        data: { active_site_id: siteId },
      });
    });
    return bearer;
  }

  /** A receipt that was booked three days ago (the ledger is append only, so it is inserted with that time). */
  async function bookedThreeDaysAgo(quantity: number, unitCost: number) {
    const db = scoped();
    await db.inventoryTransaction.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        item_id: itemId,
        location_id: binId,
        quantity,
        type: 'PURCHASE_RECEIPT',
        cost_basis: unitCost,
        createdAt: new Date(Date.now() - 3 * DAY_MS),
      },
    });
    await db.inventoryStock.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        catalog_item_id: itemId,
        location_id: binId,
        quantity_on_hand: quantity,
      },
    });
    const { legal_entity_id } = await db.site.findFirstOrThrow({
      where: { id: siteId },
    });
    await db.inventoryValuation.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id,
        catalog_item_id: itemId,
        average_unit_cost: unitCost,
        valued_quantity: quantity,
      },
    });
  }

  const receiveNow = (quantity: number, unitCost: number) =>
    http()
      .post(`/api/inventory/${itemId}/receive`)
      .set('Authorization', admin)
      .send({ locationId: binId, quantity, unitCost })
      .expect(204);

  /** Stocktake dated `effectiveDate`, counted and posted now. */
  async function postCount(counted: number, effectiveDate: string) {
    const post = (path: string, body?: object) =>
      http()
        .post(`/api/inventory-counts${path}`)
        .set('Authorization', admin)
        .send(body);
    const created = await post('', { scope: 'SITE', effectiveDate }).expect(
      201,
    );
    const { id } = created.body as { id: string };
    const opened = await post(`/${id}/open`).expect(200);
    const [line] = (opened.body as { lines: { id: string }[] }).lines;
    await post(`/${id}/lines/${line.id}/entries`, {
      quantity: counted,
    }).expect(201);
    await post(`/${id}/complete`).expect(200);
    await post(`/${id}/post`).expect(200);
  }

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    today = viennaToday();
    tenant = await createTestTenant(prisma, 'inventory-value');
    admin = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const db = scoped();
    itemId = (
      await db.catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku: 'VALUE-001',
          name: 'Value filter',
          retail_price: 20,
          unit: 'pcs',
        },
      })
    ).id;
    const warehouse = await db.storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        code: 'WH-VAL',
        name: 'Warehouse',
        type: LocationType.warehouse,
        site_id: siteId,
      },
    });
    binId = (
      await db.storageLocation.create({
        data: {
          tenant_id: tenant.tenantId,
          code: 'BIN-VAL',
          name: 'Bin',
          type: LocationType.bin,
          site_id: siteId,
          parent_id: warehouse.id,
        },
      })
    ).id;
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  it('WHEN the Stichtag is today THEN the sum is valued quantity x average of inventory_valuations', async () => {
    await bookedThreeDaysAgo(10, 4);
    await receiveNow(10, 6);

    const body = await report();

    const pool = await scoped().inventoryValuation.findFirstOrThrow({
      where: { catalog_item_id: itemId },
    });
    expect(body.date).toBe(today);
    expect(body.totalValue).toBe(
      pool.valued_quantity.mul(pool.average_unit_cost!).toFixed(2),
    );
    expect(body.totalValue).toBe('100.00');
    expect(body.rows).toEqual([
      expect.objectContaining({
        sku: 'VALUE-001',
        quantity: '20',
        averageUnitCost: '5.0000',
        value: '100.00',
        stockQuantity: '20',
      }),
    ]);
    expect(body.lateCountDifferences).toBeNull();
  });

  it('WHEN the Stichtag is in the past THEN it is computed from the bookings up to that day', async () => {
    await bookedThreeDaysAgo(10, 4);
    await receiveNow(10, 6);

    const past = await report({ date: addCalendarDays(today, -1) });

    expect(past.totalValue).toBe('40.00');
    expect(past.rows[0]).toMatchObject({
      quantity: '10',
      averageUnitCost: '4.0000',
    });
  });

  it('WHEN a count dated before the Stichtag is posted later THEN its difference is a separate line with both sums and no booking changes', async () => {
    await bookedThreeDaysAgo(10, 4);
    const yesterday = addCalendarDays(today, -1);
    await postCount(8, yesterday);
    const before = await scoped().inventoryTransaction.findMany({
      orderBy: { seq: 'asc' },
    });

    const body = await report({ date: yesterday });

    expect(body.totalValue).toBe('40.00');
    expect(body.lateCountDifferences).toEqual({
      quantity: '-2',
      value: '-8.00',
      unvaluedCount: 0,
    });
    expect(body.totalValueWithLate).toBe('32.00');
    expect(
      await scoped().inventoryTransaction.findMany({
        orderBy: { seq: 'asc' },
      }),
    ).toEqual(before);
  });

  it('WHEN one site is chosen THEN the quantity is that site’s stock', async () => {
    await bookedThreeDaysAgo(10, 4);

    const body = await report({ siteId });

    expect(body.siteId).toBe(siteId);
    expect(body.totalValue).toBe('40.00');
  });

  it('WHEN there is no stock THEN the report is empty with a zero sum', async () => {
    const body = await report();

    expect(body.rows).toEqual([]);
    expect(body.totalValue).toBe('0.00');
  });

  it('WHEN the date is in the future or malformed THEN 400', async () => {
    const noSuchDay = `${today.slice(0, 4)}-02-30`;
    for (const date of [addCalendarDays(today, 1), noSuchDay]) {
      await http()
        .get('/api/inventory-value')
        .query({ date })
        .set('Authorization', admin)
        .expect(400);
    }
  });

  it('WHEN OWNER, ADMIN or ACCOUNTING asks THEN 200, WHEN SALES or TECH asks THEN 403', async () => {
    for (const role of ['OWNER', 'ACCOUNTING'] as const) {
      await report({}, await memberBearer(role));
    }
    await report();
    for (const role of ['SALES', 'TECH'] as const) {
      await http()
        .get('/api/inventory-value')
        .set('Authorization', await memberBearer(role))
        .expect(403);
    }
  });

  it('WHEN a legal entity or site of another tenant is asked THEN 404', async () => {
    const other = await createTestTenant(prisma, 'inventory-value-other');
    try {
      const otherSiteId = await resolveTestMainSiteId(prisma, other.tenantId);
      const { legal_entity_id } = await createTenantAwarePrisma(
        prisma,
        other.tenantId,
      ).site.findFirstOrThrow({ where: { id: otherSiteId } });

      for (const query of [
        { legalEntityId: legal_entity_id },
        { siteId: otherSiteId },
      ]) {
        await http()
          .get('/api/inventory-value')
          .query(query)
          .set('Authorization', admin)
          .expect(404);
      }
    } finally {
      await cleanupTestTenantGraph(prisma, other.tenantId);
    }
  });
});
