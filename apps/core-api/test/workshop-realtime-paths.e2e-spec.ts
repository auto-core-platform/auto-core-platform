import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import {
  DASHBOARD_ENTITY_UPDATED_EVENT,
  type DashboardEntityUpdatedPayload,
} from '../src/dashboard-realtime/dashboard-events.types.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  resolveTestMainSiteId,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

async function connect(baseUrl: string, token: string): Promise<Socket> {
  const socket = io(`${baseUrl}/dashboard-realtime`, {
    path: '/api/socket.io',
    transports: ['websocket'],
    reconnection: false,
    auth: { token },
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  return socket;
}

describe('Workshop order realtime paths carry entityId and siteId (AUT-2508 e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createE2eTenant>>;
  let socket: Socket;
  let siteId: string;
  let customerId: string;
  let vehicleId: string;
  let mechanicId: string;
  const events: DashboardEntityUpdatedPayload[] = [];

  beforeAll(async () => {
    app = await createE2eApp();
    await app.listen(0);
    const baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    prisma = app.get(PrismaService);
    tenant = await createE2eTenant(app, prisma, 'rt-wo-paths');
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const customer = await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.customer.create({
        data: {
          tenant_id: tenant.tenantId,
          type: 'PRIVATE',
          first_name: 'Path',
          last_name: 'Tester',
          email: `rt-wo-paths-${Date.now()}@example.com`,
        },
      }),
    );
    customerId = customer.id;
    const vehicle = await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          make: 'Audi',
          model: 'A4',
          year: 2020,
          vin: `VIN-RT-PATHS-${Date.now()}`,
          customer_id: customerId,
        },
      }),
    );
    vehicleId = vehicle.id;
    const mechanic = await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.employee.create({
        data: {
          tenant_id: tenant.tenantId,
          name: 'Path Mechanic',
          role: 'MECHANIC',
          is_active: true,
        },
      }),
    );
    mechanicId = mechanic.id;
    socket = await connect(baseUrl, tenant.authToken);
    socket.on(DASHBOARD_ENTITY_UPDATED_EVENT, (payload) => {
      events.push(payload);
    });
  });

  afterAll(async () => {
    socket?.disconnect();
    if (tenant) {
      await cleanupTestTenantGraph(prisma, tenant.tenantId);
    }
    if (app) {
      await teardownTestApp(app, prisma);
    }
  });

  async function createOrder(status: 'SCHEDULED' | 'INTAKE') {
    return runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.workshopOrder.create({
        data: {
          tenant_id: tenant.tenantId,
          order_number: `WO-RT-PATH-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          customer_id: customerId,
          vehicle_id: vehicleId,
          site_id: siteId,
          odometer: 1,
          fuel_level: 1,
          status,
        },
      }),
    );
  }

  async function waitForOrderEvent(orderId: string) {
    const deadline = Date.now() + 10_000;
    const match = () =>
      events.filter(
        (item) =>
          item.type === 'WORKSHOP_ORDER' &&
          item.action === 'UPDATED' &&
          item.entityId === orderId,
      );
    while (match().length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return match();
  }

  it('WHEN an order is assigned on the board THEN the WORKSHOP_ORDER event carries entityId and siteId', async () => {
    const order = await createOrder('INTAKE');
    events.length = 0;

    await request(app.getHttpServer())
      .patch('/api/workshop/board/assign')
      .set('Authorization', `Bearer ${tenant.authToken}`)
      .send({ orderId: order.id, mechanicId })
      .expect(200);

    const matched = await waitForOrderEvent(order.id);
    expect(matched.length).toBeGreaterThan(0);
    for (const event of matched) {
      expect(event.siteId).toBe(siteId);
    }
  });

  it('WHEN an order is cancelled THEN the WORKSHOP_ORDER event carries entityId and siteId', async () => {
    const order = await createOrder('SCHEDULED');
    events.length = 0;

    await request(app.getHttpServer())
      .post(`/api/workshop/orders/${order.id}/cancel`)
      .set('Authorization', `Bearer ${tenant.authToken}`)
      .expect(200);

    const matched = await waitForOrderEvent(order.id);
    expect(matched.length).toBeGreaterThan(0);
    for (const event of matched) {
      expect(event.siteId).toBe(siteId);
    }
  });

  it('WHEN a board assignment is removed THEN the WORKSHOP_ORDER event carries entityId and siteId', async () => {
    const order = await createOrder('INTAKE');
    events.length = 0;

    await request(app.getHttpServer())
      .patch('/api/workshop/board/assign')
      .set('Authorization', `Bearer ${tenant.authToken}`)
      .send({ orderId: order.id, mechanicId: null })
      .expect(200);

    const matched = await waitForOrderEvent(order.id);
    expect(matched.length).toBeGreaterThan(0);
    for (const event of matched) {
      expect(event.siteId).toBe(siteId);
    }
  });

  it('WHEN an order is rescheduled THEN the WORKSHOP_ORDER event carries entityId and siteId', async () => {
    const bay = await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.bay.create({
        data: {
          tenant_id: tenant.tenantId,
          name: `Path Bay ${Date.now()}`,
          is_active: true,
          sort_order: 1,
          site_id: siteId,
        },
      }),
    );
    // Weekdays only: the workshop is closed on weekends, so a fixed offset would fail on some run days.
    const lastTuesday = new Date();
    lastTuesday.setUTCDate(lastTuesday.getUTCDate() - 14);
    while (lastTuesday.getUTCDay() !== 2) {
      lastTuesday.setUTCDate(lastTuesday.getUTCDate() - 1);
    }
    const weekday = (offset: number) => {
      const day = new Date(lastTuesday);
      day.setUTCDate(day.getUTCDate() + offset);
      return day.toISOString().slice(0, 10);
    };
    await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.workshopOpeningHour.updateMany({
        where: { tenant_id: tenant.tenantId, site_id: siteId },
        data: { is_closed: false, open_time: '06:00', close_time: '20:00' },
      }),
    );
    // A vehicle with a live order cannot be booked again, so this request gets its own vehicle.
    const ownVehicle = await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          make: 'Audi',
          model: 'A6',
          year: 2021,
          vin: `VIN-RT-RESCHED-${Date.now()}`,
          customer_id: customerId,
        },
      }),
    );
    const created = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${tenant.authToken}`)
      .set('x-site-id', siteId)
      .send({
        customerId,
        vehicleId: ownVehicle.id,
        status: 'SCHEDULED',
        bayId: bay.id,
        scheduledStartAt: `${weekday(0)}T08:00:00.000Z`,
        scheduledEndAt: `${weekday(0)}T09:00:00.000Z`,
        allowPastStart: true,
      })
      .expect(201);
    const orderId = created.body.id as string;
    events.length = 0;

    await request(app.getHttpServer())
      .patch(`/api/workshop/orders/${orderId}`)
      .set('Authorization', `Bearer ${tenant.authToken}`)
      .set('x-site-id', siteId)
      .send({
        scheduledStartAt: `${weekday(1)}T10:00:00.000Z`,
        scheduledEndAt: `${weekday(1)}T11:00:00.000Z`,
        allowPastStart: true,
      })
      .expect(200);

    const matched = await waitForOrderEvent(orderId);
    expect(matched.length).toBeGreaterThan(0);
    for (const event of matched) {
      expect(event.siteId).toBe(siteId);
    }
  });
});
