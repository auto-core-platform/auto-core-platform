import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const HOUR = 3_600_000;

describe('Intake day list (e2e, AUT-3923)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let other: TestTenantResult;
  let token: string;
  let siteId: string;
  let customerId: string;
  let bayId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut3923-intake-day');
    other = await createTestTenant(basePrisma, 'aut3923-intake-day-other');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    token = createTestAuthToken(app.get(AuthService), tenant);
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Lena',
        last_name: 'Laufkunde',
        email: `aut3923-${Date.now()}@test.com`,
        type: 'PRIVATE',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    customerId = customer.id;
    const bay = await prisma.bay.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        name: `AUT-3923 ${Date.now()}`,
        is_active: true,
        sort_order: 1,
      },
    });
    bayId = bay.id;
  });

  afterAll(async () => {
    for (const context of [tenant, other]) {
      if (context) {
        await cleanupTestTenantGraph(basePrisma, context.tenantId);
      }
    }
    await teardownTestApp(app, basePrisma);
  });

  async function createVehicle(plate: string): Promise<string> {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Golf',
        year: 2021,
        vin: `VIN-${plate}-${Date.now()}`,
        plate,
      },
    });
    return vehicle.id;
  }

  const createOrder = (body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({ customerId, ...body })
      .expect(201);

  /** The 24 hours around now, so the run does not depend on the time of day. */
  const day = () => ({
    from: new Date(Date.now() - 12 * HOUR).toISOString(),
    to: new Date(Date.now() + 12 * HOUR).toISOString(),
  });

  const intakeDay = (bearer: string, range = day()) =>
    request(app.getHttpServer())
      .get('/api/workshop/planner/intake-day')
      .query(range)
      .set('Authorization', `Bearer ${bearer}`);

  it('lists walk-ins and early appointments by the time of acceptance', async () => {
    const walkInVehicle = await createVehicle('W-3923A');
    const earlyVehicle = await createVehicle('W-3923B');
    const openVehicle = await createVehicle('W-3923C');

    const walkIn = await createOrder({
      vehicleId: walkInVehicle,
      odometer: 100,
      fuelLevel: 50,
      reportedIssue: 'Bremsen quietschen',
    });
    // Booked days ahead, the customer comes today.
    const startAt = new Date(Date.now() + 5 * 24 * HOUR);
    const slot = {
      status: 'SCHEDULED',
      bayId,
      scheduledStartAt: startAt.toISOString(),
      scheduledEndAt: new Date(startAt.getTime() + HOUR).toISOString(),
    };
    const early = await createOrder({ vehicleId: earlyVehicle, ...slot });
    await createOrder({
      vehicleId: earlyVehicle,
      scheduledOrderId: early.body.id,
      odometer: 200,
      fuelLevel: 50,
    });
    // Still only an appointment: not accepted, although created today.
    const later = new Date(startAt.getTime() + 2 * HOUR);
    await createOrder({
      vehicleId: openVehicle,
      ...slot,
      scheduledStartAt: later.toISOString(),
      scheduledEndAt: new Date(later.getTime() + HOUR).toISOString(),
    });

    // Internal preparation of a stock car: nobody handed it over.
    const stockOrder = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: `STOCK-${Date.now()}`,
        purpose: 'STOCK_PREP',
        status: 'INTAKE',
        vehicle_id: await createVehicle('W-3923D'),
      },
    });
    // Accepted days ago, taken along, and back today (second visit).
    const returning = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: `BACK-${Date.now()}`,
        status: 'IN_PROGRESS',
        customer_id: customerId,
        vehicle_id: await createVehicle('W-3923E'),
        createdAt: new Date(Date.now() - 4 * 24 * HOUR),
      },
    });
    await prisma.workshopOrderVisit.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_order_id: returning.id,
        left_at: new Date(Date.now() - 2 * 24 * HOUR),
        left_odometer: 100,
        reason: 'PART_MISSING',
        taken_by: 'Lena Laufkunde',
        drivable: true,
        confirmed_by_user_id: 'e2e-test-user',
        returned_at: new Date(),
      },
    });

    const response = await intakeDay(token).expect(200);
    expect(
      response.body.orders.map((o: { orderId: string }) => o.orderId),
    ).not.toContain(stockOrder.id);
    expect(response.body.orders).toEqual([
      expect.objectContaining({
        orderId: walkIn.body.id,
        reportedIssue: 'Bremsen quietschen',
        checkInOpen: true,
        loanerCar: false,
      }),
      expect.objectContaining({ orderId: early.body.id, checkInOpen: true }),
      expect.objectContaining({ orderId: returning.id }),
    ]);

    // An order created today but accepted outside the asked range does not count.
    await prisma.domainEvent.updateMany({
      where: { tenant_id: tenant.tenantId, entity_id: early.body.id },
      data: { occurred_at: new Date(Date.now() + 3 * 24 * HOUR) },
    });
    const moved = await intakeDay(token).expect(200);
    expect(
      moved.body.orders.map((o: { orderId: string }) => o.orderId),
    ).toEqual([walkIn.body.id, returning.id]);
  });

  it('shows another tenant nothing', async () => {
    const response = await intakeDay(
      createTestAuthToken(app.get(AuthService), other),
    ).expect(200);
    expect(response.body.orders).toEqual([]);
  });

  it('is refused without planner access', async () => {
    const technician = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      tenant,
      'TECH',
    );
    await intakeDay(technician.replace('Bearer ', '')).expect(403);
  });
});
