import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const DAY_MS = 86_400_000;

describe('Workshop planner appointment search (e2e, AUT-4142)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  const tenants: string[] = [];
  let adminToken: string;
  let accountingBearer: string;
  const ids: Record<string, string> = {};

  // The shown week starts tomorrow; the other appointments lie around it, relative to the run date.
  const from = new Date(Date.now() + DAY_MS);
  from.setUTCHours(0, 0, 0, 0);
  const to = new Date(from.getTime() + 7 * DAY_MS);
  const at = (days: number) =>
    new Date(from.getTime() + days * DAY_MS + 9 * 3_600_000);

  async function seed(tenantId: string, siteId: string, tag: string) {
    const prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Lena',
        last_name: 'Winkler',
        phone: '+43 664 1234567',
        phone_digits: '06641234567',
        type: 'PRIVATE',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customer.id,
        make: 'Opel',
        model: 'Astra',
        year: 2021,
        vin: `VIN-SEARCH-${tag}-${Date.now()}`,
      },
    });
    const bay = await prisma.bay.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        name: `Search Bay ${tag}`,
        is_active: true,
        sort_order: 1,
      },
    });
    return async (
      number: string,
      startsAt: Date,
      status: 'SCHEDULED' | 'COMPLETED' | 'CANCELLED' = 'SCHEDULED',
    ) => {
      const order = await prisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          order_number: `WO-${tag}-${number}`,
          customer_id: customer.id,
          vehicle_id: vehicle.id,
          bay_id: bay.id,
          odometer: 1000,
          fuel_level: 40,
          reported_issue: 'Bremsen quietschen',
          status,
          scheduled_start_at: startsAt,
          scheduled_end_at: new Date(startsAt.getTime() + 3_600_000),
        },
      });
      ids[`${tag}-${number}`] = order.id;
    };
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'planner-search');
    tenants.push(tenant.tenantId);
    adminToken = createTestAuthToken(app.get(AuthService), tenant);
    accountingBearer = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'ACCOUNTING',
    );
    const siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    const order = await seed(tenant.tenantId, siteId, 'MAIN');
    await order('SHOWN', at(1));
    await order('LATER', at(60));
    await order('DONE', at(-60), 'COMPLETED');
    await order('GONE', at(30), 'CANCELLED');

    const scoped = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const mainSite = await scoped.site.findFirstOrThrow({
      where: { id: siteId, tenant_id: tenant.tenantId },
      select: { legal_entity_id: true },
    });
    const secondSite = await scoped.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: mainSite.legal_entity_id,
        code: 'S2',
        name: 'Second site',
      },
    });
    const elsewhere = await seed(tenant.tenantId, secondSite.id, 'SITE');
    await elsewhere('LATER', at(60));

    const other = await createTestTenant(basePrisma, 'planner-search-other');
    tenants.push(other.tenantId);
    const foreign = await seed(
      other.tenantId,
      await resolveTestMainSiteId(basePrisma, other.tenantId),
      'OTHER',
    );
    await foreign('LATER', at(60));
  });

  afterAll(async () => {
    for (const tenantId of tenants) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app);
  });

  const search = (q: string, authorization = `Bearer ${adminToken}`) =>
    request(app.getHttpServer())
      .get('/api/workshop/planner/search')
      .query({ q, from: from.toISOString(), to: to.toISOString() })
      .set('Authorization', authorization);

  it.each(['Winkler', '0664 1234567', 'Astra', 'Bremsen'])(
    'WHEN searching "%s" THEN finds other weeks of the own tenant and site only',
    async (query) => {
      const response = await search(query).expect(200);

      expect(response.body.visibleOrderIds).toEqual([ids['MAIN-SHOWN']]);
      expect(response.body.hits).toEqual([
        expect.objectContaining({
          orderId: ids['MAIN-LATER'],
          customerName: 'Lena Winkler',
          vehicleName: 'Opel Astra',
          onPlanner: true,
        }),
        expect.objectContaining({
          orderId: ids['MAIN-DONE'],
          onPlanner: false,
        }),
      ]);
      expect(response.body.hasMore).toBe(false);
    },
  );

  it('WHEN nothing matches THEN both lists are empty', async () => {
    const response = await search('zzz-nobody').expect(200);
    expect(response.body).toEqual({
      visibleOrderIds: [],
      hits: [],
      hasMore: false,
    });
  });

  it('WHEN the query is one character THEN 400', async () => {
    await search('W').expect(400);
  });

  it('WHEN ACCOUNTING searches the planner THEN 403', async () => {
    await search('Winkler', accountingBearer).expect(403);
  });
});
