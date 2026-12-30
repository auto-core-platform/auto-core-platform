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
  let foreignTenantId: string;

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
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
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
    if (foreignTenantId) {
      await cleanupTestTenantGraph(basePrisma, foreignTenantId);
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

  it('AUT-4130: stores the promised pickup and the waiting customer, and the planner shows the latter', async () => {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Tiguan',
        year: 2023,
        vin: `VIN-PLAN-PICKUP-${Date.now()}`,
      },
    });

    // Derived from the clock: far enough ahead to be in the future and clear of the other bookings here.
    const day = new Date(Date.now() + 400 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const pickupAt = `${day}T14:00:00.000Z`;

    const created = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: vehicle.id,
        status: 'SCHEDULED',
        bayId,
        scheduledStartAt: `${day}T08:00:00.000Z`,
        scheduledEndAt: `${day}T09:00:00.000Z`,
        pickupPromisedAt: pickupAt,
        customerWaits: true,
      })
      .expect(201);

    const stored = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: created.body.id, tenant_id: tenantId },
    });
    expect(stored.pickup_promised_at?.toISOString()).toBe(pickupAt);
    expect(stored.customer_waits).toBe(true);

    const planner = await request(app.getHttpServer())
      .get('/api/workshop/planner')
      .query({
        from: `${day}T00:00:00.000Z`,
        to: `${day}T23:59:59.999Z`,
      })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(planner.body.bookings).toEqual([
      expect.objectContaining({
        orderId: created.body.id,
        customerWaits: true,
      }),
    ]);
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
    // Moves away from today until the day is Tue-Thu, so the closed-weekend rule never masks the past-start rule.
    const window = (offsetDays: number) => {
      const step = Math.sign(offsetDays);
      let offset = offsetDays;
      while (
        ![2, 3, 4].includes(new Date(Date.now() + offset * DAY_MS).getUTCDay())
      ) {
        offset += step;
      }
      const start = new Date(Date.now() + offset * DAY_MS);
      start.setUTCHours(10, 0, 0, 0);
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
        dayPart: 'FULL',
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

  it('AUT-2072: planner lists every active order of the site in range, with and without a bay', async () => {
    const stamp = Date.now();
    const day = new Date(stamp + 90 * 24 * 60 * 60 * 1000);
    const at = (hour: number, offsetDays = 0) => {
      const d = new Date(day.getTime() + offsetDays * 24 * 60 * 60 * 1000);
      d.setUTCHours(hour, 0, 0, 0);
      return d;
    };
    const dayStart = at(0);
    const dayEnd = at(0, 1);
    const create = (
      key: string,
      data: {
        status: 'SCHEDULED' | 'INTAKE' | 'COMPLETED';
        bay: string | null;
        start: Date;
        end: Date;
      },
    ) =>
      prisma.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          order_number: `WO-AUT2072-${key}-${stamp}`,
          status: data.status,
          customer_id: customerId,
          vehicle_id: vehicleAId,
          bay_id: data.bay,
          odometer: 1000,
          fuel_level: 40,
          scheduled_start_at: data.start,
          scheduled_end_at: data.end,
        },
      });
    const withBay = await Promise.all(
      [9, 10, 11].map((hour) =>
        create(`BAY${hour}`, {
          status: 'SCHEDULED',
          bay: bayId,
          start: at(hour),
          end: at(hour + 1),
        }),
      ),
    );
    const noBayInRange = await create('NOBAY', {
      status: 'INTAKE',
      bay: null,
      start: at(12),
      end: at(14),
    });
    const noBayOutside = await create('OUT', {
      status: 'SCHEDULED',
      bay: null,
      start: at(12, 10),
      end: at(14, 10),
    });
    const noBayCompleted = await create('DONE', {
      status: 'COMPLETED',
      bay: null,
      start: at(15),
      end: at(16),
    });

    const res = await request(app.getHttpServer())
      .get('/api/workshop/planner')
      .query({ from: dayStart.toISOString(), to: dayEnd.toISOString() })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const bookingIds = (res.body.bookings as Array<{ orderId: string }>).map(
      (b) => b.orderId,
    );
    const unassignedIds = (
      res.body.unassignedOrders as Array<{ orderId: string }>
    ).map((o) => o.orderId);
    const ours = new Set([
      ...withBay.map((o) => o.id),
      noBayInRange.id,
      noBayOutside.id,
      noBayCompleted.id,
    ]);
    const seen = [...bookingIds, ...unassignedIds].filter((id) => ours.has(id));

    expect(seen).toHaveLength(4);
    expect(bookingIds.filter((id) => ours.has(id)).sort()).toEqual(
      withBay.map((o) => o.id).sort(),
    );
    expect(unassignedIds.filter((id) => ours.has(id))).toEqual([
      noBayInRange.id,
    ]);
    expect(res.body.unassignedTotal).toBeGreaterThanOrEqual(1);
  });

  it('AUT-4141: the planner reports the bay kind the appointment type task of an order needs', async () => {
    const type = await prisma.workshopAppointmentType.create({
      data: {
        tenant_id: tenantId,
        name: `Achsvermessung ${Date.now()}`,
        default_duration_minutes: 60,
        required_bay_kind: 'ALIGNMENT',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Up',
        year: 2021,
        vin: `VIN-AUT4141-${Date.now()}`,
      },
    });
    const start = new Date(Date.now() + 120 * 24 * 60 * 60 * 1000);
    start.setUTCHours(9, 0, 0, 0);
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    // The task is what a booking with this type creates; the bay is no alignment stand.
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: `WO-AUT4141-${Date.now()}`,
        status: 'SCHEDULED',
        customer_id: customerId,
        vehicle_id: vehicle.id,
        bay_id: bayId,
        scheduled_start_at: start,
        scheduled_end_at: end,
      },
    });
    await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: order.id,
        title: type.name,
      },
    });

    const res = await request(app.getHttpServer())
      .get('/api/workshop/planner')
      .query({
        from: new Date(start.getTime() - 60 * 60 * 1000).toISOString(),
        to: end.toISOString(),
      })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const rows = res.body.bookings as Array<{
      orderId: string;
      bayRequirement?: unknown;
    }>;
    expect(
      rows.find((row) => row.orderId === order.id)?.bayRequirement,
    ).toEqual({ kind: 'ALIGNMENT', typeName: type.name });

    const detail = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${order.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(detail.body.bayRequirement).toEqual({
      kind: 'ALIGNMENT',
      typeName: type.name,
    });
  });

  it('flags a mechanic double booking on the planner without leaking other tenants or sites', async () => {
    const mechanic = await seedTestEmployee(prisma, {
      tenantId,
      name: 'Lukas Hofer',
      role: 'MECHANIC',
    });
    const stamp = Date.now();
    const at = (hour: number) => {
      const day = new Date(stamp + 30 * 24 * 60 * 60 * 1000);
      day.setUTCHours(hour, 0, 0, 0);
      return day;
    };
    const dayStart = at(0);
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
    const [vehicleOne, vehicleTwo, vehicleThree, bayTwo] = await Promise.all([
      ...[1, 2, 3].map((n) =>
        prisma.vehicle.create({
          data: {
            tenant_id: tenantId,
            customer_id: customerId,
            make: 'VW',
            model: `Overlap ${n}`,
            year: 2022,
            vin: `VIN-PLAN-OVL-${n}-${stamp}`,
          },
        }),
      ),
      prisma.bay.create({
        data: {
          tenant_id: tenantId,
          name: `Planner Bay Two ${stamp}`,
          is_active: true,
          sort_order: 2,
          site_id: siteId,
        },
      }),
    ]);
    const book = async (vehicleId: string, onBayId: string, end: Date) =>
      (
        await request(app.getHttpServer())
          .post('/api/workshop/orders')
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            customerId,
            vehicleId,
            status: 'SCHEDULED',
            bayId: onBayId,
            mechanicId: mechanic.id,
            scheduledStartAt: at(13).toISOString(),
            scheduledEndAt: end.toISOString(),
          })
          .expect(201)
      ).body as { id: string; order_number: string };
    const first = await book(vehicleOne.id, bayId, at(15));
    const second = await book(vehicleTwo.id, bayTwo.id, at(16));

    // Same mechanic and time in a second site of the tenant: must not warn.
    const legalEntity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    const otherSite = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: legalEntity.id,
        code: `OVL${stamp % 100000}`,
        name: 'Overlap other site',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    const otherSiteBay = await prisma.bay.create({
      data: {
        tenant_id: tenantId,
        name: `Other site bay ${stamp}`,
        is_active: true,
        sort_order: 3,
        site_id: otherSite.id,
      },
    });
    const otherSiteOrder = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: otherSite.id,
        order_number: `WO-OTHER-SITE-${stamp}`,
        status: 'SCHEDULED',
        customer_id: customerId,
        vehicle_id: vehicleThree.id,
        mechanic_id: mechanic.id,
        bay_id: otherSiteBay.id,
        odometer: 1000,
        fuel_level: 40,
        scheduled_start_at: at(13),
        scheduled_end_at: at(14),
      },
    });

    // Same slot in another tenant: must neither appear nor warn.
    const otherTenant = await createTestTenant(
      basePrisma,
      'workshop-planner-overlap-foreign',
    );
    foreignTenantId = otherTenant.tenantId;
    const foreignPrisma = createTenantAwarePrisma(basePrisma, foreignTenantId);
    const foreignSiteId = await resolveTestMainSiteId(
      basePrisma,
      foreignTenantId,
    );
    const foreignCustomer = await foreignPrisma.customer.create({
      data: {
        tenant_id: foreignTenantId,
        first_name: 'Foreign',
        last_name: 'Customer',
        email: `planner-foreign-${stamp}@test.com`,
        type: 'PRIVATE',
      },
    });
    const foreignVehicle = await foreignPrisma.vehicle.create({
      data: {
        tenant_id: foreignTenantId,
        customer_id: foreignCustomer.id,
        make: 'VW',
        model: 'Foreign',
        year: 2022,
        vin: `VIN-PLAN-FOREIGN-${stamp}`,
      },
    });
    const foreignBay = await foreignPrisma.bay.create({
      data: {
        tenant_id: foreignTenantId,
        name: `Foreign bay ${stamp}`,
        is_active: true,
        sort_order: 1,
        site_id: foreignSiteId,
      },
    });
    const foreignMechanic = await seedTestEmployee(foreignPrisma, {
      tenantId: foreignTenantId,
      name: 'Lukas Hofer',
      role: 'MECHANIC',
    });
    const foreignOrder = await foreignPrisma.workshopOrder.create({
      data: {
        tenant_id: foreignTenantId,
        site_id: foreignSiteId,
        order_number: `WO-FOREIGN-${stamp}`,
        status: 'SCHEDULED',
        customer_id: foreignCustomer.id,
        vehicle_id: foreignVehicle.id,
        mechanic_id: foreignMechanic.id,
        bay_id: foreignBay.id,
        odometer: 1000,
        fuel_level: 40,
        scheduled_start_at: at(13),
        scheduled_end_at: at(14),
      },
    });

    const res = await request(app.getHttpServer())
      .get('/api/workshop/planner')
      .query({
        from: dayStart.toISOString(),
        to: dayEnd.toISOString(),
      })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const bookings = res.body.bookings as Array<{
      orderId: string;
      orderNumber: string;
      warnings?: Array<{
        type: string;
        orderId: string;
        orderNumber: string;
        mechanicName: string;
      }>;
    }>;
    const byId = new Map(bookings.map((b) => [b.orderId, b]));
    expect(byId.get(first.id)?.warnings).toEqual([
      {
        type: 'MECHANIC_OVERLAP',
        orderId: second.id,
        orderNumber: second.order_number,
        mechanicName: 'Lukas Hofer',
      },
    ]);
    expect(byId.get(second.id)?.warnings).toEqual([
      {
        type: 'MECHANIC_OVERLAP',
        orderId: first.id,
        orderNumber: first.order_number,
        mechanicName: 'Lukas Hofer',
      },
    ]);
    expect(byId.has(foreignOrder.id)).toBe(false);
    expect(byId.has(otherSiteOrder.id)).toBe(false);
  });
});
