import { createE2eApp } from './helpers/e2e-suite.js';
import { AuthService } from '../src/auth/auth.service.js';
import { INestApplication } from '@nestjs/common';
import { LeaveRequestStatus } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestEmployee,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Workshop planner booking (e2e)', () => {
  let app: INestApplication;
  let authToken: string;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let customerId: string;
  let vehicleAId: string;
  let vehicleBId: string;
  let vehicleCId: string;
  let bayId: string;
  let tenantId: string;
  let siteId: string;
  let isolatedTenantId: string;

  beforeAll(async () => {
    app = await createE2eApp();

    basePrisma = app.get(PrismaService);
    const testTenant = await createTestTenant(
      basePrisma,
      'workshop-planner-book',
    );
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Planner',
        last_name: 'Booker',
        email: `planner-book-${Date.now()}@test.com`,
        type: 'PRIVATE',
      },
    });
    customerId = customer.id;

    const [vehicleA, vehicleB, vehicleC, bay] = await Promise.all([
      prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          customer_id: customerId,
          make: 'VW',
          model: 'Golf',
          year: 2021,
          vin: `VIN-PLAN-A-${Date.now()}`,
        },
      }),
      prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          customer_id: customerId,
          make: 'VW',
          model: 'Passat',
          year: 2022,
          vin: `VIN-PLAN-B-${Date.now()}`,
        },
      }),
      prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          customer_id: customerId,
          make: 'VW',
          model: 'Polo',
          year: 2020,
          vin: `VIN-PLAN-C-${Date.now()}`,
        },
      }),
      prisma.bay.create({
        data: {
          tenant_id: tenantId,
          name: `Planner Bay ${Date.now()}`,
          is_active: true,
          sort_order: 1,
          site_id: siteId,
        },
      }),
    ]);
    vehicleAId = vehicleA.id;
    vehicleBId = vehicleB.id;
    vehicleCId = vehicleC.id;
    bayId = bay.id;
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    if (isolatedTenantId) {
      await cleanupTestTenantGraph(basePrisma, isolatedTenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('returns 409 when the vehicle already has an active order', async () => {
    await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: vehicleCId,
        odometer: 1000,
        fuelLevel: 40,
      })
      .expect(201);

    const res = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: vehicleCId,
        odometer: 1001,
        fuelLevel: 40,
      })
      .expect(409);

    expect(res.body.message).toMatch(/already has active order/);
  });

  it('serializes overlapping bay bookings to one 201 and one 409', async () => {
    const window = {
      scheduledStartAt: '2026-08-21T08:00:00.000Z',
      allowPastStart: true, // fixed legacy fixture date
      scheduledEndAt: '2026-08-21T09:00:00.000Z',
    };

    const [first, second] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          customerId,
          vehicleId: vehicleAId,
          status: 'SCHEDULED',
          bayId,
          ...window,
        }),
      request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          customerId,
          vehicleId: vehicleBId,
          status: 'SCHEDULED',
          bayId,
          ...window,
        }),
    ]);

    const statuses = [first.status, second.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);
  });

  it('rejects create and reschedule into the past with 422 SCHEDULE_START_IN_PAST (AUT-2062)', async () => {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Tiguan',
        year: 2023,
        vin: `VIN-PLAN-PAST-${Date.now()}`,
      },
    });
    const DAY_MS = 24 * 60 * 60 * 1000;
    const window = (offsetDays: number) => {
      const start = new Date(Date.now() + offsetDays * DAY_MS);
      return {
        scheduledStartAt: start.toISOString(),
        scheduledEndAt: new Date(
          start.getTime() + 2 * 60 * 60 * 1000,
        ).toISOString(),
      };
    };

    const pastCreate = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: vehicle.id,
        status: 'SCHEDULED',
        bayId,
        ...window(-7),
      })
      .expect(422);
    expect(pastCreate.body.code).toBe('SCHEDULE_START_IN_PAST');

    const created = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: vehicle.id,
        status: 'SCHEDULED',
        bayId,
        ...window(30),
      })
      .expect(201);

    const pastPatch = await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${created.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ bayId, ...window(-6) })
      .expect(422);
    expect(pastPatch.body.code).toBe('SCHEDULE_START_IN_PAST');

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${created.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ bayId, ...window(-6), allowPastStart: true })
      .expect(200);
  });

  it('returns booked mechanic leave without blocking an away mechanic booking', async () => {
    const mechanic = await seedTestEmployee(prisma, {
      tenantId,
      name: 'Ada Lovelace',
      role: 'MECHANIC',
    });
    const leave = await prisma.leaveRequest.create({
      data: {
        tenant_id: tenantId,
        employee_id: mechanic.id,
        start_on: new Date('2026-08-24T00:00:00.000Z'),
        end_on: new Date('2026-08-26T00:00:00.000Z'),
        status: LeaveRequestStatus.BOOKED,
        minutes_charged: 1710,
      },
    });
    await prisma.leaveRequest.create({
      data: {
        tenant_id: tenantId,
        employee_id: mechanic.id,
        start_on: new Date('2026-08-24T00:00:00.000Z'),
        end_on: new Date('2026-08-26T00:00:00.000Z'),
        status: LeaveRequestStatus.CANCELLED,
        minutes_charged: 0,
      },
    });

    const isolatedTenant = await createTestTenant(
      basePrisma,
      'workshop-planner-isolated',
    );
    isolatedTenantId = isolatedTenant.tenantId;
    const isolatedPrisma = createTenantAwarePrisma(
      basePrisma,
      isolatedTenantId,
    );
    const isolatedMechanic = await seedTestEmployee(isolatedPrisma, {
      tenantId: isolatedTenantId,
      name: 'Other Tenant Mechanic',
      role: 'MECHANIC',
    });
    await isolatedPrisma.leaveRequest.create({
      data: {
        tenant_id: isolatedTenantId,
        employee_id: isolatedMechanic.id,
        start_on: new Date('2026-08-24T00:00:00.000Z'),
        end_on: new Date('2026-08-26T00:00:00.000Z'),
        status: LeaveRequestStatus.BOOKED,
        minutes_charged: 1710,
      },
    });

    const awayVehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Arteon',
        year: 2023,
        vin: `VIN-PLAN-AWAY-${Date.now()}`,
      },
    });

    const plannerResponse = await request(app.getHttpServer())
      .get('/api/workshop/planner')
      .query({
        from: '2026-08-24T00:00:00.000Z',
        to: '2026-08-26T22:00:00.000Z',
      })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(plannerResponse.body.employeesAway).toEqual([
      {
        employeeId: mechanic.id,
        name: 'Ada Lovelace',
        startOn: '2026-08-24',
        endOn: '2026-08-26',
        leaveId: leave.id,
      },
    ]);

    const bookingResponse = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: awayVehicle.id,
        status: 'SCHEDULED',
        bayId,
        mechanicId: mechanic.id,
        scheduledStartAt: '2026-08-24T08:00:00.000Z',
        allowPastStart: true, // fixed legacy fixture date
        scheduledEndAt: '2026-08-24T09:00:00.000Z',
      })
      .expect(201);

    expect(bookingResponse.body.mechanic_id).toBe(mechanic.id);
  });
});
