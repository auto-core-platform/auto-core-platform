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
});
