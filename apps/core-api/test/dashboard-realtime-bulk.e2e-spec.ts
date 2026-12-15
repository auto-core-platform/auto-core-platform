import { INestApplication } from '@nestjs/common';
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

describe('Dashboard realtime bulk writes carry entityId (AUT-2508 e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let prisma: PrismaService;
  let tenant: Awaited<ReturnType<typeof createE2eTenant>>;
  let socket: Socket;
  const received: DashboardEntityUpdatedPayload[] = [];

  beforeAll(async () => {
    app = await createE2eApp();
    await app.listen(0);
    baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    prisma = app.get(PrismaService);
    tenant = await createE2eTenant(app, prisma, 'rt-bulk');
    socket = await connect(baseUrl, tenant.authToken);
    socket.on(DASHBOARD_ENTITY_UPDATED_EVENT, (payload) => {
      received.push(payload);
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

  async function createCustomer(label: string) {
    return runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.customer.create({
        data: {
          tenant_id: tenant.tenantId,
          type: 'PRIVATE',
          first_name: label,
          last_name: 'Bulk',
          email: `rt-bulk-${label}-${Date.now()}@example.com`,
        },
      }),
    );
  }

  it('WHEN rows are bulk-updated inside a transaction THEN one UPDATED event per row carries its entityId', async () => {
    const first = await createCustomer('One');
    const second = await createCustomer('Two');
    received.length = 0;

    await runWithTenantContext(tenant.tenantId, () =>
      prisma.$transaction(async (tx) => {
        await tx.customer.updateMany({
          where: { id: { in: [first.id, second.id] } },
          data: { last_name: 'BulkUpdated' },
        });
      }),
    );

    const expected = [first.id, second.id].sort();
    const deadline = Date.now() + 10_000;
    const updatedIds = () =>
      received
        .filter((item) => item.type === 'CUSTOMER' && item.action === 'UPDATED')
        .map((item) => item.entityId)
        .sort();
    while (updatedIds().length < expected.length && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(updatedIds()).toEqual(expected);
  });

  async function bulkUpdateWorkshopRow(
    type: 'WORKSHOP_ORDER' | 'WORKSHOP_TASK' | 'WORKSHOP_TASK_LINE_ITEM',
    kind: 'order' | 'task' | 'line-item',
  ) {
    const customer = await createCustomer('Workshop');
    const vehicle = await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          make: 'Audi',
          model: 'A4',
          year: 2020,
          vin: `VIN-RT-${kind}-${Date.now()}`,
          customer_id: customer.id,
        },
      }),
    );
    const siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    const order = await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.workshopOrder.create({
        data: {
          tenant_id: tenant.tenantId,
          order_number: `WO-RT-${kind}-${Date.now()}`,
          customer_id: customer.id,
          vehicle_id: vehicle.id,
          site_id: siteId,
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
          title: 'Realtime task',
          status: 'NOT_STARTED',
        },
      }),
    );
    const lineItem = await runWithTenantContext(tenant.tenantId, () =>
      tenant.prisma.workshopTaskLineItem.create({
        data: {
          tenant_id: tenant.tenantId,
          workshop_task_id: task.id,
          type: 'PART',
          part_execution_status: 'PENDING_PICK',
          item_no: 'RT-PART',
          description: 'Realtime part',
          quantity: 1,
          unit_price: 1,
        },
      }),
    );
    const expectedId = { order, task, 'line-item': lineItem }[kind].id;
    received.length = 0;

    await runWithTenantContext(tenant.tenantId, () =>
      prisma.$transaction(async (tx) => {
        if (kind === 'order') {
          await tx.workshopOrder.updateMany({
            where: { id: order.id },
            data: { odometer: 2 },
          });
        } else if (kind === 'line-item') {
          await tx.workshopTaskLineItem.updateMany({
            where: { id: lineItem.id },
            data: { description: 'Realtime part renamed' },
          });
        } else {
          await tx.workshopTask.updateMany({
            where: { id: task.id },
            data: { title: 'Realtime task renamed' },
          });
        }
      }),
    );

    const deadline = Date.now() + 10_000;
    const ids = () =>
      received
        .filter((item) => item.type === type && item.action === 'UPDATED')
        .map((item) => item.entityId);
    while (ids().length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(ids()).toEqual([expectedId]);
  }

  it('WHEN a workshop order is changed by a bulk update THEN the WORKSHOP_ORDER event carries the order id', async () => {
    await bulkUpdateWorkshopRow('WORKSHOP_ORDER', 'order');
  });

  it('WHEN a workshop task is changed by a bulk update THEN the WORKSHOP_TASK event carries the task id', async () => {
    await bulkUpdateWorkshopRow('WORKSHOP_TASK', 'task');
  });

  it('WHEN a task line item is changed by a bulk update THEN the WORKSHOP_TASK_LINE_ITEM event carries the line item id', async () => {
    await bulkUpdateWorkshopRow('WORKSHOP_TASK_LINE_ITEM', 'line-item');
  });
});
