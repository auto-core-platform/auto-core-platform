import { INestApplication } from '@nestjs/common';
import { io, type Socket } from 'socket.io-client';
import { AuthService } from '../src/auth/auth.service.js';
import { DashboardGateway } from '../src/dashboard-realtime/dashboard.gateway.js';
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

async function waitFor(condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!condition() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expect(condition()).toBe(true);
}

describe('Dashboard realtime audience (AUT-2508 e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createE2eTenant>>;
  let adminSocket: Socket;
  let techSocket: Socket;
  const adminEvents: DashboardEntityUpdatedPayload[] = [];
  const techEvents: DashboardEntityUpdatedPayload[] = [];

  beforeAll(async () => {
    app = await createE2eApp();
    await app.listen(0);
    const baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    prisma = app.get(PrismaService);
    tenant = await createE2eTenant(app, prisma, 'rt-audience');
    const techBearer = await createMemberBearer(
      prisma,
      app.get(AuthService),
      { ...tenant, firebaseUid: '', email: '', role: 'TECH' },
      'TECH',
    );
    // R30: a TECH receives the events of the sites it has an active membership in.
    const mainSiteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const techMember = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-tech-${tenant.tenantId}` },
      select: { id: true },
    });
    await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: techMember.id,
          site_id: mainSiteId,
          is_active: true,
        },
      }),
    );
    adminSocket = await connect(baseUrl, tenant.authToken);
    techSocket = await connect(baseUrl, techBearer);
    adminSocket.on(DASHBOARD_ENTITY_UPDATED_EVENT, (payload) => {
      adminEvents.push(payload);
    });
    techSocket.on(DASHBOARD_ENTITY_UPDATED_EVENT, (payload) => {
      techEvents.push(payload);
    });
  });

  afterAll(async () => {
    adminSocket?.disconnect();
    techSocket?.disconnect();
    if (tenant) {
      await cleanupTestTenantGraph(prisma, tenant.tenantId);
    }
    if (app) {
      await teardownTestApp(app, prisma);
    }
  });

  let techEmployeeId = '';
  let siteId = '';
  let customerId = '';
  let vehicleId = '';
  let orderId = '';

  it('WHEN office data and an order without mechanic change THEN the office socket gets the events with entityId and siteId', async () => {
    const techUser = await prisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-tech-${tenant.tenantId}` },
      select: { id: true },
    });
    techEmployeeId = (
      await runWithTenantContext(tenant.tenantId, () =>
        seedTestEmployee(prisma, {
          tenantId: tenant.tenantId,
          name: 'Audience Mechanic',
          role: 'MECHANIC',
          userId: techUser.id,
        }),
      )
    ).id;
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    customerId = (
      await runWithTenantContext(tenant.tenantId, () =>
        tenant.prisma.customer.create({
          data: {
            tenant_id: tenant.tenantId,
            type: 'PRIVATE',
            first_name: 'Audience',
            last_name: 'Customer',
            email: `rt-audience-${Date.now()}@example.com`,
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
            vin: `VIN-AUD-${Date.now()}`,
            customer_id: customerId,
          },
        }),
      )
    ).id;
    orderId = (
      await runWithTenantContext(tenant.tenantId, () =>
        tenant.prisma.workshopOrder.create({
          data: {
            tenant_id: tenant.tenantId,
            order_number: `WO-AUD-${Date.now()}`,
            customer_id: customerId,
            vehicle_id: vehicleId,
            site_id: siteId,
            odometer: 1,
            fuel_level: 1,
            status: 'INTAKE',
          },
        }),
      )
    ).id;

    await waitFor(() =>
      adminEvents.some(
        (event) =>
          event.type === 'WORKSHOP_ORDER' && event.entityId === orderId,
      ),
    );
    const adminTypes = new Set(adminEvents.map((event) => event.type));
    expect(adminTypes.has('CUSTOMER')).toBe(true);
    expect(adminTypes.has('VEHICLE')).toBe(true);
    expect(
      adminEvents.find((event) => event.type === 'WORKSHOP_ORDER'),
    ).toEqual(expect.objectContaining({ entityId: orderId, siteId }));
  });

  it('WHEN the office events have all arrived THEN the TECH socket has received none of them', () => {
    expect(adminEvents.length).toBeGreaterThanOrEqual(3);
    expect(techEvents).toEqual([]);
  });

  it('WHEN the TECH socket is connected THEN it sits in its TECH user room', async () => {
    const rooms = await app
      .get(DashboardGateway)
      .server.in(`techuser_${siteId}:e2e-tech-${tenant.tenantId}`)
      .fetchSockets();
    expect(rooms).toHaveLength(1);
    expect(rooms[0].rooms.has(`tech_${tenant.tenantId}`)).toBe(true);
  });

  it('WHEN a task of the TECH is created THEN the TECH socket gets exactly that event with entityId and siteId, and nothing from before', async () => {
    const task = await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.workshopTask.create({
        data: {
          tenant_id: tenant.tenantId,
          workshop_order_id: orderId,
          mechanic_id: techEmployeeId,
          title: 'Own task',
          status: 'NOT_STARTED',
        },
      }),
    );

    const routing = await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.workshopTask.findFirstOrThrow({
        where: { id: task.id },
        select: {
          workshop_order: { select: { site_id: true } },
          mechanic: { select: { user: { select: { firebaseUid: true } } } },
        },
      }),
    );
    expect(routing.workshop_order.site_id).toBe(siteId);
    expect(routing.mechanic?.user?.firebaseUid).toBe(
      `e2e-tech-${tenant.tenantId}`,
    );

    await waitFor(() =>
      adminEvents.some(
        (event) => event.type === 'WORKSHOP_TASK' && event.entityId === task.id,
      ),
    );
    await waitFor(() =>
      techEvents.some(
        (event) => event.type === 'WORKSHOP_TASK' && event.entityId === task.id,
      ),
    );

    // Events of one socket arrive in emit order: the own-task event is the barrier for everything before it.
    expect(techEvents.map((event) => event.type)).toEqual(['WORKSHOP_TASK']);
    const ownTaskEvent = techEvents[0];
    expect(ownTaskEvent).toEqual(
      expect.objectContaining({ entityId: task.id, siteId }),
    );
    expect(Object.keys(ownTaskEvent)).not.toContain('techRecipients');
  });
});
