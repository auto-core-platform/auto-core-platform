import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-2077: POST /workshop/orders with `appointmentTypeId` (role matrix, tenant scope, task on the order). */
describe('Workshop order with appointment type (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let systemPrisma: SystemPrismaService;
  let prisma: PrismaService;
  let auth: AuthService;
  let tenantId: string;
  let siteId: string;
  let foreignTenantId: string;
  let adminToken: string;
  let salesToken: string;
  let demoToken: string;
  let customerId: string;
  let serviceTypeId: string;
  let inactiveTypeId: string;
  let foreignTypeId: string;
  let bayId: string;
  let demoGrantId: string | undefined;
  let demoAccessRequestId: string | undefined;
  let slot = 0;

  const api = () => request(app.getHttpServer());

  /** A free one-hour slot a week ahead, relative to now so the date never goes stale. */
  function nextSlot() {
    const start = new Date(Date.now() + 7 * 24 * 3600_000);
    start.setUTCHours(6 + slot * 2, 0, 0, 0);
    slot += 1;
    return {
      scheduledStartAt: start.toISOString(),
      scheduledEndAt: new Date(start.getTime() + 3600_000).toISOString(),
    };
  }

  /** A vehicle with a live order cannot be booked again, so every request gets its own vehicle. */
  async function orderBody(extra: Record<string, unknown>) {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        vin: `VIN-${randomUUID()}`,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        customer_id: customerId,
      },
    });
    return {
      customerId,
      vehicleId: vehicle.id,
      status: 'SCHEDULED',
      bayId,
      ...nextSlot(),
      ...extra,
    };
  }

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    systemPrisma = app.get(SystemPrismaService);
    auth = app.get(AuthService);

    const tenant = await createTestTenant(basePrisma, 'aut-2077');
    tenantId = tenant.tenantId;
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const foreign = await createTestTenant(basePrisma, 'aut-2077-foreign');
    foreignTenantId = foreign.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);

    await prisma.tenant.update({
      where: { id: tenantId },
      data: { online_booking_enabled: true },
    });
    adminToken = auth.createTestToken({
      sub: tenant.firebaseUid,
      email: tenant.email,
      tenantId,
      role: 'ADMIN',
    });

    const seedUser = async (role: TenantMemberRole) => {
      const uid = `appt-${role.toLowerCase()}-${tenantId}`;
      const user = await prisma.user.create({
        data: {
          firebaseUid: uid,
          email: `${role.toLowerCase()}-${tenantId}@test.local`,
          active_tenant_id: tenantId,
        },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: user.id,
        role,
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: user.id,
          site_id: siteId,
          is_active: true,
        },
      });
      await prisma.user.update({
        where: { id: user.id },
        data: { active_site_id: siteId },
      });
      return {
        user,
        token: auth.createTestToken({
          sub: uid,
          email: user.email,
          tenantId,
          role,
        }),
      };
    };
    salesToken = (await seedUser('SALES')).token;
    const demo = await seedUser('DEMO');
    demoToken = demo.token;
    const accessRequest = await systemPrisma.landingDemoAccessRequest.create({
      data: {
        email: demo.user.email,
        name: 'Demo Viewer',
        betrieb: 'Demo Corp',
        consent_recorded_at: new Date(),
      },
      select: { id: true },
    });
    demoAccessRequestId = accessRequest.id;
    demoGrantId = (
      await systemPrisma.landingDemoSignInGrant.create({
        data: {
          access_request_id: accessRequest.id,
          user_id: demo.user.id,
          expires_at: new Date(Date.now() + 60 * 60 * 1000),
        },
        select: { id: true },
      })
    ).id;

    customerId = (
      await prisma.customer.create({
        data: {
          address_street: 'Teststraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
          tenant_id: tenantId,
          first_name: 'Max',
          last_name: 'Mustermann',
          type: 'PRIVATE',
        },
      })
    ).id;
    bayId = (
      await prisma.bay.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          name: `Type Bay ${Date.now()}`,
          is_active: true,
          sort_order: 1,
        },
      })
    ).id;
    serviceTypeId = (
      await prisma.workshopAppointmentType.create({
        data: {
          tenant_id: tenantId,
          name: 'Service',
          default_duration_minutes: 120,
          is_online_bookable: true,
        },
      })
    ).id;
    inactiveTypeId = (
      await prisma.workshopAppointmentType.create({
        data: {
          tenant_id: tenantId,
          name: 'Alt',
          default_duration_minutes: 30,
          is_active: false,
        },
      })
    ).id;
    foreignTypeId = (
      await createTenantAwarePrisma(
        basePrisma,
        foreignTenantId,
      ).workshopAppointmentType.create({
        data: {
          tenant_id: foreignTenantId,
          name: 'Service',
          default_duration_minutes: 60,
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (demoGrantId) {
      await systemPrisma.landingDemoSignInGrant.deleteMany({
        where: { id: demoGrantId },
      });
    }
    if (demoAccessRequestId) {
      await systemPrisma.landingDemoAccessRequest.deleteMany({
        where: { id: demoAccessRequestId },
      });
    }
    if (basePrisma && tenantId)
      await cleanupTestTenantGraph(basePrisma, tenantId);
    if (basePrisma && foreignTenantId)
      await cleanupTestTenantGraph(basePrisma, foreignTenantId);
    if (app) await teardownTestApp(app);
  });

  it.each([
    ['ADMIN', () => adminToken],
    ['SALES', () => salesToken],
  ])('%s creates the order with the type task (tenant-scoped)', async (_role, token) => {
    const res = await api()
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${token()}`)
      .send(await orderBody({ appointmentTypeId: serviceTypeId }));
    expect(res.status).toBe(201);
    const tasks = await prisma.workshopTask.findMany({
      where: { workshop_order_id: res.body.id, tenant_id: tenantId },
    });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      title: 'Service',
      mechanic_notes: '120 min',
    });
  });

  it('DEMO without the appointment type right gets 403 and no order is created', async () => {
    const before = await prisma.workshopOrder.count();
    const res = await api()
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${demoToken}`)
      .send(await orderBody({ appointmentTypeId: serviceTypeId }));
    expect(res.status).toBe(403);
    expect(await prisma.workshopOrder.count()).toBe(before);
  });

  it('DEMO may still create an order without a type (existing contract)', async () => {
    const res = await api()
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${demoToken}`)
      .send(await orderBody({}));
    expect(res.status).not.toBe(403);
  });

  it('an inactive type and a type of another tenant answer 404 and create nothing', async () => {
    const before = await prisma.workshopOrder.count();
    for (const appointmentTypeId of [inactiveTypeId, foreignTypeId]) {
      const res = await api()
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${adminToken}`)
        .send(await orderBody({ appointmentTypeId }));
      expect(res.status).toBe(404);
    }
    expect(await prisma.workshopOrder.count()).toBe(before);
  });

  it('answers 403 when the tenant has online booking off', async () => {
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { online_booking_enabled: false },
    });
    try {
      const res = await api()
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${adminToken}`)
        .send(await orderBody({ appointmentTypeId: serviceTypeId }));
      expect(res.status).toBe(403);
    } finally {
      await prisma.tenant.update({
        where: { id: tenantId },
        data: { online_booking_enabled: true },
      });
    }
  });
});
