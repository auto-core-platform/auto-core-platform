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

/** AUT-2507: the mechanic of an unscheduled INTAKE order changes without bay, start or end. */
describe('Workshop order mechanic change (e2e)', () => {
  let app: INestApplication;
  let authToken: string;
  let prisma: PrismaService;
  let tenantId: string;
  let customerId: string;
  let vehicleId: string;
  let bayId: string;
  let mechanicId: string;
  let otherMechanicId: string;
  let advisorId: string;
  let window: { scheduledStartAt: string; scheduledEndAt: string };

  const patchOrder = (id: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .patch(`/api/workshop/orders/${id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send(body);

  let siteId: string;
  let orderCounter = 0;
  const createIntake = async () => {
    orderCounter += 1;
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        order_number: `WO-MC-${Date.now()}-${orderCounter}`,
        customer_id: customerId,
        vehicle_id: vehicleId,
        site_id: siteId,
        odometer: 120000,
        fuel_level: 45,
        status: 'INTAKE',
      },
    });
    return order.id;
  };

  beforeAll(async () => {
    app = await createE2eApp();
    const basePrisma = app.get(PrismaService);
    const testTenant = await createTestTenant(basePrisma, 'mechanic-change');
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const stamp = Date.now();

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Mechanic',
        last_name: 'Change',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        email: `mechanic-change-${stamp}@test.com`,
        type: 'PRIVATE',
      },
    });
    customerId = customer.id;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Mechanic change',
        year: 2023,
        vin: `VIN-MECH-CHANGE-${stamp}`,
      },
    });
    vehicleId = vehicle.id;
    const bay = await prisma.bay.create({
      data: {
        tenant_id: tenantId,
        name: `Mechanic change bay ${stamp}`,
        is_active: true,
        sort_order: 1,
        site_id: siteId,
      },
    });
    bayId = bay.id;

    const makeEmployee = async (
      name: string,
      role: 'MECHANIC' | 'SERVICE_ADVISOR',
    ) => {
      const employee = await prisma.employee.create({
        data: { tenant_id: tenantId, name, role, is_active: true },
      });
      await prisma.employeeWorkSchedule.create({
        data: {
          tenant_id: tenantId,
          employee_id: employee.id,
          site_id: siteId,
          effective_from: new Date(0),
        },
      });
      return employee.id;
    };
    mechanicId = await makeEmployee('Mechanic A', 'MECHANIC');
    otherMechanicId = await makeEmployee('Mechanic B', 'MECHANIC');
    advisorId = await makeEmployee('Advisor', 'SERVICE_ADVISOR');

    // A weekday about 40 days ahead, so the workshop is open and the start is not in the past.
    const start = new Date(stamp + 40 * 24 * 60 * 60 * 1000);
    while ([0, 6].includes(start.getUTCDay())) {
      start.setUTCDate(start.getUTCDate() + 1);
    }
    start.setUTCHours(9, 0, 0, 0);
    window = {
      scheduledStartAt: start.toISOString(),
      scheduledEndAt: new Date(
        start.getTime() + 2 * 60 * 60 * 1000,
      ).toISOString(),
    };
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(app.get(PrismaService), tenantId);
    }
    await teardownTestApp(app, prisma);
  });

  it('changes the mechanic of an unscheduled INTAKE order without schedule fields and invents no slot', async () => {
    const orderId = await createIntake();

    const res = await patchOrder(orderId, { mechanicId }).expect(200);
    expect(res.body.mechanic_id).toBe(mechanicId);

    const stored = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: orderId },
    });
    expect(stored.mechanic_id).toBe(mechanicId);
    expect(stored.bay_id).toBeNull();
    expect(stored.scheduled_start_at).toBeNull();
    expect(stored.scheduled_end_at).toBeNull();

    await patchOrder(orderId, { mechanicId: otherMechanicId }).expect(200);
    const cleared = await patchOrder(orderId, { mechanicId: null }).expect(200);
    expect(cleared.body.mechanic_id).toBeNull();
  });

  it('rejects an employee that is not a mechanic on an unscheduled INTAKE order', async () => {
    const orderId = await createIntake();
    await patchOrder(orderId, { mechanicId: advisorId }).expect(422);
  });

  it('answers a missing window with its own code instead of the English text', async () => {
    const orderId = await createIntake();
    const res = await patchOrder(orderId, { mechanicId, bayId }).expect(400);
    expect(res.body.code).toBe('WORKSHOP_SCHEDULE_FIELDS_REQUIRED');
    expect(JSON.stringify(res.body)).not.toContain('Reschedule requires');
  });

  const createScheduledOrder = async (targetBayId: string) => {
    orderCounter += 1;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Mechanic change scheduled',
        year: 2023,
        vin: `VIN-MECH-CHANGE-S-${Date.now()}-${orderCounter}`,
      },
    });
    const res = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: vehicle.id,
        status: 'SCHEDULED',
        bayId: targetBayId,
        ...window,
      })
      .expect(201);
    return res.body.id as string;
  };

  const createBay = (name: string) =>
    prisma.bay.create({
      data: {
        tenant_id: tenantId,
        name: `${name} ${Date.now()}`,
        is_active: true,
        sort_order: 2,
        site_id: siteId,
      },
    });

  it('changes the mechanic of a conflict-free scheduled order', async () => {
    const freeBay = await createBay('Mechanic change free bay');
    const scheduledId = await createScheduledOrder(freeBay.id);
    const res = await patchOrder(scheduledId, { mechanicId }).expect(200);
    expect(res.body.mechanic_id).toBe(mechanicId);
    const stored = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: scheduledId },
    });
    expect(stored.mechanic_id).toBe(mechanicId);
    expect(stored.bay_id).toBe(freeBay.id);
  });

  it('keeps the conflict check for a scheduled order: a mechanic-only change on an occupied bay is rejected', async () => {
    const busyBay = await createBay('Mechanic change busy bay');
    const scheduledId = await createScheduledOrder(busyBay.id);
    const blockerVehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Mechanic change blocker',
        year: 2023,
        vin: `VIN-MECH-CHANGE-B-${Date.now()}`,
      },
    });
    // A second active order on the same bay and window (seeded directly, the API refuses to book it).
    await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        order_number: `WO-MC-BLOCK-${Date.now()}`,
        customer_id: customerId,
        vehicle_id: blockerVehicle.id,
        site_id: siteId,
        odometer: 1000,
        fuel_level: 50,
        status: 'SCHEDULED',
        bay_id: busyBay.id,
        scheduled_start_at: new Date(window.scheduledStartAt),
        scheduled_end_at: new Date(window.scheduledEndAt),
      },
    });

    const clash = await patchOrder(scheduledId, { mechanicId }).expect(409);
    expect(clash.body.code).toBe('WORKSHOP_BAY_OCCUPIED');
    const stored = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: scheduledId },
    });
    expect(stored.mechanic_id).toBeNull();
  });
});
