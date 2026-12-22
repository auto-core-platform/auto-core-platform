import { jest as esmJest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { io, type Socket } from 'socket.io-client';
import { teardownTestApp } from './test-lifecycle.js';

// The switch syncs Firebase claims; there is no Firebase project in tests.
esmJest.unstable_mockModule('../src/auth/firebase-admin.js', () => ({
  getFirebaseAdminApp: () => ({}),
  getFirebaseAdminAuth: () => ({
    getUser: () => Promise.resolve({ customClaims: {} }),
    setCustomUserClaims: () => Promise.resolve(),
  }),
}));

const { createE2eApp, createE2eTenant } =
  await import('./helpers/e2e-suite.js');
const { PrismaService } = await import('../src/prisma/prisma.service.js');
const { SystemPrismaService } =
  await import('../src/prisma/system-prisma.service.js');
const { cleanupTestTenantGraph } = await import('./tenant-test-utils.js');

type Received = { event: string; payload: Record<string, unknown> };

describe('Tenant switch reaches the other tabs (AUT-3221)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let prisma: InstanceType<typeof PrismaService>;
  let tenantA: Awaited<ReturnType<typeof createE2eTenant>>;
  let tenantB: Awaited<ReturnType<typeof createE2eTenant>>;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    app = await createE2eApp();
    await app.listen(0);
    baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    prisma = app.get(PrismaService);
    tenantA = await createE2eTenant(app, prisma, 'aut3221-a');
    tenantB = await createE2eTenant(app, prisma, 'aut3221-b');

    // The owner of A is also a member of B.
    const systemPrisma = app.get(SystemPrismaService);
    const owner = await systemPrisma.tenantMember.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId },
      select: { user_id: true },
    });
    await systemPrisma.tenantMember.create({
      data: {
        tenant_id: tenantB.tenantId,
        user_id: owner.user_id,
        role: 'ADMIN',
        is_active: true,
      },
    });
  });

  afterAll(async () => {
    sockets.forEach((socket) => socket.disconnect());
    await cleanupTestTenantGraph(prisma, tenantA.tenantId);
    await cleanupTestTenantGraph(prisma, tenantB.tenantId);
    await teardownTestApp(app, prisma);
  });

  async function openTab(token: string) {
    const received: Received[] = [];
    const socket = io(`${baseUrl}/dashboard-realtime`, {
      path: '/api/socket.io',
      transports: ['websocket'],
      reconnection: false,
      auth: { token },
    });
    sockets.push(socket);
    socket.onAny((event: string, payload: Record<string, unknown>) =>
      received.push({ event, payload }),
    );
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });
    return received;
  }

  it('WHEN the user switches tenant THEN every tab of that user is told the new tenant, and nobody else', async () => {
    const tab = await openTab(tenantA.authToken);
    const otherUser = await openTab(tenantB.authToken);

    await request(app.getHttpServer())
      .post('/api/auth/switch-tenant')
      .set('Authorization', `Bearer ${tenantA.authToken}`)
      .send({ tenantId: tenantB.tenantId })
      .expect(200);

    const deadline = Date.now() + 5_000;
    while (tab.length < 2 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(tab.map((entry) => entry.event).sort()).toEqual(['auth:claims_updated', 'site:context_updated']);
    expect(
      tab.find((entry) => entry.event === 'auth:claims_updated')?.payload,
    ).toMatchObject({ activeTenantId: tenantB.tenantId });
    expect(
      tab.find((entry) => entry.event === 'site:context_updated')?.payload,
    ).toMatchObject({ switchedTenantId: tenantB.tenantId });
    expect(otherUser).toEqual([]);
  });
});
