import { INestApplication } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { DOMAIN_EVENT_TYPES } from '../src/domain-event-store/domain-event.constants.js';
import { DomainEventStoreService } from '../src/domain-event-store/domain-event-store.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { WebhookFanoutService } from '../src/public-api/webhooks/webhook-fanout.service.js';
import { isSchedulerEnabled } from '../src/scheduler/scheduler-enabled.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createSiteMemberBearer,
  createTestAuthToken,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const STATUS_CHANGED = DOMAIN_EVENT_TYPES.workshopOrderStatusChangedV1;
const RESCHEDULED = DOMAIN_EVENT_TYPES.workshopOrderRescheduledV1;
const CANCELLED = DOMAIN_EVENT_TYPES.workshopOrderCancelledV1;

// Read once: a test that calls dayAgo() twice must get the same day when midnight falls in between.
const testStart = Date.now();

/** Day `offset` days before today (UTC), derived from the same clock as the app. */
function dayAgo(offset: number): string {
  return new Date(testStart - offset * 86_400_000).toISOString().slice(0, 10);
}

describe('Workshop order change events (e2e, AUT-1159)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantPrisma: PrismaService;
  let tenant: TestTenantResult;
  let siteId: string;
  let owner: string;
  let staff: string;
  let customerId: string;
  let bayId: string;
  let otherBayId: string;
  let vehicleCounter = 0;
  const originalKey = process.env.SECRET_ENCRYPTION_KEY;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    app = await createE2eApp();
    if (isSchedulerEnabled()) {
      app.get(SchedulerRegistry).deleteCronJob('webhook-delivery-runner');
    }
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'order-change-events');
    tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    owner = await createSiteMemberBearer(
      prisma,
      app.get(AuthService),
      tenant,
      'OWNER',
      siteId,
    );
    staff = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    await prisma.tenant.update({
      where: { id: tenant.tenantId },
      data: { public_api_write_enabled: true },
    });
    await tenantPrisma.workshopOpeningHour.updateMany({
      where: { tenant_id: tenant.tenantId, site_id: siteId },
      data: { is_closed: false, open_time: '06:00', close_time: '20:00' },
    });
    const customer = await tenantPrisma.customer.create({
      data: {
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        tenant_id: tenant.tenantId,
        first_name: 'Pilot',
        last_name: 'Customer',
        email: `order-change-${Date.now()}@example.com`,
        type: 'PRIVATE',
      },
    });
    customerId = customer.id;
    const bays = await Promise.all(
      ['A', 'B'].map((name) =>
        tenantPrisma.bay.create({
          data: {
            tenant_id: tenant.tenantId,
            site_id: siteId,
            name: `Change bay ${name}`,
            is_active: true,
          },
        }),
      ),
    );
    bayId = bays[0].id;
    otherBayId = bays[1].id;
  });

  afterAll(async () => {
    await tenantPrisma.domainEventConsumerProgress.deleteMany({});
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, prisma);
    if (originalKey === undefined) {
      delete process.env.SECRET_ENCRYPTION_KEY;
    } else {
      process.env.SECRET_ENCRYPTION_KEY = originalKey;
    }
  });

  beforeEach(async () => {
    await tenantPrisma.webhookDelivery.deleteMany({});
    await tenantPrisma.webhookEndpoint.deleteMany({});
    await tenantPrisma.domainEventConsumerProgress.deleteMany({});
  });

  async function newVehicle() {
    vehicleCounter += 1;
    return tenantPrisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Polo',
        year: 2020,
        vin: `VIN-CHANGE-${Date.now()}-${vehicleCounter}`,
      },
    });
  }

  /**
   * Historical fixture dates are fine: `allowPastStart` skips the comparison with "now" on create, and every
   * check-in names the appointment it takes over (`scheduledOrderId`, AUT-1955), because it lies on another day.
   */
  async function scheduleOrder(vehicleId: string, day: string) {
    const res = await http()
      .post('/api/workshop/orders')
      .set('Authorization', staff)
      .send({
        customerId,
        vehicleId,
        status: 'SCHEDULED',
        bayId,
        scheduledStartAt: `${day}T08:00:00.000Z`,
        scheduledEndAt: `${day}T09:00:00.000Z`,
        allowPastStart: true,
      });
    if (res.status !== 201) throw new Error(JSON.stringify(res.body));
    return res.body.id as string;
  }

  function eventsOf(orderId: string, eventType: string) {
    return tenantPrisma.domainEvent.findMany({
      where: {
        tenant_id: tenant.tenantId,
        entity_id: orderId,
        event_type: eventType,
      },
      orderBy: { sequence: 'asc' },
    });
  }

  function cancel(orderId: string, body: object = { reason: 'DUPLICATE' }) {
    return http()
      .post(`/api/workshop/orders/${orderId}/cancel`)
      .set('Authorization', staff)
      .send(body);
  }

  async function createEndpoint() {
    const res = await http()
      .post('/api/webhook-endpoints')
      .set('Authorization', owner)
      .send({
        name: 'Order changes',
        url: 'https://hooks.partner.test/in',
        eventTypes: ['workshop_order.*'],
      })
      .expect(201);
    return res.body.id as string;
  }

  function fanOut() {
    return app.get(WebhookFanoutService).fanOutTenant(tenant.tenantId);
  }

  describe('scenario 1: reschedule', () => {
    it('commits one rescheduled event with the slot only and a delivery for a subscriber', async () => {
      const endpointId = await createEndpoint();
      const orderId = await scheduleOrder((await newVehicle()).id, dayAgo(40));

      await http()
        .patch(`/api/workshop/orders/${orderId}`)
        .set('Authorization', staff)
        .send({
          bayId: otherBayId,
          scheduledStartAt: `${dayAgo(41)}T10:00:00.000Z`,
          scheduledEndAt: `${dayAgo(41)}T11:00:00.000Z`,
          allowPastStart: true,
        })
        .expect(200);

      const events = await eventsOf(orderId, RESCHEDULED);
      expect(events).toHaveLength(1);
      expect(events[0].payload).toEqual({
        previous: {
          bay_id: bayId,
          start_at: `${dayAgo(40)}T08:00:00.000Z`,
          end_at: `${dayAgo(40)}T09:00:00.000Z`,
        },
        current: {
          bay_id: otherBayId,
          start_at: `${dayAgo(41)}T10:00:00.000Z`,
          end_at: `${dayAgo(41)}T11:00:00.000Z`,
        },
      });
      expect(JSON.stringify(events[0].payload)).not.toMatch(
        /Pilot|Customer|@example|VIN-|Polo/,
      );

      await fanOut();
      const rows = await tenantPrisma.webhookDelivery.findMany({
        where: { endpoint_id: endpointId, domain_event_id: events[0].id },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].event_type).toBe(RESCHEDULED);
    });

    it('writes no event when only the mechanic changes (empty state)', async () => {
      const orderId = await scheduleOrder((await newVehicle()).id, dayAgo(42));
      const mechanic = await tenantPrisma.employee.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Change Mechanic',
          role: 'MECHANIC',
          is_active: true,
        },
      });

      await http()
        .patch(`/api/workshop/orders/${orderId}`)
        .set('Authorization', staff)
        .send({ mechanicId: mechanic.id })
        .expect(200);

      expect(await eventsOf(orderId, RESCHEDULED)).toHaveLength(0);
    });

    it('commits a rescheduled event when the board moves the order to another bay', async () => {
      const orderId = await scheduleOrder((await newVehicle()).id, dayAgo(49));

      await http()
        .patch('/api/workshop/board/assign')
        .set('Authorization', staff)
        .send({ orderId, bayId: otherBayId })
        .expect(200);

      const events = await eventsOf(orderId, RESCHEDULED);
      expect(events).toHaveLength(1);
      expect(events[0].payload).toMatchObject({
        previous: { bay_id: bayId },
        current: { bay_id: otherBayId },
      });
    });

    it('writes no event when the transaction fails after the write attempt (rollback)', async () => {
      const orderId = await scheduleOrder((await newVehicle()).id, dayAgo(43));
      const before = await tenantPrisma.domainEvent.count({
        where: { tenant_id: tenant.tenantId },
      });
      const appendSpy = jest
        .spyOn(app.get(DomainEventStoreService), 'appendInTx')
        .mockRejectedValueOnce(new Error('simulated failure'));

      await http()
        .patch(`/api/workshop/orders/${orderId}`)
        .set('Authorization', staff)
        .send({
          bayId: otherBayId,
          scheduledStartAt: `${dayAgo(44)}T10:00:00.000Z`,
          scheduledEndAt: `${dayAgo(44)}T11:00:00.000Z`,
          allowPastStart: true,
        })
        .expect(500);
      appendSpy.mockRestore();

      expect(
        await tenantPrisma.domainEvent.count({
          where: { tenant_id: tenant.tenantId },
        }),
      ).toBe(before);
      const order = await tenantPrisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId },
      });
      expect(order.bay_id).toBe(bayId);
    });
  });

  describe('scenario 1: cancel', () => {
    it('commits one cancelled event and a delivery for a subscriber', async () => {
      const endpointId = await createEndpoint();
      const orderId = await scheduleOrder((await newVehicle()).id, dayAgo(50));

      const res = await http()
        .post(`/api/workshop/orders/${orderId}/cancel`)
        .send({ reason: 'DUPLICATE' })
        .set('Authorization', staff)
        .expect(200);
      expect(res.body.status).toBe('CANCELLED');

      const events = await eventsOf(orderId, CANCELLED);
      expect(events).toHaveLength(1);
      expect(events[0].site_id).toBe(siteId);
      expect(events[0].payload).toEqual({ from_status: 'SCHEDULED' });
      expect(await eventsOf(orderId, STATUS_CHANGED)).toHaveLength(0);

      await fanOut();
      const rows = await tenantPrisma.webhookDelivery.findMany({
        where: { endpoint_id: endpointId, domain_event_id: events[0].id },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].event_type).toBe(CANCELLED);
    });

    it('keeps a cancelled order final: no second cancel, no edit, no second event', async () => {
      const orderId = await scheduleOrder((await newVehicle()).id, dayAgo(51));
      await http()
        .post(`/api/workshop/orders/${orderId}/cancel`)
        .send({ reason: 'DUPLICATE' })
        .set('Authorization', staff)
        .expect(200);

      const again = await http()
        .post(`/api/workshop/orders/${orderId}/cancel`)
        .send({ reason: 'DUPLICATE' })
        .set('Authorization', staff)
        .expect(409);
      expect(again.body.code).toBe('WORKSHOP_ORDER_NOT_CANCELLABLE');
      await http()
        .patch(`/api/workshop/orders/${orderId}`)
        .set('Authorization', staff)
        .send({ notes: 'after cancel' })
        .expect(400);

      expect(await eventsOf(orderId, CANCELLED)).toHaveLength(1);
    });

    it('refuses to cancel an order with started work and writes no event', async () => {
      const orderId = await scheduleOrder((await newVehicle()).id, dayAgo(52));
      await tenantPrisma.workshopTask.create({
        data: {
          tenant_id: tenant.tenantId,
          workshop_order_id: orderId,
          title: 'Started work',
          status: 'IN_PROGRESS',
        },
      });

      const res = await cancel(orderId).expect(409);
      expect(res.body.code).toBe('WORKSHOP_ORDER_WORK_STARTED');

      expect(await eventsOf(orderId, CANCELLED)).toHaveLength(0);
      const order = await tenantPrisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId },
      });
      expect(order.status).toBe('SCHEDULED');
    });

    it('releases the part reservations of the cancelled order', async () => {
      const orderId = await scheduleOrder((await newVehicle()).id, dayAgo(54));
      const catalogItem = await tenantPrisma.catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku: `CANCEL-PART-${Date.now()}`,
          name: 'Brake pad',
          cost_price: 15,
          retail_price: 30,
        },
      });
      const task = await tenantPrisma.workshopTask.create({
        data: {
          tenant_id: tenant.tenantId,
          workshop_order_id: orderId,
          title: 'Brake service',
        },
      });
      const line = await tenantPrisma.workshopTaskLineItem.create({
        data: {
          tenant_id: tenant.tenantId,
          workshop_task_id: task.id,
          type: 'PART',
          part_execution_status: 'PENDING_PICK',
          item_no: 'CANCEL-PART',
          description: 'Brake pad',
          quantity: 1,
          unit_price: 30,
          catalog_item_id: catalogItem.id,
        },
      });
      const reservation = await tenantPrisma.partsReservation.create({
        data: {
          tenant_id: tenant.tenantId,
          workshop_task_line_item_id: line.id,
          status: 'OPEN',
          kind: 'ON_HAND',
          quantity: 1,
        },
      });

      await http()
        .post(`/api/workshop/orders/${orderId}/cancel`)
        .send({ reason: 'DUPLICATE' })
        .set('Authorization', staff)
        .expect(200);

      const released = await tenantPrisma.partsReservation.findFirstOrThrow({
        where: { id: reservation.id },
      });
      expect(released.status).toBe('CANCELLED');
    });

    it('refuses to cancel a stock preparation order and leaves its vehicle in prep', async () => {
      const vehicle = await newVehicle();
      const orderId = await scheduleOrder(vehicle.id, dayAgo(55));
      await tenantPrisma.workshopOrder.update({
        where: { id: orderId },
        data: { purpose: 'STOCK_PREP' },
      });
      await tenantPrisma.vehicle.update({
        where: { id: vehicle.id },
        data: { stock_status: 'IN_PREP' },
      });

      const res = await cancel(orderId).expect(409);
      expect(res.body.code).toBe('WORKSHOP_ORDER_NOT_CANCELLABLE');

      expect(await eventsOf(orderId, CANCELLED)).toHaveLength(0);
      const order = await tenantPrisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId },
      });
      expect(order.status).toBe('SCHEDULED');
      const stored = await tenantPrisma.vehicle.findFirstOrThrow({
        where: { id: vehicle.id },
      });
      expect(stored.stock_status).toBe('IN_PREP');
    });

    it('creates no event, no delivery and no status change with dry_run', async () => {
      await createEndpoint();
      const orderId = await scheduleOrder((await newVehicle()).id, dayAgo(53));
      await fanOut();
      const deliveriesBefore = await tenantPrisma.webhookDelivery.count({});

      const res = await http()
        .post(`/api/workshop/orders/${orderId}/cancel?dry_run=true`)
        .send({ reason: 'DUPLICATE' })
        .set('Authorization', staff)
        .expect(200);
      expect(res.body.dry_run).toBe(true);
      await fanOut();

      expect(await eventsOf(orderId, CANCELLED)).toHaveLength(0);
      expect(await tenantPrisma.webhookDelivery.count({})).toBe(
        deliveriesBefore,
      );
      const order = await tenantPrisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId },
      });
      expect(order.status).toBe('SCHEDULED');
    });
  });

  describe('AUT-4028: cancel with a reason and take it back', () => {
    const reopen = (orderId: string) =>
      http()
        .post(`/api/workshop/orders/${orderId}/reopen-cancelled`)
        .set('Authorization', staff);
    const orderRow = (orderId: string) =>
      tenantPrisma.workshopOrder.findFirstOrThrow({ where: { id: orderId } });

    it('WHEN no reason is sent THEN the order is not cancelled', async () => {
      const orderId = await scheduleOrder((await newVehicle()).id, dayAgo(60));

      await cancel(orderId, {}).expect(400);

      expect((await orderRow(orderId)).status).toBe('SCHEDULED');
    });

    it('WHEN a cancellation is taken back THEN the appointment returns and it can be cancelled again', async () => {
      const orderId = await scheduleOrder((await newVehicle()).id, dayAgo(61));

      await cancel(orderId, { reason: 'NO_SHOW' }).expect(200);
      const cancelled = await http()
        .get(`/api/workshop/orders/${orderId}`)
        .set('Authorization', staff)
        .expect(200);
      expect(cancelled.body).toMatchObject({
        status: 'CANCELLED',
        cancel_reason: 'NO_SHOW',
        cancelReopenOffered: true,
      });
      expect(cancelled.body.cancelled_at).toEqual(expect.any(String));
      expect(cancelled.body).not.toHaveProperty('cancel_snapshot');

      const res = await reopen(orderId).expect(200);
      expect(res.body.conflicts).toMatchObject({ bayName: null, parts: [] });
      expect(await orderRow(orderId)).toMatchObject({
        status: 'SCHEDULED',
        bay_id: bayId,
        cancelled_at: null,
        cancel_reason: null,
      });
      await reopen(orderId).expect(409);

      await cancel(orderId, { reason: 'DUPLICATE' }).expect(200);
      expect(await eventsOf(orderId, CANCELLED)).toHaveLength(2);
    });

    it('WHEN the bay was taken meanwhile THEN the order returns without bay and names it', async () => {
      const day = dayAgo(62);
      const orderId = await scheduleOrder((await newVehicle()).id, day);
      await cancel(orderId, { reason: 'CUSTOMER_CANCELLED' }).expect(200);
      await scheduleOrder((await newVehicle()).id, day);

      const res = await reopen(orderId).expect(200);

      expect(res.body.conflicts.bayName).toBe('Change bay A');
      expect(await orderRow(orderId)).toMatchObject({
        status: 'SCHEDULED',
        bay_id: null,
      });
    });
  });

  describe('scenario 2 and 3: status change and dry run', () => {
    it('commits a status-changed event with the check-in', async () => {
      const vehicle = await newVehicle();
      const orderId = await scheduleOrder(vehicle.id, dayAgo(45));

      await http()
        .post('/api/workshop/orders')
        .set('Authorization', staff)
        .send({
          customerId,
          vehicleId: vehicle.id,
          odometer: 1000,
          fuelLevel: 50,
          scheduledOrderId: orderId,
        })
        .expect(201);

      const events = await eventsOf(orderId, STATUS_CHANGED);
      expect(events).toHaveLength(1);
      expect(events[0].payload).toEqual({
        from_status: 'SCHEDULED',
        to_status: 'INTAKE',
      });
      const order = await tenantPrisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId },
      });
      expect(order.status).toBe('INTAKE');
    });

    it('creates no event and no delivery for the same check-in with dry_run', async () => {
      await createEndpoint();
      const vehicle = await newVehicle();
      const orderId = await scheduleOrder(vehicle.id, dayAgo(46));
      await fanOut();
      const eventsBefore = await tenantPrisma.domainEvent.count({
        where: { tenant_id: tenant.tenantId },
      });
      const deliveriesBefore = await tenantPrisma.webhookDelivery.count({});

      const res = await http()
        .post('/api/workshop/orders?dry_run=true')
        .set('Authorization', staff)
        .send({
          customerId,
          vehicleId: vehicle.id,
          odometer: 1000,
          fuelLevel: 50,
          scheduledOrderId: orderId,
        })
        .expect(201);
      expect(res.body.dry_run).toBe(true);
      await fanOut();

      expect(await eventsOf(orderId, STATUS_CHANGED)).toHaveLength(0);
      expect(
        await tenantPrisma.domainEvent.count({
          where: { tenant_id: tenant.tenantId },
        }),
      ).toBe(eventsBefore);
      expect(await tenantPrisma.webhookDelivery.count({})).toBe(
        deliveriesBefore,
      );
      const order = await tenantPrisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId },
      });
      expect(order.status).toBe('SCHEDULED');
    });
  });

  describe('scenario 4: replay', () => {
    it('delivers the new event types in sequence order to a subscriber that replays', async () => {
      const vehicle = await newVehicle();
      const orderId = await scheduleOrder(vehicle.id, dayAgo(47));
      const first = await tenantPrisma.domainEvent.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId, entity_id: orderId },
        orderBy: { sequence: 'asc' },
      });
      await http()
        .patch(`/api/workshop/orders/${orderId}`)
        .set('Authorization', staff)
        .send({
          bayId: otherBayId,
          scheduledStartAt: `${dayAgo(48)}T10:00:00.000Z`,
          scheduledEndAt: `${dayAgo(48)}T11:00:00.000Z`,
          allowPastStart: true,
        })
        .expect(200);
      await http()
        .post('/api/workshop/orders')
        .set('Authorization', staff)
        .send({
          customerId,
          vehicleId: vehicle.id,
          odometer: 1000,
          fuelLevel: 50,
          scheduledOrderId: orderId,
        })
        .expect(201);
      // The subscriber is created after the events: they are only reachable through replay.
      const endpointId = await createEndpoint();

      const replay = await http()
        .post(`/api/webhook-endpoints/${endpointId}/replay`)
        .set('Authorization', owner)
        .send({ fromSequence: first.sequence.toString() })
        .expect(200);

      // The scheduled event carries the old fixture slot as occurred_at, outside the 30 day replay window.
      expect(replay.body.created).toBe(2);
      const rows = await tenantPrisma.webhookDelivery.findMany({
        where: { endpoint_id: endpointId },
        orderBy: { event_sequence: 'asc' },
      });
      expect(rows.map((row) => row.event_type)).toEqual([
        RESCHEDULED,
        STATUS_CHANGED,
      ]);
    });
  });
});
