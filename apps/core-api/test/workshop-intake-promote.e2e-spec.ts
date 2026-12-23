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

describe('Workshop intake promote (e2e)', () => {
  let app: INestApplication;
  let authToken: string;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let customerId: string;
  let vehicleId: string;
  let bayId: string;
  let tenantId: string;
  let siteId: string;
  let firebaseUid: string;

  beforeAll(async () => {
    app = await createE2eApp();

    basePrisma = app.get(PrismaService);
    const testTenant = await createTestTenant(
      basePrisma,
      'workshop-intake-promote',
    );
    tenantId = testTenant.tenantId;
    firebaseUid = testTenant.firebaseUid;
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
        first_name: 'Promote',
        last_name: 'Tester',
        email: `intake-promote-${Date.now()}@test.com`,
        type: 'PRIVATE',
      },
    });
    customerId = customer.id;

    const [vehicle, bay] = await Promise.all([
      prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          customer_id: customerId,
          make: 'VW',
          model: 'Golf',
          year: 2021,
          vin: `VIN-PROMOTE-${Date.now()}`,
        },
      }),
      prisma.bay.create({
        data: {
          tenant_id: tenantId,
          name: `Promote Bay ${Date.now()}`,
          is_active: true,
          sort_order: 1,
          site_id: siteId,
        },
      }),
    ]);
    vehicleId = vehicle.id;
    bayId = bay.id;
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('promotes a scheduled booking to intake with the same order number', async () => {
    const scheduled = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId,
        status: 'SCHEDULED',
        bayId,
        scheduledStartAt: '2026-08-21T08:00:00.000Z',
        allowPastStart: true, // fixed legacy fixture date
        scheduledEndAt: '2026-08-21T09:00:00.000Z',
      })
      .expect(201);

    expect(scheduled.body.status).toBe('SCHEDULED');
    const scheduledOrderNumber = scheduled.body.order_number;

    const beforePromote = await prisma.financeSettings.findFirstOrThrow({
      where: { tenant_id: tenantId },
      select: { next_workshop_order_number: true },
    });

    const intake = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId,
        odometer: 54321,
        fuelLevel: 55,
        reportedIssue: 'Customer arrived for booking',
        scheduledOrderId: scheduled.body.id,
      })
      .expect(201);

    expect(intake.body.id).toBe(scheduled.body.id);
    expect(intake.body.order_number).toBe(scheduledOrderNumber);
    expect(intake.body.status).toBe('INTAKE');
    expect(intake.body.odometer).toBe(54321);
    expect(intake.body.fuel_level).toBe(55);
    expect(intake.body.reported_issue).toBe('Customer arrived for booking');

    const afterPromote = await prisma.financeSettings.findFirstOrThrow({
      where: { tenant_id: tenantId },
      select: { next_workshop_order_number: true },
    });
    expect(afterPromote.next_workshop_order_number).toBe(
      beforePromote.next_workshop_order_number,
    );
  });

  it('keeps the appointment texts unless sent, and refuses to overwrite a newer one (AUT-3906)', async () => {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Polo',
        year: 2022,
        vin: `VIN-TEXTS-${Date.now()}`,
      },
    });
    const startAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
    const scheduled = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: vehicle.id,
        status: 'SCHEDULED',
        bayId,
        scheduledStartAt: startAt.toISOString(),
        scheduledEndAt: new Date(startAt.getTime() + 3_600_000).toISOString(),
        reportedIssue: 'Klappern vorne rechts',
        notes: 'Kulanz zugesagt',
      })
      .expect(201);

    const intake = {
      customerId,
      vehicleId: vehicle.id,
      odometer: 1000,
      fuelLevel: 50,
      scheduledOrderId: scheduled.body.id,
    };
    const refused = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        ...intake,
        reportedIssue: 'es klopft',
        expectedReportedIssue: 'veralteter Text',
      })
      .expect(409);
    expect(refused.body.code).toBe('SCHEDULED_ORDER_TEXT_CHANGED');
    const unchanged = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: scheduled.body.id, tenant_id: tenantId },
    });
    expect(unchanged.status).toBe('SCHEDULED');
    expect(unchanged.reported_issue).toBe('Klappern vorne rechts');

    const accepted = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        ...intake,
        reportedIssue: 'Klappern vorne rechts\nes klopft',
        expectedReportedIssue: 'Klappern vorne rechts',
      })
      .expect(201);
    expect(accepted.body.reported_issue).toBe(
      'Klappern vorne rechts\nes klopft',
    );
    expect(accepted.body.notes).toBe('Kulanz zugesagt');
  });

  it('keeps a scheduled booking SCHEDULED when a task and labor line are added', async () => {
    const [vehicle, bay] = await Promise.all([
      prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          customer_id: customerId,
          make: 'VW',
          model: 'Tiguan',
          year: 2022,
          vin: `VIN-KEEP-SCHED-${Date.now()}`,
        },
      }),
      prisma.bay.create({
        data: {
          tenant_id: tenantId,
          name: `Keep Scheduled Bay ${Date.now()}`,
          is_active: true,
          sort_order: 3,
          site_id: siteId,
        },
      }),
    ]);

    // Derived from the clock so the appointment is always in the future.
    const startAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    const endAt = new Date(startAt.getTime() + 4 * 60 * 60 * 1000);
    const scheduled = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: vehicle.id,
        status: 'SCHEDULED',
        bayId: bay.id,
        scheduledStartAt: startAt.toISOString(),
        scheduledEndAt: endAt.toISOString(),
      })
      .expect(201);

    const taskRes = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${scheduled.body.id}/tasks`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ title: 'Kupplung' })
      .expect(201);

    await request(app.getHttpServer())
      .patch(
        `/api/workshop/orders/${scheduled.body.id}/tasks/${taskRes.body.id}/line-items`,
      )
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-CLUTCH',
            description: 'Kupplung',
            qty: 14,
            unitPrice: 100,
          },
        ],
      })
      .expect(200);

    const detail = await request(app.getHttpServer())
      .get(`/api/workshop/orders/${scheduled.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(detail.body.status).toBe('SCHEDULED');
  });

  it('defaults the first task scheduled_date from the booking start date', async () => {
    const [vehicle, bay] = await Promise.all([
      prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          customer_id: customerId,
          make: 'VW',
          model: 'Polo',
          year: 2020,
          vin: `VIN-TASK-DATE-${Date.now()}`,
        },
      }),
      prisma.bay.create({
        data: {
          tenant_id: tenantId,
          name: `Task Date Bay ${Date.now()}`,
          is_active: true,
          sort_order: 2,
          site_id: siteId,
        },
      }),
    ]);

    const scheduled = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: vehicle.id,
        status: 'SCHEDULED',
        bayId: bay.id,
        scheduledStartAt: '2026-08-21T08:30:00.000Z',
        allowPastStart: true, // fixed legacy fixture date
        scheduledEndAt: '2026-08-21T09:30:00.000Z',
      })
      .expect(201);

    const intake = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 10000,
        fuelLevel: 50,
        scheduledOrderId: scheduled.body.id,
      })
      .expect(201);

    const taskRes = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${intake.body.id}/tasks`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ title: 'Oil change' })
      .expect(201);

    expect(taskRes.body.scheduled_date).toMatch(/^2026-08-21/);
  });

  it('serializes concurrent promote requests to one intake and one conflict', async () => {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Passat',
        year: 2022,
        vin: `VIN-CONCURRENT-${Date.now()}`,
      },
    });

    const scheduled = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: vehicle.id,
        status: 'SCHEDULED',
        bayId,
        scheduledStartAt: '2026-08-22T08:00:00.000Z',
        allowPastStart: true, // fixed legacy fixture date
        scheduledEndAt: '2026-08-22T09:00:00.000Z',
      })
      .expect(201);

    const [first, second] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          customerId,
          vehicleId: vehicle.id,
          odometer: 20000,
          fuelLevel: 40,
          scheduledOrderId: scheduled.body.id,
        }),
      request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          customerId,
          vehicleId: vehicle.id,
          odometer: 20001,
          fuelLevel: 41,
          scheduledOrderId: scheduled.body.id,
        }),
    ]);

    const statuses = [first.status, second.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const success = first.status === 201 ? first : second;
    const conflict = first.status === 409 ? first : second;
    expect(success.body.status).toBe('INTAKE');
    expect(conflict.body.message).toMatch(/already has active order/);
    expect(conflict.body).toMatchObject({
      code: 'VEHICLE_HAS_ACTIVE_ORDER',
      orderId: success.body.id,
      orderNumber: expect.any(String),
    });
  });

  describe('appointment decision (AUT-1955)', () => {
    async function scheduleFor(offsetDays: number) {
      const vehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          customer_id: customerId,
          make: 'VW',
          model: 'Golf',
          year: 2021,
          vin: `VIN-DECISION-${offsetDays}-${Date.now()}`,
        },
      });
      // One bay per appointment: equal slots of different vehicles must not collide.
      const ownBay = await prisma.bay.create({
        data: {
          tenant_id: tenantId,
          name: `Decision Bay ${offsetDays} ${Date.now()}-${Math.random()}`,
          is_active: true,
          sort_order: 9,
          site_id: siteId,
        },
      });
      const start = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
      const end = new Date(start.getTime() + 60 * 60 * 1000);
      const scheduled = await request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          customerId,
          vehicleId: vehicle.id,
          status: 'SCHEDULED',
          bayId: ownBay.id,
          scheduledStartAt: start.toISOString(),
          scheduledEndAt: end.toISOString(),
          allowPastStart: true,
        })
        .expect(201);
      return { vehicle, scheduled };
    }

    const intakeBody = (vehicleId: string) => ({
      customerId,
      vehicleId,
      odometer: 45000,
      fuelLevel: 50,
    });

    it('takes over an appointment of today without a decision', async () => {
      const { vehicle, scheduled } = await scheduleFor(0);
      const intake = await request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send(intakeBody(vehicle.id))
        .expect(201);
      expect(intake.body.id).toBe(scheduled.body.id);
      expect(intake.body.status).toBe('INTAKE');
    });

    it('answers 409 for an appointment on another day and leaves it untouched', async () => {
      const { vehicle, scheduled } = await scheduleFor(3);
      const res = await request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send(intakeBody(vehicle.id))
        .expect(409);
      expect(res.body).toMatchObject({
        code: 'SCHEDULED_ORDER_DECISION_REQUIRED',
        orderId: scheduled.body.id,
        orderNumber: scheduled.body.order_number,
        scheduledStartAt: expect.any(String),
      });
      const stored = await prisma.workshopOrder.findFirstOrThrow({
        where: { id: scheduled.body.id, tenant_id: tenantId },
        select: { status: true },
      });
      expect(stored.status).toBe('SCHEDULED');
    });

    it('takes over an appointment on another day after the explicit choice', async () => {
      const { vehicle, scheduled } = await scheduleFor(3);
      const ordersOf = () =>
        prisma.workshopOrder.count({
          where: { tenant_id: tenantId, vehicle_id: vehicle.id },
        });
      const before = await ordersOf();
      const intake = await request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          ...intakeBody(vehicle.id),
          scheduledOrderId: scheduled.body.id,
        })
        .expect(201);
      expect(intake.body.id).toBe(scheduled.body.id);
      expect(intake.body.status).toBe('INTAKE');
      // AUT-2626: "Fahrzeug annehmen" never adds a second order for the taken-over appointment.
      expect(await ordersOf()).toBe(before);
    });

    it('AUT-3776: plans a second appointment on another day, but not on the same day', async () => {
      const { vehicle, scheduled } = await scheduleFor(3);
      const otherBay = await prisma.bay.create({
        data: {
          tenant_id: tenantId,
          name: `Second Appointment Bay ${Date.now()}`,
          is_active: true,
          sort_order: 9,
          site_id: siteId,
        },
      });
      const first = new Date(
        scheduled.body.scheduledStartAt ?? scheduled.body.scheduled_start_at,
      );
      const plan = (start: Date) =>
        request(app.getHttpServer())
          .post('/api/workshop/orders')
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            customerId,
            vehicleId: vehicle.id,
            status: 'SCHEDULED',
            bayId: otherBay.id,
            scheduledStartAt: start.toISOString(),
            scheduledEndAt: new Date(start.getTime() + 60_000).toISOString(),
            allowPastStart: true,
          });

      const sameDay = await plan(first).expect(409);
      expect(sameDay.body).toMatchObject({
        code: 'VEHICLE_HAS_ACTIVE_ORDER',
        orderId: scheduled.body.id,
      });
      await plan(new Date(first.getTime() + 21 * 24 * 60 * 60 * 1000)).expect(
        201,
      );
    });

    it('createSeparate creates a new order and keeps the appointment', async () => {
      const { vehicle, scheduled } = await scheduleFor(3);
      const intake = await request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ ...intakeBody(vehicle.id), createSeparate: true })
        .expect(201);
      expect(intake.body.id).not.toBe(scheduled.body.id);
      expect(intake.body.status).toBe('INTAKE');
      const stored = await prisma.workshopOrder.findFirstOrThrow({
        where: { id: scheduled.body.id, tenant_id: tenantId },
        select: { status: true },
      });
      expect(stored.status).toBe('SCHEDULED');
    });

    it('rejects a scheduledOrderId of another vehicle (404, 409 if the vehicle has its own live order)', async () => {
      const own = await scheduleFor(0);
      const other = await scheduleFor(3);
      const idle = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          customer_id: customerId,
          make: 'VW',
          model: 'Up',
          year: 2020,
          vin: `VIN-DECISION-IDLE-${Date.now()}`,
        },
      });
      await request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          ...intakeBody(idle.id),
          scheduledOrderId: other.scheduled.body.id,
        })
        .expect(404);
      await request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          ...intakeBody(own.vehicle.id),
          scheduledOrderId: other.scheduled.body.id,
        })
        .expect(409);
    });
  });

  it('denies workshop order and task reads and mutations from another active site', async () => {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Touran',
        year: 2023,
        vin: `VIN-SITE-SCOPE-${Date.now()}`,
      },
    });

    const order = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 15000,
        fuelLevel: 60,
      })
      .expect(201);

    const task = await request(app.getHttpServer())
      .post(`/api/workshop/orders/${order.body.id}/tasks`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ title: 'Site scoped task' })
      .expect(201);

    const siteB = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: (
          await prisma.site.findFirstOrThrow({
            where: { id: siteId },
            select: { legal_entity_id: true },
          })
        ).legal_entity_id,
        code: `SECOND-${Date.now()}`,
        name: `Second site ${Date.now()}`,
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    const user = await basePrisma.user.findUniqueOrThrow({
      where: { firebaseUid },
      select: { id: true },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: user.id,
        site_id: siteB.id,
        is_active: true,
      },
    });

    await basePrisma.user.update({
      where: { id: user.id },
      data: { active_site_id: siteB.id },
    });

    try {
      const list = await request(app.getHttpServer())
        .get('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(list.body.data).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: order.body.id }),
        ]),
      );

      await request(app.getHttpServer())
        .get(`/api/workshop/orders/${order.body.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(404);
      await request(app.getHttpServer())
        .patch(`/api/workshop/orders/${order.body.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ notes: 'must be denied' })
        .expect(404);
      await request(app.getHttpServer())
        .post(`/api/workshop/orders/${order.body.id}/tasks`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ title: 'must be denied' })
        .expect(404);
      await request(app.getHttpServer())
        .patch(`/api/workshop/orders/${order.body.id}/tasks/${task.body.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ title: 'must be denied' })
        .expect(404);
      await request(app.getHttpServer())
        .delete(`/api/workshop/orders/${order.body.id}/tasks/${task.body.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(404);
      await request(app.getHttpServer())
        .patch(
          `/api/workshop/orders/${order.body.id}/tasks/${task.body.id}/line-items`,
        )
        .set('Authorization', `Bearer ${authToken}`)
        .send({ expectedLineItemsVersion: 0, items: [] })
        .expect(404);
    } finally {
      await basePrisma.user.update({
        where: { id: user.id },
        data: { active_site_id: siteId },
      });
    }

    await prisma.workshopOrder.update({
      where: { id: order.body.id },
      data: { site_id: null },
    });
    await request(app.getHttpServer())
      .get(`/api/workshop/orders/${order.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(404);
  });
});
