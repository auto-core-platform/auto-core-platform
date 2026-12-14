import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Workshop order move scope (e2e)', () => {
  let app: INestApplication;
  let authToken: string;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let customerId: string;
  let bayId: string;
  let orderId: string;
  let otherSiteBayId: string;
  let foreignBayId: string;
  let foreignTenantId: string;
  let foreignToken: string;
  let window: { scheduledStartAt: string; scheduledEndAt: string };

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const testTenant = await createTestTenant(
      basePrisma,
      'workshop-move-scope',
    );
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const stamp = Date.now();
    [customerId, bayId] = await Promise.all([
      prisma.customer
        .create({
          data: {
            tenant_id: tenantId,
            first_name: 'Move',
            last_name: 'Scope',
            address_street: 'Teststraße 1',
            address_zip: '1010',
            address_city: 'Wien',
            address_country: 'AT',
            email: `move-scope-${stamp}@test.com`,
            type: 'PRIVATE',
          },
        })
        .then((customer) => customer.id),
      prisma.bay
        .create({
          data: {
            tenant_id: tenantId,
            name: `Move scope bay ${stamp}`,
            is_active: true,
            sort_order: 1,
            site_id: siteId,
          },
        })
        .then((bay) => bay.id),
    ]);

    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Move scope',
        year: 2023,
        vin: `VIN-MOVE-SCOPE-${stamp}`,
      },
    });
    const start = new Date(stamp + 40 * 24 * 60 * 60 * 1000);
    window = {
      scheduledStartAt: start.toISOString(),
      scheduledEndAt: new Date(
        start.getTime() + 2 * 60 * 60 * 1000,
      ).toISOString(),
    };
    const created = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: vehicle.id,
        status: 'SCHEDULED',
        bayId,
        ...window,
      })
      .expect(201);
    orderId = created.body.id;

    const legalEntity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    const otherSite = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: legalEntity.id,
        code: `MV${stamp % 100000}`,
        name: 'Move other site',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    otherSiteBayId = (
      await prisma.bay.create({
        data: {
          tenant_id: tenantId,
          name: `Move other site bay ${stamp}`,
          is_active: true,
          sort_order: 4,
          site_id: otherSite.id,
        },
      })
    ).id;

    const foreign = await createTestTenant(basePrisma, 'workshop-move-foreign');
    foreignTenantId = foreign.tenantId;
    foreignToken = createTestAuthToken(app.get(AuthService), foreign);
    foreignBayId = (
      await createTenantAwarePrisma(basePrisma, foreignTenantId).bay.create({
        data: {
          tenant_id: foreignTenantId,
          name: `Move foreign bay ${stamp}`,
          is_active: true,
          sort_order: 1,
          site_id: await resolveTestMainSiteId(basePrisma, foreignTenantId),
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    if (foreignTenantId)
      await cleanupTestTenantGraph(basePrisma, foreignTenantId);
    await teardownTestApp(app, basePrisma);
  });

  const moveTo = (token: string, targetBayId: string) =>
    request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ bayId: targetBayId, ...window });

  it('hides the order from another tenant when it is moved (404) (AUT-1907)', async () => {
    await moveTo(foreignToken, foreignBayId).expect(404);
  });

  it('refuses a bay of another tenant as move target (404) (AUT-1907)', async () => {
    await moveTo(authToken, foreignBayId).expect(404);
  });

  it('refuses a bay of another site as move target (404) and leaves the order in its bay (AUT-1907)', async () => {
    await moveTo(authToken, otherSiteBayId).expect(404);
    const unchanged = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${orderId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(unchanged.body.bayId ?? unchanged.body.bay_id).toBe(bayId);
  });
});
