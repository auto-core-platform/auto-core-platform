import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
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
  async function createSite(tenantId: string, member: boolean) {
    const legalEntity = await createTenantAwarePrisma(
      prisma,
      tenantId,
    ).legalEntity.findFirstOrThrow({ where: { tenant_id: tenantId } });
    const site = await runWithTenantContext(tenantId, () =>
      siteService.createSite({
        legalEntityId: legalEntity.id,
        code: 'WIEN',
        name: 'Wien',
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

  async function createOrder(tenantId: string, siteId: string) {
    const db = createTenantAwarePrisma(prisma, tenantId);
    const vehicle = await db.vehicle.create({
      data: { tenant_id: tenantId, make: 'Porsche', model: '911', year: 2020 },
    });
    return db.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        vehicle_id: vehicle.id,
        order_number: 'WO-4020-0001',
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
});
