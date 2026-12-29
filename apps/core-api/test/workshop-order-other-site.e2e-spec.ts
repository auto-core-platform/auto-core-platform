import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { WorkshopOrderStatus } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SiteService } from '../src/site/site.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-4020: the 404 of an order names its site only within the caller's tenant and authorized sites. */
describe('GET /api/workshop/orders/:id at another site (AUT-4020)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let siteService: SiteService;

  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get<PrismaService>(PrismaService);
    authService = app.get<AuthService>(AuthService);
    siteService = app.get<SiteService>(SiteService);
  });

  beforeEach(async () => {
    tenantA = await createTestTenant(prisma, 'aut4020-ta');
    tenantB = await createTestTenant(prisma, 'aut4020-tb');
  });

  afterEach(async () => {
    await cleanupTestTenantGraph(prisma, tenantA.tenantId).catch(
      () => undefined,
    );
    await cleanupTestTenantGraph(prisma, tenantB.tenantId).catch(
      () => undefined,
    );
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  /** A second site of the tenant; `member` grants it to the caller (tenant A's user). */
  async function createSite(
    tenantId: string,
    member: boolean,
    code = 'WIEN',
    name = 'Wien',
  ) {
    const legalEntity = await createTenantAwarePrisma(
      prisma,
      tenantId,
    ).legalEntity.findFirstOrThrow({ where: { tenant_id: tenantId } });
    const site = await runWithTenantContext(tenantId, () =>
      siteService.createSite({
        legalEntityId: legalEntity.id,
        code,
        name,
      }),
    );
    if (member) {
      const user = await prisma.user.findFirstOrThrow({
        where: { email: tenantA.email },
      });
      await runWithTenantContext(tenantId, () =>
        siteService.addSiteMembership(site.id, { userId: user.id }),
      );
    }
    return site;
  }

  async function createVehicle(tenantId: string) {
    return createTenantAwarePrisma(prisma, tenantId).vehicle.create({
      data: { tenant_id: tenantId, make: 'Porsche', model: '911', year: 2020 },
    });
  }

  async function createOrder(
    tenantId: string,
    siteId: string,
    order: {
      vehicleId?: string;
      number?: string;
      status?: WorkshopOrderStatus;
    } = {},
  ) {
    return createTenantAwarePrisma(prisma, tenantId).workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        vehicle_id: order.vehicleId ?? (await createVehicle(tenantId)).id,
        order_number: order.number ?? 'WO-4020-0001',
        status: order.status,
      },
    });
  }

  function read(orderId: string) {
    return request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}`)
      .set(
        'Authorization',
        `Bearer ${createTestAuthToken(authService, tenantA)}`,
      );
  }

  it('names the site of an order at another authorized site', async () => {
    const wien = await createSite(tenantA.tenantId, true);
    const order = await createOrder(tenantA.tenantId, wien.id);

    const res = await read(order.id).expect(404);

    expect(res.body).toMatchObject({
      code: 'WORKSHOP_ORDER_AT_OTHER_SITE',
      siteId: wien.id,
      siteName: 'Wien',
    });
  });

  it('is a plain "not found" for a site without membership', async () => {
    const wien = await createSite(tenantA.tenantId, false);
    const order = await createOrder(tenantA.tenantId, wien.id);

    const res = await read(order.id).expect(404);

    expect(res.body.code).not.toBe('WORKSHOP_ORDER_AT_OTHER_SITE');
    expect(JSON.stringify(res.body)).not.toContain('Wien');
  });

  it('is a plain "not found" for an order of another tenant', async () => {
    const foreign = await createSite(tenantB.tenantId, false);
    const order = await createOrder(tenantB.tenantId, foreign.id);

    const res = await read(order.id).expect(404);

    expect(res.body.code).not.toBe('WORKSHOP_ORDER_AT_OTHER_SITE');
    expect(JSON.stringify(res.body)).not.toContain('Wien');
  });

  function readOpen(vehicleId: string) {
    return request(app.getHttpServer())
      .get('/api/workshop/orders/vehicle-open')
      .query({ vehicleId })
      .set(
        'Authorization',
        `Bearer ${createTestAuthToken(authService, tenantA)}`,
      );
  }

  async function activeSite(tenantId: string) {
    return createTenantAwarePrisma(prisma, tenantId).site.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
  }

  it('AUT-4029: lists the open, unbilled and other-site orders of a vehicle', async () => {
    const tenantId = tenantA.tenantId;
    const active = await activeSite(tenantId);
    const wien = await createSite(tenantId, true);
    const linz = await createSite(tenantId, false, 'LINZ', 'Linz');
    const vehicle = await createVehicle(tenantId);
    const rows: [string, string, WorkshopOrderStatus][] = [
      [active.id, 'WO-4029-0001', WorkshopOrderStatus.INTAKE],
      [active.id, 'WO-4029-0002', WorkshopOrderStatus.COMPLETED],
      [active.id, 'WO-4029-0003', WorkshopOrderStatus.INVOICED],
      [active.id, 'WO-4029-0004', WorkshopOrderStatus.CANCELLED],
      [wien.id, 'WO-4029-0005', WorkshopOrderStatus.IN_PROGRESS],
      [linz.id, 'WO-4029-0006', WorkshopOrderStatus.INTAKE],
    ];
    for (const [siteId, number, status] of rows) {
      await createOrder(tenantId, siteId, {
        vehicleId: vehicle.id,
        number,
        status,
      });
    }

    const res = await readOpen(vehicle.id).expect(200);

    const { orders } = res.body as {
      orders: {
        orderNumber: string;
        status: string;
        siteName: string;
        activeSite: boolean;
      }[];
    };
    expect(
      orders
        .map((o) => [o.orderNumber, o.status, o.siteName, o.activeSite])
        .sort(),
    ).toEqual([
      ['WO-4029-0001', 'INTAKE', active.name, true],
      ['WO-4029-0002', 'COMPLETED', active.name, true],
      ['WO-4029-0005', 'IN_PROGRESS', 'Wien', false],
    ]);
  });

  it('AUT-4029: lists nothing for the vehicle of another tenant', async () => {
    const site = await activeSite(tenantB.tenantId);
    const order = await createOrder(tenantB.tenantId, site.id);

    const res = await readOpen(order.vehicle_id).expect(200);

    expect(res.body).toEqual({ orders: [] });
  });
});
