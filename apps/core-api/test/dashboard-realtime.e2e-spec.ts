import { INestApplication } from '@nestjs/common';
import { request as httpRequest, type Server as HttpServer } from 'node:http';
import { createConnection, type Socket as NetSocket } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import { AuthService } from '../src/auth/auth.service.js';
import { attachUpgradeSocketErrorHandler } from '../src/common/http/http-security.js';
import {
  DASHBOARD_ENTITY_UPDATED_EVENT,
  type DashboardEntityUpdatedPayload,
} from '../src/dashboard-realtime/dashboard-events.types.js';
import { DASHBOARD_MAX_HTTP_BUFFER_SIZE } from '../src/dashboard-realtime/dashboard.gateway.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const UNRELATED_UPGRADE_PATH = '/api/unrelated-upgrade-path';

async function abortUpgradeOnUnrelatedPath(
  server: HttpServer,
  port: number,
): Promise<void> {
  const upgradedSocket = await new Promise<NetSocket>((resolve) => {
    server.once('upgrade', (_request, socket) => resolve(socket as NetSocket));
    const client = createConnection({ host: '127.0.0.1', port }, () => {
      client.write(
        [
          `GET ${UNRELATED_UPGRADE_PATH} HTTP/1.1`,
          `Host: 127.0.0.1:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
          'Sec-WebSocket-Version: 13',
          '',
          '',
        ].join('\r\n'),
      );
    });
    // The gateway never answers this handshake, so the client side drops.
    client.on('error', () => client.destroy());
  });

  upgradedSocket.destroy(
    Object.assign(new Error('aborted upgrade'), { code: 'ECONNABORTED' }),
  );
}

const POLLING_PATH = '/api/socket.io/?EIO=4&transport=polling';

async function openPollingSession(baseUrl: string): Promise<string> {
  const response = await fetch(`${baseUrl}${POLLING_PATH}`);
  const body = await response.text();
  // Open packet: `0{"sid":"..."}`
  return (JSON.parse(body.slice(1)) as { sid: string }).sid;
}

/**
 * POSTs a polling payload; resolves with the status, or null when the server
 * hung up. `chunked` sends it without Content-Length (streaming accumulation).
 */
function postPollingChunks(
  baseUrl: string,
  sid: string,
  chunks: string[],
  chunked: boolean,
): Promise<number | null> {
  const url = new URL(`${baseUrl}${POLLING_PATH}&sid=${sid}`);
  return new Promise((resolve) => {
    const headers: Record<string, string | number> = {
      'Content-Type': 'text/plain;charset=UTF-8',
    };
    if (!chunked) {
      headers['Content-Length'] = Buffer.byteLength(chunks.join(''));
    }
    const req = httpRequest(url, { method: 'POST', headers }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? null));
      res.on('error', () => resolve(null));
    });
    req.on('error', () => resolve(null));
    for (const chunk of chunks) {
      req.write(chunk);
    }
    req.end();
  });
}

/** The size limit answers 413 or hangs up, and the engine session is gone afterwards. */
async function expectSizeLimitRejection(
  baseUrl: string,
  sid: string,
  status: number | null,
): Promise<void> {
  expect([413, null]).toContain(status);
  const poll = await fetch(`${baseUrl}${POLLING_PATH}&sid=${sid}`);
  expect(poll.status).toBe(400);
}

async function connectRealtimeSocket(
  baseUrl: string,
  token?: string,
  transport: 'websocket' | 'polling' = 'websocket',
): Promise<Socket> {
  const socket = io(`${baseUrl}/dashboard-realtime`, {
    path: '/api/socket.io',
    // The web app's default (Hosting) mode is polling-only, so the JWT handshake is a polling POST.
    transports: [transport],
    ...(transport === 'polling' ? { upgrade: false } : {}),
    reconnection: false,
    ...(token !== undefined ? { auth: { token } } : {}),
  });

  await new Promise<void>((resolve, reject) => {
    const onConnect = () => {
      cleanup();
      resolve();
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const cleanup = () => {
      socket.off('connect', onConnect);
      socket.off('connect_error', onError);
    };
    socket.on('connect', onConnect);
    socket.on('connect_error', onError);
  });

  return socket;
}

function waitForMatchingEvent(
  socket: Socket,
  predicate: (payload: DashboardEntityUpdatedPayload) => boolean,
): Promise<DashboardEntityUpdatedPayload> {
  return new Promise((resolve) => {
    const handler = (payload: DashboardEntityUpdatedPayload) => {
      if (predicate(payload)) {
        socket.off(DASHBOARD_ENTITY_UPDATED_EVENT, handler);
        resolve(payload);
      }
    };
    socket.on(DASHBOARD_ENTITY_UPDATED_EVENT, handler);
  });
}

describe('Dashboard realtime authenticated socket (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let prisma: PrismaService;
  let tenantA: Awaited<ReturnType<typeof createE2eTenant>>;
  let tenantB: Awaited<ReturnType<typeof createE2eTenant>>;
  const openSockets: Socket[] = [];

  beforeAll(async () => {
    app = await createE2eApp();
    await app.listen(0);
    baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');

    prisma = app.get(PrismaService);
    app.get(AuthService);

    tenantA = await createE2eTenant(app, prisma, 'rt-socket-a');
    tenantB = await createE2eTenant(app, prisma, 'rt-socket-b');
  });

  afterEach(() => {
    while (openSockets.length > 0) {
      openSockets.pop()?.disconnect();
    }
  });

  afterAll(async () => {
    if (tenantA) {
      await cleanupTestTenantGraph(prisma, tenantA.tenantId);
    }
    if (tenantB) {
      await cleanupTestTenantGraph(prisma, tenantB.tenantId);
    }
    if (app) {
      await teardownTestApp(app, prisma);
    }
  });

  it.each([
    ['single request with Content-Length', false, 1],
    ['multi-chunk request without Content-Length', true, 6],
  ])(
    'rejects a polling POST over the buffer limit (%s)',
    async (_label, chunked, parts) => {
      const sid = await openPollingSession(baseUrl);
      // A valid engine.io message packet ("4" prefix), so only its size is wrong.
      const total = '4' + 'a'.repeat(DASHBOARD_MAX_HTTP_BUFFER_SIZE + 1024);
      const size = Math.ceil(total.length / parts);
      const chunks = Array.from({ length: parts }, (_, i) =>
        total.slice(i * size, (i + 1) * size),
      );
      const status = await postPollingChunks(baseUrl, sid, chunks, chunked);
      await expectSizeLimitRejection(baseUrl, sid, status);
    },
  );

  it('keeps health and polling handshake working after oversized POSTs', async () => {
    const sid = await openPollingSession(baseUrl);
    const status = await postPollingChunks(
      baseUrl,
      sid,
      ['4' + 'a'.repeat(DASHBOARD_MAX_HTTP_BUFFER_SIZE * 2)],
      true,
    );
    await expectSizeLimitRejection(baseUrl, sid, status);

    const health = await fetch(`${baseUrl}/api/health`);
    expect(health.status).toBe(200);
    expect(await openPollingSession(baseUrl)).toEqual(expect.any(String));
  });

  it('rejects unauthenticated or invalid JWT handshakes', async () => {
    await expect(connectRealtimeSocket(baseUrl)).rejects.toThrow(
      'Unauthorized',
    );
    await expect(
      connectRealtimeSocket(baseUrl, 'not-a-valid-jwt'),
    ).rejects.toThrow('Unauthorized');
  });

  it('emits to the tenant room only after commit when data is readable, and isolates other tenants', async () => {
    const socketA = await connectRealtimeSocket(baseUrl, tenantA.authToken);
    const socketB = await connectRealtimeSocket(baseUrl, tenantB.authToken);
    openSockets.push(socketA, socketB);

    const receivedA: DashboardEntityUpdatedPayload[] = [];
    const receivedB: DashboardEntityUpdatedPayload[] = [];
    socketA.on(DASHBOARD_ENTITY_UPDATED_EVENT, (payload) => {
      receivedA.push(payload);
    });
    socketB.on(DASHBOARD_ENTITY_UPDATED_EVENT, (payload) => {
      receivedB.push(payload);
    });

    const eventOnAPromise = waitForMatchingEvent(
      socketA,
      (payload) => payload.type === 'CUSTOMER' && payload.action === 'CREATED',
    ).then(async (payload) => {
      const committedRow = await tenantA.prisma.customer.findFirst({
        where: { id: payload.entityId, tenant_id: tenantA.tenantId },
      });
      return { payload, committedRow };
    });

    const createdCustomer = await runWithTenantContext(tenantA.tenantId, () =>
      prisma.$transaction(async (tx) => {
        const customer = await tx.customer.create({
          data: {
            tenant_id: tenantA.tenantId,
            type: 'PRIVATE',
            first_name: 'Committed',
            last_name: 'Realtime',
            email: `rt-commit-${Date.now()}@example.com`,
          },
        });

        // Before the transaction commits, no realtime event has been emitted.
        expect(receivedA).toEqual([]);
        return customer;
      }),
    );

    const { payload, committedRow } = await eventOnAPromise;
    expect(payload).toEqual(
      expect.objectContaining({
        type: 'CUSTOMER',
        action: 'CREATED',
        entityId: createdCustomer.id,
      }),
    );
    expect(committedRow?.id).toBe(createdCustomer.id);

    // Trigger a committed write on tenant B and wait for its own event as a
    // deterministic barrier proving tenant A's event never crossed into B's room.
    const eventOnBPromise = waitForMatchingEvent(
      socketB,
      (item) => item.type === 'CUSTOMER' && item.action === 'CREATED',
    );
    const tenantBCustomer = await runWithTenantContext(tenantB.tenantId, () =>
      tenantB.prisma.customer.create({
        data: {
          tenant_id: tenantB.tenantId,
          type: 'PRIVATE',
          first_name: 'Isolated',
          last_name: 'TenantB',
          email: `rt-tenantb-${Date.now()}@example.com`,
        },
      }),
    );
    const payloadB = await eventOnBPromise;
    expect(payloadB.entityId).toBe(tenantBCustomer.id);
    expect(receivedB.map((item) => item.entityId)).not.toContain(
      createdCustomer.id,
    );
  });

  it('drops buffered events when an interactive transaction rolls back', async () => {
    const socketA = await connectRealtimeSocket(baseUrl, tenantA.authToken);
    openSockets.push(socketA);

    const receivedA: DashboardEntityUpdatedPayload[] = [];
    socketA.on(DASHBOARD_ENTITY_UPDATED_EVENT, (payload) => {
      receivedA.push(payload);
    });

    let rolledBackCustomerId = '';
    await expect(
      runWithTenantContext(tenantA.tenantId, () =>
        prisma.$transaction(async (tx) => {
          const customer = await tx.customer.create({
            data: {
              tenant_id: tenantA.tenantId,
              type: 'PRIVATE',
              first_name: 'RolledBack',
              last_name: 'Realtime',
              email: `rt-rollback-${Date.now()}@example.com`,
            },
          });
          rolledBackCustomerId = customer.id;
          throw new Error('force rollback');
        }),
      ),
    ).rejects.toThrow('force rollback');

    // Commit a sentinel write so we wait on a real post-commit event rather than a sleep.
    const sentinelPromise = waitForMatchingEvent(
      socketA,
      (item) => item.type === 'CUSTOMER' && item.action === 'CREATED',
    );
    const sentinelCustomer = await runWithTenantContext(tenantA.tenantId, () =>
      tenantA.prisma.customer.create({
        data: {
          tenant_id: tenantA.tenantId,
          type: 'PRIVATE',
          first_name: 'Sentinel',
          last_name: 'Committed',
          email: `rt-sentinel-${Date.now()}@example.com`,
        },
      }),
    );
    const sentinelPayload = await sentinelPromise;

    expect(sentinelPayload.entityId).toBe(sentinelCustomer.id);
    expect(receivedA.map((item) => item.entityId)).toEqual([
      sentinelCustomer.id,
    ]);
    expect(receivedA.map((item) => item.entityId)).not.toContain(
      rolledBackCustomerId,
    );
  });

  it.each(['websocket', 'polling'] as const)(
    'accepts a gateway upgrade and emits events over %s after an aborted upgrade on another path',
    async (transport) => {
    let releaseWarning: ((message: string) => void) | undefined;
    const warningLogged = new Promise<string>((resolve) => {
      releaseWarning = resolve;
    });
    const httpServer = app.getHttpServer() as HttpServer;
    attachUpgradeSocketErrorHandler(httpServer, {
      warn: (message) => releaseWarning?.(message),
    });
    await abortUpgradeOnUnrelatedPath(
      httpServer,
      Number(new URL(baseUrl).port),
    );

    const warning = await warningLogged;
    expect(warning).toContain('ECONNABORTED');
    expect(warning).not.toContain('127.0.0.1');

    const socket = await connectRealtimeSocket(
      baseUrl,
      tenantA.authToken,
      transport,
    );
    openSockets.push(socket);

    const emittedEvent = waitForMatchingEvent(
      socket,
      (payload) => payload.type === 'CUSTOMER' && payload.action === 'CREATED',
    );
    const customer = await runWithTenantContext(tenantA.tenantId, () =>
      tenantA.prisma.customer.create({
        data: {
          tenant_id: tenantA.tenantId,
          type: 'PRIVATE',
          first_name: 'AfterAbort',
          last_name: 'Realtime',
          email: `rt-abort-${Date.now()}@example.com`,
        },
      }),
    );
    const payload = await emittedEvent;

    expect(payload.entityId).toBe(customer.id);
    },
  );
});
