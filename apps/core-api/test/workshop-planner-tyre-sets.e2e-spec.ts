import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { testTyreSetNumber } from './tyre-set-number-fixture.js';

describe('Workshop planner tyre sets (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let adminToken: string;
  let demoBearer: string;
  let demoAccessRequestId: string;
  let storedSetId: string;
  let storedOrderId: string;
  let plainOrderId: string;
  const from = new Date(Date.now() + 86_400_000);
  from.setUTCHours(0, 0, 0, 0);
  const to = new Date(from.getTime() + 86_400_000);

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'planner-tyre-sets');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    adminToken = createTestAuthToken(app.get(AuthService), tenant);
    demoBearer = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'DEMO',
    );
    const demoUser = await basePrisma.user.findFirstOrThrow({
      where: { email: `demo-${tenantId}@example.com` },
      select: { id: true },
    });
    await basePrisma.user.update({
      where: { id: demoUser.id },
      data: { active_site_id: siteId },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: demoUser.id,
        site_id: siteId,
        is_active: true,
      },
    });
    // DEMO sessions are only valid with a live landing-demo sign-in grant.
    const systemPrisma = app.get(SystemPrismaService);
    const accessRequest = await systemPrisma.landingDemoAccessRequest.create({
      data: {
        email: `demo-${tenantId}@example.com`,
        name: 'Demo User',
        betrieb: 'Demo Corp',
        consent_recorded_at: new Date(),
      },
      select: { id: true },
    });
    demoAccessRequestId = accessRequest.id;
    await systemPrisma.landingDemoSignInGrant.create({
      data: {
        access_request_id: accessRequest.id,
        user_id: demoUser.id,
        expires_at: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Planner',
        last_name: 'Tyres',
        email: `planner-tyres-${Date.now()}@test.com`,
        type: 'PRIVATE',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customer.id,
        make: 'VW',
        model: 'Golf',
        year: 2021,
        vin: `VIN-PLAN-TYRE-${Date.now()}`,
      },
    });
    const bay = await prisma.bay.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        name: `Tyre Bay ${Date.now()}`,
        is_active: true,
        sort_order: 1,
      },
    });
    const location = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: 'QA-R01',
        name: 'QA rack',
        type: 'shelf',
      },
    });
    const stored = await prisma.tyreSet.create({
      data: {
        number: testTyreSetNumber(),
        tenant_id: tenantId,
        site_id: siteId,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        location_id: location.id,
        bin_label: 'A3',
        label: 'Winter QA',
        season: 'WINTER',
        status: 'IN_STORAGE',
      },
    });
    storedSetId = stored.id;
    await prisma.tyreSet.create({
      data: {
        number: testTyreSetNumber(),
        tenant_id: tenantId,
        site_id: siteId,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        label: 'Summer on car',
        season: 'SUMMER',
        status: 'ON_VEHICLE',
      },
    });
    const measurement = await prisma.tyreMeasurement.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        vehicle_id: vehicle.id,
        tyre_set_id: stored.id,
        measured_at: new Date(),
        measured_by_name: 'QA',
        country: 'AT',
      },
    });
    await prisma.tyreWheelReading.create({
      data: {
        tenant_id: tenantId,
        measurement_id: measurement.id,
        position: 'FL',
        tread_middle_mm: 1,
        season: 'WINTER',
        evaluation: { status: 'URGENT', reasonCodes: [] },
      },
    });

    const start = new Date(from.getTime() + 8 * 3_600_000);
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: `WO-TYRE-${Date.now()}`,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        bay_id: bay.id,
        odometer: 1000,
        fuel_level: 40,
        status: 'SCHEDULED',
        scheduled_start_at: start,
        scheduled_end_at: new Date(start.getTime() + 3_600_000),
      },
    });
    storedOrderId = order.id;

    const plainVehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customer.id,
        make: 'VW',
        model: 'Polo',
        year: 2020,
        vin: `VIN-PLAN-PLAIN-${Date.now()}`,
      },
    });
    const plainStart = new Date(start.getTime() + 2 * 3_600_000);
    const plainOrder = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: `WO-PLAIN-${Date.now()}`,
        customer_id: customer.id,
        vehicle_id: plainVehicle.id,
        bay_id: bay.id,
        odometer: 2000,
        fuel_level: 40,
        status: 'SCHEDULED',
        scheduled_start_at: plainStart,
        scheduled_end_at: new Date(plainStart.getTime() + 3_600_000),
      },
    });
    plainOrderId = plainOrder.id;
  });

  afterAll(async () => {
    if (demoAccessRequestId) {
      const systemPrisma = app.get(SystemPrismaService);
      await systemPrisma.landingDemoSignInGrant.deleteMany({
        where: { access_request_id: demoAccessRequestId },
      });
      await systemPrisma.landingDemoAccessRequest.deleteMany({
        where: { id: demoAccessRequestId },
      });
    }
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  const getPlanner = (token: string) =>
    request(app.getHttpServer())
      .get('/api/workshop/planner')
      .query({ from: from.toISOString(), to: to.toISOString() })
      .set('Authorization', `Bearer ${token}`);

  it('adds only the stored set with its bin and worst status', async () => {
    const res = await getPlanner(adminToken).expect(200);

    expect(res.body.bookings).toHaveLength(2);
    const booking = res.body.bookings.find(
      (b: { orderId: string }) => b.orderId === storedOrderId,
    );
    expect(booking.tyreSets).toEqual([
      {
        id: storedSetId,
        label: 'Winter QA',
        season: 'WINTER',
        locationCode: 'QA-R01',
        binLabel: 'A3',
        worstStatus: 'URGENT',
      },
    ]);
  });

  it('leaves a booking without a stored set unchanged', async () => {
    const res = await getPlanner(adminToken).expect(200);
    const plain = res.body.bookings.find(
      (b: { orderId: string }) => b.orderId === plainOrderId,
    );

    expect(plain).toBeDefined();
    expect(plain).not.toHaveProperty('tyreSets');
  });

  it('omits tyreSets for a role without tyre.set.read', async () => {
    const res = await getPlanner(demoBearer.replace('Bearer ', '')).expect(200);

    expect(res.body.bookings).toHaveLength(2);
    for (const booking of res.body.bookings) {
      expect(booking).not.toHaveProperty('tyreSets');
    }
  });
});
