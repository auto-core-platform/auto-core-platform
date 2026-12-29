import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import { AuthService } from '../src/auth/auth.service.js';
import {
  DASHBOARD_ENTITY_UPDATED_EVENT,
  type DashboardEntityUpdatedPayload,
} from '../src/dashboard-realtime/dashboard-events.types.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestEmployee,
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

/**
 * AUT-3186: the open tablet of a mechanic learns about reassigned, changed and cancelled work. The TECH socket still
 * receives events of its own work only (AUT-2508).
 */
describe('Dashboard realtime for the mechanic tablet (AUT-3186 e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createE2eTenant>>;
  let techSocket: Socket;
  let techBearer: string;
  let techEmployeeId = '';
  let colleagueId = '';
  let otherColleagueId = '';
  let siteId = '';
  let customerId = '';
  let vehicleId = '';
  const techEvents: DashboardEntityUpdatedPayload[] = [];

  beforeAll(async () => {
    app = await createE2eApp();
    await app.listen(0);
    const baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    prisma = app.get(PrismaService);
    tenant = await createE2eTenant(app, prisma, 'rt-mechanic');
    techBearer = await createMemberBearer(
      prisma,
      app.get(AuthService),
      { ...tenant, firebaseUid: '', email: '', role: 'TECH' },
      'TECH',
    );
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const techUser = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-tech-${tenant.tenantId}` },
      select: { id: true },
    });
    await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: techUser.id,
          site_id: siteId,
          is_active: true,
        },
      }),
    );
    const employee = (name: string, userId?: string) =>
      runWithTenantContext(tenant.tenantId, () =>
        seedTestEmployee(prisma, {
          tenantId: tenant.tenantId,
          name,
          role: 'MECHANIC',
          ...(userId ? { userId } : {}),
        }),
      );
    techEmployeeId = (await employee('Tablet Mechanic', techUser.id)).id;
    colleagueId = (await employee('Colleague Mechanic')).id;
    otherColleagueId = (await employee('Other Mechanic')).id;
    customerId = (
      await runWithTenantContext(tenant.tenantId, () =>
        tenant.prisma.customer.create({
          data: {
            tenant_id: tenant.tenantId,
            type: 'PRIVATE',
            first_name: 'Tablet',
            last_name: 'Customer',
            email: `rt-mechanic-${Date.now()}@example.com`,
          },
        }),
      )
    ).id;
    vehicleId = (
      await runWithTenantContext(tenant.tenantId, () =>
        tenant.prisma.vehicle.create({
          data: {
            tenant_id: tenant.tenantId,
            make: 'Audi',
            model: 'A4',
            year: 2020,
            vin: `VIN-RT-MECH-${Date.now()}`,
            customer_id: customerId,
          },
        }),
      )
    ).id;
    techSocket = await connect(baseUrl, techBearer);
    techSocket.on(DASHBOARD_ENTITY_UPDATED_EVENT, (payload) => {
      techEvents.push(payload);
    });
  });

  afterAll(async () => {
    techSocket?.disconnect();
    if (tenant) {
      await cleanupTestTenantGraph(prisma, tenant.tenantId);
    }
    if (app) {
      await teardownTestApp(app, prisma);
    }
  });

  async function createOrderWithTask(mechanicId: string | null) {
    const order = await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.workshopOrder.create({
        data: {
          tenant_id: tenant.tenantId,
          order_number: `WO-RT-MECH-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          customer_id: customerId,
          vehicle_id: vehicleId,
          site_id: siteId,
          mechanic_id: mechanicId,
          odometer: 1,
          fuel_level: 1,
          status: 'INTAKE',
        },
      }),
    );
    const task = await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.workshopTask.create({
        data: {
          tenant_id: tenant.tenantId,
          workshop_order_id: order.id,
          title: 'Brakes',
          status: 'NOT_STARTED',
        },
      }),
    );
    return { orderId: order.id, taskId: task.id };
  }

  const assign = (orderId: string, mechanicId: string | null) =>
    request(app.getHttpServer())
      .patch('/api/workshop/board/assign')
      .set('Authorization', `Bearer ${tenant.authToken}`)
      .send({ orderId, mechanicId })
      .expect(200);

  const orderEvents = (orderId: string) =>
    techEvents.filter(
      (event) => event.type === 'WORKSHOP_ORDER' && event.entityId === orderId,
    );

  async function expectOrderEvent(orderId: string) {
    const deadline = Date.now() + 10_000;
    while (orderEvents(orderId).length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(orderEvents(orderId)[0]).toEqual(
      expect.objectContaining({ entityId: orderId, siteId }),
    );
  }

  /** Events of one socket arrive in emit order: an own event is the barrier for everything emitted before it. */
  async function barrier() {
    const { orderId } = await createOrderWithTask(null);
    techEvents.length = 0;
    await assign(orderId, techEmployeeId);
    await expectOrderEvent(orderId);
  }

  it.each([
    ['unassigned work is assigned to the mechanic', () => null],
    ['work of a colleague is moved to the mechanic', () => colleagueId],
  ])('WHEN %s THEN the TECH socket gets the order event', async (_, from) => {
    const { orderId } = await createOrderWithTask(from());
    techEvents.length = 0;

    await assign(orderId, techEmployeeId);

    await expectOrderEvent(orderId);
  });

  it.each([
    ['moved to a colleague', () => colleagueId],
    ['unassigned', () => null],
  ])(
    'WHEN work of the mechanic is %s THEN the TECH socket still gets the order event',
    async (_, to) => {
      const { orderId } = await createOrderWithTask(techEmployeeId);
      techEvents.length = 0;

      await assign(orderId, to());

      await expectOrderEvent(orderId);
    },
  );

  it('WHEN work moves between two colleagues THEN the TECH socket gets nothing about it', async () => {
    const { orderId } = await createOrderWithTask(colleagueId);
    techEvents.length = 0;

    await assign(orderId, otherColleagueId);
    const mine = await createOrderWithTask(techEmployeeId);

    const deadline = Date.now() + 10_000;
    while (
      !techEvents.some((event) => event.entityId === mine.taskId) &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(techEvents.some((event) => event.entityId === mine.taskId)).toBe(
      true,
    );
    expect(orderEvents(orderId)).toEqual([]);
  });

  it('WHEN the order of an open task is cancelled THEN the TECH socket gets the event and the task is gone', async () => {
    await barrier();
    const { orderId, taskId } = await createOrderWithTask(techEmployeeId);
    const getTask = () =>
      request(app.getHttpServer())
        .get(`/api/mechanic/tasks/${taskId}`)
        .set('Authorization', techBearer);
    await getTask().expect(200);
    techEvents.length = 0;

    await request(app.getHttpServer())
      .post(`/api/workshop/orders/${orderId}/cancel`)
      .send({ reason: 'DUPLICATE' })
      .set('Authorization', `Bearer ${tenant.authToken}`)
      .expect(200);

    await expectOrderEvent(orderId);
    await getTask().expect(404);
  });
});
