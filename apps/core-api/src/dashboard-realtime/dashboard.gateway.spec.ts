import { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';
import type { Socket, Server } from 'socket.io';
import { jest } from '@jest/globals';
import type { AuthService } from '../auth/auth.service.js';
import type { SiteContextService } from '../site/site-context.service.js';
import type { TenantAuthenticatedUser } from '../auth/types/authenticated-user.js';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import {
  AUTH_CLAIMS_UPDATED_EVENT,
  DASHBOARD_ENTITY_UPDATED_EVENT,
  SITE_ACCESS_SCOPE_UPDATED_EVENT,
  SITE_CONTEXT_UPDATED_EVENT,
  STOCK_TRANSFER_UPDATED_EVENT,
  type AuthClaimsUpdatedPayload,
  type DashboardEntityUpdatedPayload,
  type SiteAccessScopeUpdatedPayload,
  type SiteContextUpdatedPayload,
} from './dashboard-events.types.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';
const mockCreateAdapter = jest.fn(() => 'mock-redis-adapter');

const mockPubQuit = jest.fn<() => Promise<string>>().mockResolvedValue('OK');
const mockPubConnect = jest.fn<() => Promise<string>>().mockResolvedValue('OK');
const mockSubQuit = jest.fn<() => Promise<string>>().mockResolvedValue('OK');
const mockSubConnect = jest.fn<() => Promise<string>>().mockResolvedValue('OK');
const mockPubOn = jest.fn();
const mockSubOn = jest.fn();

jest.unstable_mockModule('@socket.io/redis-adapter', () => ({
  createAdapter: mockCreateAdapter,
}));

const mockRedis = jest.fn().mockImplementation(function () {
  return {
    duplicate: jest.fn().mockReturnValue({
      on: mockSubOn,
      connect: mockSubConnect,
      quit: mockSubQuit,
    }),
    on: mockPubOn,
    connect: mockPubConnect,
    quit: mockPubQuit,
  };
});
jest.unstable_mockModule('ioredis', () => ({ Redis: mockRedis }));

const mockWaitForRunningCronJobs = jest.fn(() => Promise.resolve());

jest.unstable_mockModule('../scheduler/cron-job-advisory-lock.js', () => ({
  waitForRunningCronJobs: mockWaitForRunningCronJobs,
  withCronJobLock: jest.fn(),
}));

const { createAdapter } = await import('@socket.io/redis-adapter');
const { Redis } = await import('ioredis');
const {
  DashboardGateway,
  DEFAULT_MAX_CONNECTION_AGE_MS,
  attachEngineConnectionErrorLogging,
  buildStockTransferPayload,
  createWebSocketOriginCheck,
  jitterConnectionAgeMs,
  resolveMaxConnectionAgeMs,
  describeEngineConnectionError,
  extractBearerToken,
  formatAuthHeader,
} = await import('./dashboard.gateway.js');
const {
  REDIS_CONNECT_TIMEOUT_MS,
  connectRedisClients,
  resolveRedisUrl,
  reassignSocketSiteRoom,
  redactTransferForSockets,
} = await import('./dashboard-redis.adapter.js');
const { resolveCorsOrigins } = await import('../common/http/cors-origins.js');

describe('engine.io connection error logging', () => {
  it('describes a session-id mismatch without exposing the session id', () => {
    const description = describeEngineConnectionError({
      code: 1,
      message: 'Session ID unknown',
      context: { sid: 'session-secret' },
      req: {
        url: '/api/socket.io/?EIO=4&transport=polling&sid=session-secret',
        headers: {},
      },
    });

    expect(description).toEqual({
      type: 'ws_engine_connection_error',
      code: 1,
      message: 'Session ID unknown',
      reason: null,
      transport: 'polling',
      hasSid: true,
      upgradeHeader: false,
    });
    expect(JSON.stringify(description)).not.toContain('session-secret');
  });

  it('reports the requested transport and whether an upgrade was attempted', () => {
    const description = describeEngineConnectionError({
      code: 3,
      message: 'Bad request',
      context: { name: 'TRANSPORT_HANDSHAKE_ERROR' },
      req: {
        url: '/api/socket.io/?EIO=4&transport=websocket',
        headers: { upgrade: 'websocket' },
      },
    });

    expect(description).toMatchObject({
      code: 3,
      reason: 'TRANSPORT_HANDSHAKE_ERROR',
      transport: 'websocket',
      hasSid: false,
      upgradeHeader: true,
    });
  });

  it('logs one structured warning for each engine.io connection error on the root server', () => {
    const engine = new EventEmitter();
    const root = { adapter: jest.fn(), engine } as unknown as Server;
    const logger = { warn: jest.fn() } as unknown as Logger;

    attachEngineConnectionErrorLogging(root, logger);
    engine.emit('connection_error', {
      code: 1,
      message: 'Session ID unknown',
      context: { sid: 'session-secret' },
      req: {
        url: '/api/socket.io/?EIO=4&transport=websocket&sid=session-secret',
        headers: { upgrade: 'websocket' },
      },
    });

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('"type":"ws_engine_connection_error"'),
    );
  });

  it('reaches the root engine when Nest passes a namespace, which has no engine of its own', () => {
    const engine = new EventEmitter();
    const root = { adapter: jest.fn(), engine } as unknown as Server;
    const namespace = { server: root, adapter: {} } as unknown as Server;
    const logger = { warn: jest.fn() } as unknown as Logger;

    attachEngineConnectionErrorLogging(namespace, logger);
    engine.emit('connection_error', {
      code: 1,
      message: 'Session ID unknown',
      context: { sid: 'session-secret' },
      req: {
        url: '/api/socket.io/?EIO=4&transport=polling&sid=session-secret',
        headers: {},
      },
    });

    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('wires engine connection errors into the gateway logger when afterInit receives a namespace', () => {
    const engine = new EventEmitter();
    const root = { adapter: jest.fn(), engine } as unknown as Server;
    const namespace = {
      server: root,
      adapter: {},
      use: jest.fn(),
    } as unknown as Server;
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    const authService = { authenticateBearerToken: jest.fn() };
    const namespaceGateway = new DashboardGateway(
      authService as unknown as AuthService,
      asFake<PermissionResolver>({}),
    );

    try {
      namespaceGateway.afterInit(namespace, '');
      engine.emit('connection_error', {
        code: 3,
        message: 'Bad request',
        context: { name: 'TRANSPORT_HANDSHAKE_ERROR' },
        req: { url: '/api/socket.io/?EIO=4&transport=websocket', headers: {} },
      });

      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('"reason":"TRANSPORT_HANDSHAKE_ERROR"'),
      );
    } finally {
      warn.mockRestore();
    }
  });

  it('ignores servers that expose no root engine', () => {
    const logger = { warn: jest.fn() } as unknown as Logger;

    expect(() =>
      attachEngineConnectionErrorLogging({} as unknown as Server, logger),
    ).not.toThrow();
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe('resolveRedisUrl', () => {
  it('returns undefined when REDIS_URL is undefined or empty', () => {
    expect(resolveRedisUrl(undefined)).toBeUndefined();
    expect(resolveRedisUrl('')).toBeUndefined();
    expect(resolveRedisUrl('   ')).toBeUndefined();
  });

  it('returns trimmed URL when REDIS_URL is provided', () => {
    expect(resolveRedisUrl('  redis://10.0.0.3:6379  ')).toBe(
      'redis://10.0.0.3:6379',
    );
  });
});

describe('resolveCorsOrigins', () => {
  it('falls back to localhost dev origins when FRONTEND_URL is unset outside production', () => {
    expect(resolveCorsOrigins(undefined, 'development')).toEqual([
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ]);
  });

  it('uses configured origins when FRONTEND_URL is provided', () => {
    expect(
      resolveCorsOrigins(
        'http://localhost:5173,https://app.example.com',
        'development',
      ),
    ).toEqual(['http://localhost:5173', 'https://app.example.com']);
  });
});

describe('DashboardGateway socket CORS (AUT-747)', () => {
  const gatewayOptions = Reflect.getMetadata(
    'websockets:gateway_options',
    DashboardGateway,
  ) as {
    namespace: string;
    path: string;
    cors: { origin: string[]; credentials: boolean };
  };

  it('allows exactly the configured web origins with credentials, so the browser can reach core-api directly', () => {
    expect(gatewayOptions.cors.credentials).toBe(true);
    expect(gatewayOptions.cors.origin).toEqual(resolveCorsOrigins());
    expect(Array.isArray(gatewayOptions.cors.origin)).toBe(true);
  });

  it('never allows a wildcard origin', () => {
    expect(gatewayOptions.cors.origin).not.toContain('*');
    expect(
      gatewayOptions.cors.origin.every((origin) =>
        /^https?:\/\/[^*]+$/.test(origin),
      ),
    ).toBe(true);
  });

  it('checks the Origin of WebSocket handshakes, which CORS does not cover', () => {
    const options = gatewayOptions as unknown as { allowRequest?: unknown };
    expect(typeof options.allowRequest).toBe('function');
  });

  it('serves the dashboard namespace on the path the client uses', () => {
    expect(gatewayOptions.namespace).toBe('/dashboard-realtime');
    expect(gatewayOptions.path).toBe('/api/socket.io');
  });
});

describe('WebSocket origin check (AUT-747)', () => {
  const check = createWebSocketOriginCheck(['https://app.example.com']);
  const decide = (url: string, origin?: string) => {
    let result: boolean | undefined;
    check(
      { url, headers: origin === undefined ? {} : { origin } },
      (_err, ok) => {
        result = ok;
      },
    );
    return result;
  };
  const ws = '/api/socket.io/?EIO=4&transport=websocket';

  it('lets a WebSocket handshake from an allowed origin through', () => {
    expect(decide(ws, 'https://app.example.com')).toBe(true);
  });

  it('rejects a WebSocket handshake from another origin, including a lookalike and a different scheme', () => {
    expect(decide(ws, 'https://evil.example.com')).toBe(false);
    expect(decide(ws, 'https://app.example.com.evil.com')).toBe(false);
    expect(decide(ws, 'http://app.example.com')).toBe(false);
    expect(decide(ws, 'null')).toBe(false);
  });

  it('does not touch a handshake without an Origin header (not a browser page; the token still decides) or polling (CORS decides)', () => {
    expect(decide(ws)).toBe(true);
    expect(
      decide(
        '/api/socket.io/?EIO=4&transport=polling',
        'https://evil.example.com',
      ),
    ).toBe(true);
  });
});

describe('session maximum age (AUT-747)', () => {
  it('defaults to 30 minutes, reads the environment value, and 0 turns it off', () => {
    expect(resolveMaxConnectionAgeMs(undefined)).toBe(
      DEFAULT_MAX_CONNECTION_AGE_MS,
    );
    expect(resolveMaxConnectionAgeMs('')).toBe(DEFAULT_MAX_CONNECTION_AGE_MS);
    expect(resolveMaxConnectionAgeMs('not a number')).toBe(
      DEFAULT_MAX_CONNECTION_AGE_MS,
    );
    expect(resolveMaxConnectionAgeMs('-5')).toBe(DEFAULT_MAX_CONNECTION_AGE_MS);
    expect(resolveMaxConnectionAgeMs('120000')).toBe(120_000);
    expect(resolveMaxConnectionAgeMs('0')).toBe(0);
  });

  it('shortens each session by up to 10% so reconnects do not arrive together', () => {
    expect(jitterConnectionAgeMs(1000, () => 0)).toBe(900);
    expect(jitterConnectionAgeMs(1000, () => 1)).toBe(1000);
  });

  describe('on a live gateway', () => {
    const originalAge = process.env.REALTIME_MAX_CONNECTION_AGE_MS;

    beforeEach(() => {
      jest.useFakeTimers();
      process.env.REALTIME_MAX_CONNECTION_AGE_MS = '60000';
    });

    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
      if (originalAge === undefined) {
        delete process.env.REALTIME_MAX_CONNECTION_AGE_MS;
      } else {
        process.env.REALTIME_MAX_CONNECTION_AGE_MS = originalAge;
      }
    });

    function liveGateway(siteContext?: SiteContextService) {
      const gateway = new DashboardGateway(
        asFake<AuthService>({
          authenticateBearerToken:
            jest.fn<
              (authorizationHeader?: string) => Promise<TenantAuthenticatedUser>
            >(),
        }),
        asFake<PermissionResolver>({
          resolveMemberAccess: jest
            .fn<PermissionResolver['resolveMemberAccess']>()
            .mockResolvedValue({ role: 'ADMIN', permissions: new Set() }),
        }),
        siteContext,
      );
      const server = asFake<Server>({
        use: jest.fn<(fn: unknown) => Server>(),
        engine: new EventEmitter() as unknown as Server['engine'],
      });
      gateway.afterInit(server, '');
      return gateway;
    }

    it('closes a session once it reaches the maximum age, so the client reconnects with a new handshake', async () => {
      const gateway = liveGateway();
      const client = createClient();
      client.data = { tenantId: 'tenant-a', userId: 'user-1' };

      await gateway.handleConnection(client);
      jest.advanceTimersByTime(53_999);
      expect(client.disconnect).not.toHaveBeenCalled();

      jest.advanceTimersByTime(6_001);
      expect(client.disconnect).toHaveBeenCalledWith(true);
    });

    it('arms the max-age timer before the site resolution finishes', async () => {
      const resolveSiteId = jest
        .fn<SiteContextService['resolveSiteId']>()
        .mockReturnValue(new Promise<string | null>(() => undefined));
      const gateway = liveGateway(
        asFake<SiteContextService>({ resolveSiteId }),
      );
      const client = createClient();
      client.data = { tenantId: 'tenant-a', userId: 'user-1' };

      void gateway.handleConnection(client);
      await jest.advanceTimersByTimeAsync(0);
      expect(resolveSiteId).toHaveBeenCalledTimes(1);
      expect(jest.getTimerCount()).toBe(1);
      jest.advanceTimersByTime(60_000);
      expect(client.disconnect).toHaveBeenCalledWith(true);
    });

    it('does not reject, logs ws_site_resolve_failed and disconnects when the site resolution fails', async () => {
      const resolveSiteId = jest
        .fn<SiteContextService['resolveSiteId']>()
        .mockRejectedValue(new Error('P2024 pool timeout'));
      const gateway = liveGateway(
        asFake<SiteContextService>({ resolveSiteId }),
      );
      const warnSpy = jest.spyOn(Logger.prototype, 'warn');
      const debugSpy = jest.spyOn(Logger.prototype, 'debug');
      const client = createClient();
      client.data = { tenantId: 'tenant-a', userId: 'user-1' };

      await expect(gateway.handleConnection(client)).resolves.toBeUndefined();

      expect(client.disconnect).toHaveBeenCalledWith(true);
      const warned = warnSpy.mock.calls.map((c) => JSON.parse(c[0] as string));
      expect(warned).toContainEqual({
        type: 'ws_site_resolve_failed',
        socketId: 'socket-1',
        tenantId: 'tenant-a',
        userId: 'user-1',
        error: 'P2024 pool timeout',
      });
      expect(
        debugSpy.mock.calls.some((c) => String(c[0]).includes('ws_connect')),
      ).toBe(false);
    });

    it('does not close a session that already disconnected', async () => {
      const gateway = liveGateway();
      const client = createClient();
      client.data = { tenantId: 'tenant-a', userId: 'user-1' };

      await gateway.handleConnection(client);
      gateway.handleDisconnect(client);
      jest.advanceTimersByTime(120_000);

      expect(client.disconnect).not.toHaveBeenCalled();
    });

    it('keeps sessions open when the maximum age is 0', async () => {
      process.env.REALTIME_MAX_CONNECTION_AGE_MS = '0';
      const gateway = liveGateway();
      const client = createClient();
      client.data = { tenantId: 'tenant-a', userId: 'user-1' };

      await gateway.handleConnection(client);
      jest.advanceTimersByTime(24 * 60 * 60 * 1000);

      expect(client.disconnect).not.toHaveBeenCalled();
    });
  });
});

describe('extractBearerToken and formatAuthHeader', () => {
  it('extracts token and trims whitespace', () => {
    expect(extractBearerToken('  abc  ')).toBe('abc');
    expect(extractBearerToken(undefined)).toBeNull();
    expect(extractBearerToken('')).toBeNull();
    expect(extractBearerToken('   ')).toBeNull();
    expect(extractBearerToken(123)).toBeNull();
  });

  it('formats bearer authorization header properly', () => {
    expect(formatAuthHeader('abc')).toBe('Bearer abc');
    expect(formatAuthHeader('Bearer xyz')).toBe('Bearer xyz');
  });
});

describe('reassignSocketSiteRoom', () => {
  it('joins the new site room and keeps the other authorized site rooms (AUT-2508)', () => {
    const mockSocket = {
      rooms: new Set(['tenant_t1', 'user_u1', 'site_old']),
      leave: jest.fn(),
      join: jest.fn(),
      data: {} as Record<string, unknown>,
    };

    reassignSocketSiteRoom(mockSocket as any, 'new_site');

    expect(mockSocket.leave).not.toHaveBeenCalled();
    expect(mockSocket.join).toHaveBeenCalledWith('site_new_site');
    expect(mockSocket.data.activeSiteId).toBe('new_site');
  });

  it('only clears the active site when the new site is null', () => {
    const mockSocket = {
      rooms: new Set(['site_old']),
      leave: jest.fn(),
      join: jest.fn(),
      data: {} as Record<string, unknown>,
    };

    reassignSocketSiteRoom(mockSocket as any, null);

    expect(mockSocket.leave).not.toHaveBeenCalled();
    expect(mockSocket.join).not.toHaveBeenCalled();
    expect(mockSocket.data.activeSiteId).toBeNull();
  });
});

describe('redactTransferForSockets and buildStockTransferPayload', () => {
  it('nullifies sourceLocationId on lines when redacting transfer', () => {
    const transfer = {
      id: 'tx-1',
      lines: [
        {
          id: 'l-1',
          sourceLocationId: 'loc-1',
          fromBinCode: 'A-01',
          fromBinName: 'Regal A',
          qty: 5,
        },
        { id: 'l-2', sourceLocationId: 'loc-2', qty: 10 },
      ],
    };
    const redacted = redactTransferForSockets(transfer);
    // AUT-2752: the source bin code and name go with the id.
    expect(redacted.lines).toEqual([
      {
        id: 'l-1',
        sourceLocationId: null,
        fromBinCode: null,
        fromBinName: null,
        sourceBins: null,
        availableQty: null,
        availableByBin: null,
        qty: 5,
      },
      {
        id: 'l-2',
        sourceLocationId: null,
        fromBinCode: null,
        fromBinName: null,
        sourceBins: null,
        availableQty: null,
        availableByBin: null,
        qty: 10,
      },
    ]);
  });

  it('builds stock transfer payload with or without source bin', () => {
    const input = {
      fromSiteId: 'site-a',
      toSiteId: 'site-b',
      action: 'UPDATED' as const,
      transfer: { id: 'tx-1', lines: [{ sourceLocationId: 'loc-1' }] },
      recipients: [],
    };
    const full = buildStockTransferPayload(input, true);
    expect((full.transfer as any).lines[0].sourceLocationId).toBe('loc-1');

    const redacted = buildStockTransferPayload(input, false);
    expect((redacted.transfer as any).lines[0].sourceLocationId).toBeNull();
  });

  it('sets requestedByMe only for the matching database user id', () => {
    const input = {
      fromSiteId: 'site-a',
      toSiteId: 'site-b',
      action: 'UPDATED' as const,
      transfer: { id: 'tx-1', requestedByUserId: 'db-1' },
      recipients: [],
    };
    const own = buildStockTransferPayload(input, true, undefined, 't', 'db-1');
    const other = buildStockTransferPayload(
      input,
      true,
      undefined,
      't',
      'db-2',
    );
    const none = buildStockTransferPayload(input, true);
    expect(own.transfer.requestedByMe).toBe(true);
    expect(other.transfer.requestedByMe).toBe(false);
    expect(none.transfer.requestedByMe).toBe(false);
  });
});

type RemoteSocketFake = Awaited<
  ReturnType<ReturnType<Server['in']>['fetchSockets']>
>[number];

function createClient(token?: string): Socket {
  const rooms = new Set<string>();
  return asFake<Socket>({
    rooms,
    leave: jest.fn<(room: string) => Promise<void>>(async (room: string) => {
      rooms.delete(room);
    }),
    id: 'socket-1',
    once: jest.fn<Socket['once']>(),
    conn: asFake<Socket['conn']>({
      once: jest.fn<Socket['conn']['once']>(),
      readyState: 'open',
    }),
    handshake: {
      headers: {},
      time: '',
      address: '',
      xdomain: false,
      secure: false,
      issued: 0,
      url: '',
      query: {},
      auth: token ? { token } : {},
    },
    join: jest.fn<(room: string) => Promise<void>>(async (room: string) => {
      rooms.add(room);
    }),
    disconnect: jest.fn<(close?: boolean) => Socket>(),
    data: {},
  });
}

describe('DashboardGateway', () => {
  let authService: {
    authenticateBearerToken: jest.Mock<
      (
        authorizationHeader?: string,
        options?: { checkRevoked?: boolean },
      ) => Promise<TenantAuthenticatedUser>
    >;
    verifiedTokenSubject: jest.Mock<() => Promise<string | undefined>>;
  };
  let siteContext: jest.Mocked<
    Pick<SiteContextService, 'resolveSiteId' | 'listAuthorizedSiteIds'>
  >;
  const findMembers = jest.fn<() => Promise<object[]>>();
  const findMember = jest.fn<() => Promise<object | null>>();
  const permissions = new PermissionResolver({
    tenantMember: { findMany: findMembers, findFirst: findMember },
  } as never);
  let gateway: InstanceType<typeof DashboardGateway>;
  const createGateway = () =>
    new DashboardGateway(
      asFake<AuthService>(authService),
      permissions,
      asFake<SiteContextService>(siteContext),
    );
  let middleware: (socket: any, next: (err?: Error) => void) => void;

  beforeEach(() => {
    findMembers.mockReset();
    findMember.mockReset();
    findMember.mockResolvedValue(memberRow('ADMIN'));
    authService = {
      authenticateBearerToken:
        jest.fn<
          (authorizationHeader?: string) => Promise<TenantAuthenticatedUser>
        >(),
      verifiedTokenSubject: jest
        .fn<() => Promise<string | undefined>>()
        .mockResolvedValue(undefined),
    };
    siteContext = {
      resolveSiteId: jest
        .fn<SiteContextService['resolveSiteId']>()
        .mockResolvedValue(null),
      listAuthorizedSiteIds: jest
        .fn<SiteContextService['listAuthorizedSiteIds']>()
        .mockResolvedValue([]),
    };
    gateway = createGateway();

    const mockServer = asFake<Server>({
      use: jest.fn<(fn: typeof middleware) => Server>(function (
        this: Server,
        fn,
      ) {
        middleware = fn;
        return this;
      }),
    });
    gateway.afterInit(mockServer);
  });

  describe('logout (AUT-2746)', () => {
    function attachRoomSockets(sockets: Array<{ tenantId?: string }>) {
      const remote = sockets.map((data) => ({
        data,
        disconnect: jest.fn<(close?: boolean) => void>(),
      }));
      const inRoom = jest.fn((_room: string) => ({
        fetchSockets: async () => remote,
      }));
      (gateway as unknown as { server: unknown }).server = { in: inRoom };
      return { remote, inRoom };
    }

    it('disconnects the sockets of the user in the ended tenants only', async () => {
      const { remote, inRoom } = attachRoomSockets([
        { tenantId: 'tenant-a' },
        { tenantId: 'tenant-b' },
      ]);

      await gateway.disconnectEndedUser({
        userId: 'uid-1',
        tenantIds: ['tenant-a'],
      });

      expect(inRoom).toHaveBeenCalledWith('user_uid-1');
      expect(remote[0].disconnect).toHaveBeenCalledWith(true);
      expect(remote[1].disconnect).not.toHaveBeenCalled();
    });

    it('does not throw when the room lookup fails', async () => {
      (gateway as unknown as { server: unknown }).server = {
        in: () => ({
          fetchSockets: async () => {
            throw new Error('redis down');
          },
        }),
      };

      await expect(
        gateway.disconnectEndedUser({ userId: 'uid-1', tenantIds: ['t'] }),
      ).resolves.toBeUndefined();
    });

    it('disconnects sockets across all tenants when allTenants is true (S28)', async () => {
      const { remote, inRoom } = attachRoomSockets([
        { tenantId: 'tenant-a' },
        { tenantId: 'tenant-b' },
      ]);

      await gateway.disconnectEndedUser({
        userId: 'uid-1',
        tenantIds: [],
        allTenants: true,
      });

      expect(inRoom).toHaveBeenCalledWith('user_uid-1');
      expect(remote[0].disconnect).toHaveBeenCalledWith(true);
      expect(remote[1].disconnect).toHaveBeenCalledWith(true);
    });

    it('disconnects every socket of a deactivated tenant and ignores lookup failures (S28)', async () => {
      const { remote, inRoom } = attachRoomSockets([
        { tenantId: 'tenant-a' },
        { tenantId: 'tenant-a' },
      ]);

      await gateway.disconnectTenantSockets({ tenantId: 'tenant-a' });

      expect(inRoom).toHaveBeenCalledWith('tenant_tenant-a');
      expect(remote[0].disconnect).toHaveBeenCalledWith(true);
      expect(remote[1].disconnect).toHaveBeenCalledWith(true);

      (gateway as unknown as { server: unknown }).server = {
        in: () => ({
          fetchSockets: async () => {
            throw new Error('redis down');
          },
        }),
      };
      await expect(
        gateway.disconnectTenantSockets({ tenantId: 'tenant-a' }),
      ).resolves.toBeUndefined();
    });
  });

  describe('middleware authentication', () => {
    it('rejects connection when socket auth token is missing', async () => {
      const client = createClient();
      const next = jest.fn<(...args: unknown[]) => void>();

      await new Promise<void>((resolve) => {
        middleware(client, (...args: any[]) => {
          next(...args);
          resolve();
        });
      });

      expect(authService.authenticateBearerToken).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.any(Error));
      expect((next.mock.calls[0][0] as Error).message).toBe('Unauthorized');
    });

    it('rejects connection when socket auth token is invalid', async () => {
      const client = createClient('bad-token');
      const next = jest.fn<(...args: unknown[]) => void>();
      authService.authenticateBearerToken.mockRejectedValue(
        new Error('invalid token'),
      );

      await new Promise<void>((resolve) => {
        middleware(client, (...args: any[]) => {
          next(...args);
          resolve();
        });
      });

      expect(authService.authenticateBearerToken).toHaveBeenCalledWith(
        'Bearer bad-token',
        { checkRevoked: true },
      );
      expect(next).toHaveBeenCalledWith(expect.any(Error));
      expect((next.mock.calls[0][0] as Error).message).toBe('Unauthorized');
    });

    it('authenticates and attaches user data to socket from jwt tenantId', async () => {
      const client = createClient('jwt-token');
      const next = jest.fn<(...args: unknown[]) => void>();
      authService.authenticateBearerToken.mockResolvedValue({
        userId: 'user-1',
        email: 'user@example.com',
        tenantId: 'tenant-a',
        role: 'ADMIN',
      });

      await new Promise<void>((resolve) => {
        middleware(client, (...args: any[]) => {
          next(...args);
          resolve();
        });
      });

      expect(authService.authenticateBearerToken).toHaveBeenCalledWith(
        'Bearer jwt-token',
        { checkRevoked: true },
      );
      expect(client.data.tenantId).toBe('tenant-a');
      expect(client.data.userId).toBe('user-1');
      expect(next).toHaveBeenCalledWith(); // Called with no args on success
    });
  });

  describe('handleConnection', () => {
    it('joins tenant-prefixed room based on socket.data and logs structured event', async () => {
      const client = createClient();
      client.data = { tenantId: 'tenant-a', userId: 'user-1' };
      const loggerDebugSpy = jest.spyOn((gateway as any).logger, 'debug');

      await gateway.handleConnection(client);

      expect(client.join).toHaveBeenCalledWith('tenant_tenant-a');
      expect(client.join).toHaveBeenCalledWith('user_user-1');

      const logCalls = loggerDebugSpy.mock.calls.map((call) =>
        JSON.parse(call[0] as string),
      );
      expect(logCalls).toContainEqual(
        expect.objectContaining({
          type: 'ws_connect',
          socketId: 'socket-1',
          tenantId: 'tenant-a',
          userId: 'user-1',
        }),
      );
    });

    it('joins the active site room when the user has a validated active site', async () => {
      const client = createClient();
      client.data = { tenantId: 'tenant-a', userId: 'user-1' };
      siteContext.resolveSiteId.mockResolvedValue('site-1');

      await gateway.handleConnection(client);

      expect(client.join).toHaveBeenCalledWith('tenant_tenant-a');
      expect(client.join).toHaveBeenCalledWith('user_user-1');
      expect(client.join).toHaveBeenCalledWith('site_site-1');
      expect(client.data.activeSiteId).toBe('site-1');
    });

    it('stays in tenant + user rooms only when no active site resolves', async () => {
      const client = createClient();
      client.data = { tenantId: 'tenant-a', userId: 'user-1' };
      siteContext.resolveSiteId.mockResolvedValue(null);

      await gateway.handleConnection(client);

      expect(client.join).toHaveBeenCalledWith('tenant_tenant-a');
      expect(client.join).toHaveBeenCalledWith('user_user-1');
      expect(client.join).not.toHaveBeenCalledWith(
        expect.stringMatching(/^site_/),
      );
    });
  });

  describe('handleDisconnect', () => {
    it('logs structured ws_disconnect event with socket metadata', () => {
      const client = createClient();
      client.data = { tenantId: 'tenant-a', userId: 'user-1' };
      const loggerDebugSpy = jest.spyOn((gateway as any).logger, 'debug');

      gateway.handleDisconnect(client);

      const logCalls = loggerDebugSpy.mock.calls.map((call) =>
        JSON.parse(call[0] as string),
      );
      expect(logCalls).toContainEqual(
        expect.objectContaining({
          type: 'ws_disconnect',
          socketId: 'socket-1',
          tenantId: 'tenant-a',
          userId: 'user-1',
        }),
      );
    });
  });

  it('emits realtime updates only to tenant-prefixed room without tenantId in payload', () => {
    const emit =
      jest.fn<(event: string, payload: Record<string, unknown>) => boolean>();
    const except = jest
      .fn<(room: string) => { emit: typeof emit }>()
      .mockReturnValue({ emit });
    const to = jest
      .fn<Server['to']>()
      .mockReturnValue(
        asFake<ReturnType<Server['to']>>({ emit, except: except as never }),
      );
    gateway.server = asFake<Server>({ to });

    const payload: DashboardEntityUpdatedPayload = {
      type: 'CUSTOMER',
      action: 'UPDATED',
      entityId: 'cust-1',
      timestamp: new Date().toISOString(),
    };

    gateway.emitEntityUpdated('tenant-a', payload);

    expect(to).toHaveBeenCalledWith('tenant_tenant-a');
    expect(except).toHaveBeenCalledWith('tech_tenant-a');
    expect(emit).toHaveBeenCalledWith(DASHBOARD_ENTITY_UPDATED_EVENT, payload);
    const emittedPayload = emit.mock.calls[0]?.[1];
    expect(emittedPayload.tenantId).toBeUndefined();
  });

  type Delivered = Array<{ event: string; payload: unknown }>;

  function createRoomRoutingHarness() {
    const rooms = new Map<string, Set<Socket>>();
    const emittedRooms: string[] = [];
    const deliveries = new Map<Socket, Delivered>();

    const registerSocket = (
      id: string,
      tenantId: string,
      userId: string,
    ): Socket => {
      const client = createClient();
      deliveries.set(client, []);
      Object.assign(client, {
        id,
        data: { tenantId, userId },
        join: jest.fn<(room: string) => Promise<void>>(async (room: string) => {
          let members = rooms.get(room);
          if (!members) {
            members = new Set();
            rooms.set(room, members);
          }
          members.add(client);
          client.rooms.add(room);
        }),
        leave: jest.fn<(room: string) => Promise<void>>(
          async (room: string) => {
            rooms.get(room)?.delete(client);
            client.rooms.delete(room);
          },
        ),
      });
      return client;
    };

    const to = jest.fn<Server['to']>((room: string | string[]) => {
      const targetRooms = Array.isArray(room) ? room : [room];
      const send = (
        event: string,
        payload: unknown,
        except: string | string[] = [],
      ) => {
        const excluded = [except].flat();
        const received = new Set<Socket>();
        for (const r of targetRooms) {
          emittedRooms.push(r);
          for (const member of rooms.get(r) ?? []) {
            if (!excluded.some((room) => rooms.get(room)?.has(member))) {
              received.add(member);
            }
          }
        }
        for (const member of received) {
          deliveries.get(member)?.push({ event, payload });
        }
        return true;
      };
      return asFake<ReturnType<Server['to']>>({
        emit: (event: string, payload: unknown) => send(event, payload),
        except: ((except: string | string[]) => ({
          emit: (event: string, payload: unknown) =>
            send(event, payload, except),
        })) as never,
      });
    });

    gateway.server = asFake<Server>({ to });
    return { registerSocket, deliveries, emittedRooms };
  }

  it('delivers site-scoped entity_updated only to sockets in that site room once', async () => {
    const { registerSocket, deliveries, emittedRooms } =
      createRoomRoutingHarness();
    const socketSiteA = registerSocket('socket-a', 'tenant-a', 'user-a');
    const socketSiteB = registerSocket('socket-b', 'tenant-a', 'user-b');

    siteContext.resolveSiteId
      .mockResolvedValueOnce('site-a')
      .mockResolvedValueOnce('site-b');
    await gateway.handleConnection(socketSiteA);
    await gateway.handleConnection(socketSiteB);

    const payload: DashboardEntityUpdatedPayload = {
      type: 'PAYMENT',
      action: 'UPDATED',
      entityId: 'pay-1',
      siteId: 'site-a',
      status: 'CAPTURED',
      timestamp: new Date().toISOString(),
    };

    gateway.emitEntityUpdated('tenant-a', payload);

    expect(emittedRooms).toEqual(['site_site-a']);
    expect(deliveries.get(socketSiteA)).toEqual([
      { event: DASHBOARD_ENTITY_UPDATED_EVENT, payload },
    ]);
    expect(deliveries.get(socketSiteB)).toEqual([]);
  });

  it('does not deliver a site-scoped WORKSHOP_TASK event to a socket in another site room (AUT-2705)', async () => {
    const { registerSocket, deliveries, emittedRooms } =
      createRoomRoutingHarness();
    const socketSiteA = registerSocket('socket-a', 'tenant-a', 'user-a');
    const socketSiteB = registerSocket('socket-b', 'tenant-a', 'user-b');

    siteContext.resolveSiteId
      .mockResolvedValueOnce('site-a')
      .mockResolvedValueOnce('site-b');
    await gateway.handleConnection(socketSiteA);
    await gateway.handleConnection(socketSiteB);

    const payload: DashboardEntityUpdatedPayload = {
      type: 'WORKSHOP_TASK',
      action: 'UPDATED',
      entityId: 'task-1',
      siteId: 'site-a',
      timestamp: new Date().toISOString(),
    };

    gateway.emitEntityUpdated('tenant-a', payload);

    expect(emittedRooms).toEqual(['site_site-a']);
    expect(deliveries.get(socketSiteB)).toEqual([]);
  });

  it('delivers tenant-wide entity_updated to all tenant sockets once', async () => {
    const { registerSocket, deliveries, emittedRooms } =
      createRoomRoutingHarness();
    const socketSiteA = registerSocket('socket-a', 'tenant-a', 'user-a');
    const socketSiteB = registerSocket('socket-b', 'tenant-a', 'user-b');

    siteContext.resolveSiteId
      .mockResolvedValueOnce('site-a')
      .mockResolvedValueOnce('site-b');
    await gateway.handleConnection(socketSiteA);
    await gateway.handleConnection(socketSiteB);

    const payload: DashboardEntityUpdatedPayload = {
      type: 'CUSTOMER',
      action: 'UPDATED',
      entityId: 'cust-1',
      timestamp: new Date().toISOString(),
    };

    gateway.emitEntityUpdated('tenant-a', payload);

    expect(emittedRooms).toEqual(['tenant_tenant-a']);
    expect(deliveries.get(socketSiteA)).toEqual([
      { event: DASHBOARD_ENTITY_UPDATED_EVENT, payload },
    ]);
    expect(deliveries.get(socketSiteB)).toEqual([
      { event: DASHBOARD_ENTITY_UPDATED_EVENT, payload },
    ]);
  });

  describe('audience (AUT-2508)', () => {
    type Member = {
      userId: string;
      role: string;
      sites: string[];
      activeSite?: string | null;
    };

    async function connectMembers(members: Member[]) {
      const harness = createRoomRoutingHarness();
      const sockets = new Map<string, Socket>();
      for (const member of members) {
        findMember.mockResolvedValueOnce(memberRow(member.role as LegacyRole));
        siteContext.listAuthorizedSiteIds.mockResolvedValueOnce(member.sites);
        siteContext.resolveSiteId.mockResolvedValueOnce(
          member.activeSite ?? null,
        );
        const socket = harness.registerSocket(
          `socket-${member.userId}`,
          'tenant-a',
          member.userId,
        );
        await gateway.handleConnection(socket);
        sockets.set(member.userId, socket);
      }
      const received = (userId: string) =>
        harness.deliveries.get(sockets.get(userId) as Socket)?.length ?? 0;
      return { ...harness, sockets, received };
    }

    function payload(
      overrides: Partial<DashboardEntityUpdatedPayload>,
    ): DashboardEntityUpdatedPayload {
      return {
        type: 'WORKSHOP_ORDER',
        action: 'UPDATED',
        entityId: 'row-1',
        timestamp: new Date().toISOString(),
        ...overrides,
      } as DashboardEntityUpdatedPayload;
    }

    it('delivers a site event to a multi-site user and to a user without active site, but not to another site', async () => {
      const { received } = await connectMembers([
        {
          userId: 'multi',
          role: 'ADMIN',
          sites: ['site-a', 'site-b'],
          activeSite: 'site-b',
        },
        {
          userId: 'no-active',
          role: 'SALES',
          sites: ['site-a'],
          activeSite: null,
        },
        {
          userId: 'other-site',
          role: 'ADMIN',
          sites: ['site-b'],
          activeSite: 'site-b',
        },
      ]);

      gateway.emitEntityUpdated(
        'tenant-a',
        payload({ type: 'WORKSHOP_ORDER', siteId: 'site-a' }),
      );

      expect(received('multi')).toBe(1);
      expect(received('no-active')).toBe(1);
      expect(received('other-site')).toBe(0);
    });

    it('does not deliver a purchase order event to an ACCOUNTING socket, but a customer event (AUT-2752)', async () => {
      const { received } = await connectMembers([
        {
          userId: 'accounting',
          role: 'ACCOUNTING',
          sites: ['site-a'],
          activeSite: 'site-a',
        },
        {
          userId: 'office',
          role: 'ADMIN',
          sites: ['site-a'],
          activeSite: 'site-a',
        },
      ]);

      gateway.emitEntityUpdated(
        'tenant-a',
        payload({ type: 'PURCHASE_ORDER', siteId: 'site-a' }),
      );
      expect(received('accounting')).toBe(0);
      expect(received('office')).toBe(1);

      gateway.emitEntityUpdated(
        'tenant-a',
        payload({ type: 'INVOICE', siteId: 'site-a' }),
      );
      expect(received('accounting')).toBe(1);
      expect(received('office')).toBe(2);
    });

    it.each([
      ['VEHICLE_SALE', 'site-a'],
      ['VEHICLE_PURCHASE', 'site-a'],
      ['PAYMENT', 'site-a'],
      ['CUSTOMER', undefined],
      ['INVOICE', 'site-a'],
      ['INVOICE', undefined],
      ['CREDIT_NOTE', 'site-a'],
      ['CREDIT_NOTE', undefined],
      ['VEHICLE', 'site-a'],
      ['WORKSHOP_BOOKING_REQUEST', 'site-a'],
    ] as const)(
      'does not deliver %s (site %s) to a TECH socket, but to office',
      async (type, siteId) => {
        const { received } = await connectMembers([
          {
            userId: 'tech-1',
            role: 'TECH',
            sites: ['site-a'],
            activeSite: 'site-a',
          },
          {
            userId: 'office',
            role: 'ADMIN',
            sites: ['site-a'],
            activeSite: 'site-a',
          },
        ]);

        gateway.emitEntityUpdated(
          'tenant-a',
          payload({ type, ...(siteId ? { siteId } : {}) }),
          ['tech-1'],
        );

        expect(received('tech-1')).toBe(0);
        expect(received('office')).toBe(1);
      },
    );

    it.each([
      ['WORKSHOP_TASK'],
      ['WORKSHOP_TASK_LINE_ITEM'],
      ['LABOR_ENTRY'],
      ['PARTS_RESERVATION'],
      ['WORKSHOP_ORDER'],
    ] as const)(
      'delivers %s to the assigned TECH and office once, not to another TECH',
      async (type) => {
        const { received } = await connectMembers([
          {
            userId: 'tech-1',
            role: 'TECH',
            sites: ['site-a'],
            activeSite: 'site-a',
          },
          {
            userId: 'tech-2',
            role: 'TECH',
            sites: ['site-a'],
            activeSite: 'site-a',
          },
          {
            userId: 'office',
            role: 'ADMIN',
            sites: ['site-a'],
            activeSite: 'site-a',
          },
        ]);

        gateway.emitEntityUpdated(
          'tenant-a',
          payload({ type, siteId: 'site-a' }),
          ['tech-1'],
        );

        expect(received('tech-1')).toBe(1);
        expect(received('tech-2')).toBe(0);
        expect(received('office')).toBe(1);
      },
    );

    it('does not deliver the event of a site to an assigned TECH without membership there', async () => {
      const { received, emittedRooms } = await connectMembers([
        {
          userId: 'tech-1',
          role: 'TECH',
          sites: ['site-b'],
          activeSite: 'site-b',
        },
        {
          userId: 'office',
          role: 'ADMIN',
          sites: ['site-a'],
          activeSite: 'site-a',
        },
      ]);

      gateway.emitEntityUpdated(
        'tenant-a',
        payload({ type: 'WORKSHOP_ORDER', siteId: 'site-a' }),
        ['tech-1'],
      );

      expect(received('tech-1')).toBe(0);
      expect(received('office')).toBe(1);
      expect(emittedRooms).toContain('techuser_site-a:tech-1');
    });

    it("delivers nothing to TECH when another mechanic's order is created (no recipient)", async () => {
      const { received } = await connectMembers([
        {
          userId: 'tech-1',
          role: 'TECH',
          sites: ['site-a'],
          activeSite: 'site-a',
        },
        {
          userId: 'office',
          role: 'ADMIN',
          sites: ['site-a'],
          activeSite: 'site-a',
        },
      ]);

      gateway.emitEntityUpdated(
        'tenant-a',
        payload({
          type: 'WORKSHOP_ORDER',
          action: 'CREATED',
          siteId: 'site-a',
        }),
        ['tech-2'],
      );

      expect(received('tech-1')).toBe(0);
      expect(received('office')).toBe(1);
    });

    it.each(['ATTENDANCE_EVENT', 'LEAVE_REQUEST'] as const)(
      'delivers %s to the HR room and the employee concerned only',
      async (type) => {
        const { received, emittedRooms } = await connectMembers([
          {
            userId: 'tech-1',
            role: 'TECH',
            sites: ['site-a'],
            activeSite: 'site-a',
          },
          {
            userId: 'tech-2',
            role: 'TECH',
            sites: ['site-a'],
            activeSite: 'site-a',
          },
          {
            userId: 'office',
            role: 'ADMIN',
            sites: ['site-a'],
            activeSite: 'site-a',
          },
        ]);

        gateway.emitEntityUpdated('tenant-a', payload({ type }), ['tech-1']);

        expect(received('tech-1')).toBe(1);
        expect(received('tech-2')).toBe(0);
        expect(received('office')).toBe(1);
        expect(emittedRooms).toEqual(['hr_tenant-a', 'techuser_tech-1']);
      },
    );

    it('never sends EMPLOYEE_WORK_SCHEDULE to TECH, even to the employee concerned', async () => {
      const { received } = await connectMembers([
        {
          userId: 'tech-1',
          role: 'TECH',
          sites: ['site-a'],
          activeSite: 'site-a',
        },
        {
          userId: 'office',
          role: 'ADMIN',
          sites: ['site-a'],
          activeSite: 'site-a',
        },
      ]);

      gateway.emitEntityUpdated(
        'tenant-a',
        payload({ type: 'EMPLOYEE_WORK_SCHEDULE' }),
        ['tech-1'],
      );

      expect(received('tech-1')).toBe(0);
      expect(received('office')).toBe(1);
    });

    it('never puts routing data (techRecipients) into the payload a client receives', async () => {
      const { deliveries, sockets } = await connectMembers([
        {
          userId: 'tech-1',
          role: 'TECH',
          sites: ['site-a'],
          activeSite: 'site-a',
        },
      ]);

      gateway.emitEntityUpdated(
        'tenant-a',
        payload({ type: 'WORKSHOP_TASK', siteId: 'site-a' }),
        ['tech-1'],
      );

      const [delivery] = deliveries.get(sockets.get('tech-1') as Socket) ?? [];
      expect(Object.keys(delivery.payload as object).sort()).toEqual([
        'action',
        'entityId',
        'siteId',
        'timestamp',
        'type',
      ]);
    });

    it('re-syncs the rooms of a connected user when the role changes (TECH to ADMIN) and when a site is revoked', async () => {
      const { sockets } = await connectMembers([
        {
          userId: 'user-1',
          role: 'TECH',
          sites: ['site-a', 'site-b'],
          activeSite: 'site-a',
        },
      ]);
      const client = sockets.get('user-1') as Socket;
      expect([...client.rooms].sort()).toEqual([
        'site_site-a',
        'site_site-b',
        'tech_tenant-a',
        'techuser_site-a:user-1',
        'techuser_site-b:user-1',
        'techuser_user-1',
        'tenant_tenant-a',
        'user_user-1',
      ]);
      const emit = jest.fn();
      gateway.server = asFake<Server>({
        to: jest.fn().mockReturnValue({ emit }),
        in: jest.fn().mockReturnValue({
          fetchSockets: async () => [client],
        }),
      } as never);

      findMember.mockResolvedValueOnce(memberRow('ADMIN'));
      siteContext.listAuthorizedSiteIds.mockResolvedValueOnce(['site-a']);
      gateway.emitClaimsUpdated('user-1', {
        reason: 'membership-updated',
        timestamp: new Date().toISOString(),
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect([...client.rooms].sort()).toEqual([
        'hr_tenant-a',
        'site_site-a',
        'tenant_tenant-a',
        'user_user-1',
      ]);
    });

    it('disconnects the socket when resolveMemberAccess returns null during resync (S28)', async () => {
      const { sockets } = await connectMembers([
        {
          userId: 'user-1',
          role: 'ADMIN',
          sites: ['site-a'],
          activeSite: 'site-a',
        },
      ]);
      const client = sockets.get('user-1') as Socket;
      const emit = jest.fn();
      gateway.server = asFake<Server>({
        to: jest.fn().mockReturnValue({ emit }),
        in: jest.fn().mockReturnValue({
          fetchSockets: async () => [client],
        }),
      } as never);

      findMember.mockResolvedValueOnce(null);
      gateway.emitClaimsUpdated('user-1', {
        reason: 'membership-updated',
        timestamp: new Date().toISOString(),
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(client.disconnect).toHaveBeenCalledWith(true);
    });
  });

  // AUT-870 scenario 6.
  it('tells a member whose roles were replaced in their private room, without permissions, and then applies the new access', async () => {
    findMember.mockResolvedValue(memberRow('SALES'));
    const emit =
      jest.fn<(event: string, payload: Record<string, unknown>) => boolean>();
    const to = jest
      .fn<Server['to']>()
      .mockReturnValue(asFake<ReturnType<Server['to']>>({ emit }));
    gateway.server = asFake<Server>({
      to,
      in: jest.fn().mockReturnValue({ fetchSockets: async () => [] }),
    } as never);
    const before = await permissions.resolveMemberAccess('tenant-a', 'user-1');

    findMember.mockResolvedValue(
      memberRow('SALES', { roleAssignments: [], authorization_version: 2 }),
    );
    gateway.emitClaimsUpdated('user-1', {
      reason: 'membership-updated',
      timestamp: '2026-01-01T00:00:00.000Z',
    });
    const after = await permissions.resolveMemberAccess('tenant-a', 'user-1');

    expect(to.mock.calls).toEqual([['user_user-1']]);
    expect(emit.mock.calls).toEqual([
      [
        AUTH_CLAIMS_UPDATED_EVENT,
        {
          reason: 'membership-updated',
          timestamp: '2026-01-01T00:00:00.000Z',
        },
      ],
    ]);
    expect(before?.permissions.size).toBeGreaterThan(0);
    expect(after?.permissions.size).toBe(0);
  });

  it('emits claims refresh events only to the affected user room', () => {
    const emit =
      jest.fn<(event: string, payload: Record<string, unknown>) => boolean>();
    const to = jest
      .fn<Server['to']>()
      .mockReturnValue(asFake<ReturnType<Server['to']>>({ emit }));
    gateway.server = asFake<Server>({ to });

    const payload: AuthClaimsUpdatedPayload = {
      reason: 'membership-updated',
      timestamp: new Date().toISOString(),
    };

    gateway.emitClaimsUpdated('user-1', payload);

    expect(to).toHaveBeenCalledWith('user_user-1');
    expect(emit).toHaveBeenCalledWith(AUTH_CLAIMS_UPDATED_EVENT, payload);
  });

  it('emits site access scope events only to the affected user room', () => {
    const emit =
      jest.fn<(event: string, payload: Record<string, unknown>) => boolean>();
    const to = jest
      .fn<Server['to']>()
      .mockReturnValue(asFake<ReturnType<Server['to']>>({ emit }));
    gateway.server = asFake<Server>({ to });

    const payload: SiteAccessScopeUpdatedPayload = {
      timestamp: new Date().toISOString(),
    };

    gateway.emitSiteAccessScopeUpdated('user-1', payload);

    expect(to).toHaveBeenCalledWith('user_user-1');
    expect(emit).toHaveBeenCalledWith(SITE_ACCESS_SCOPE_UPDATED_EVENT, payload);
  });

  function connectTransferRecipients(
    users: { userId: string; tenantId: string }[],
  ) {
    const emit =
      jest.fn<(event: string, payload: Record<string, unknown>) => boolean>();
    gateway.server = asFake<Server>({
      in: () =>
        asFake<ReturnType<Server['in']>>({
          fetchSockets: async () =>
            users.map((data) => asFake<RemoteSocketFake>({ data, emit })),
        }),
    });
    return emit;
  }

  function transferMember(firebaseUid: string, role = 'ADMIN') {
    return memberRow(role as LegacyRole, {
      user: { firebaseUid, employees: [] },
    });
  }

  it('redacts source locations for destination members and keeps delivery in the transfer tenant', async () => {
    findMembers.mockResolvedValue([
      transferMember('from-user'),
      transferMember('to-user'),
    ]);
    const emit = connectTransferRecipients([
      { tenantId: 'tenant-a', userId: 'from-user' },
      { tenantId: 'tenant-a', userId: 'to-user' },
      { tenantId: 'tenant-b', userId: 'from-user' },
    ]);

    const sourceBins = [
      { locationId: 'bin-from', code: 'A-01', quantity: '3' },
      { locationId: 'bin-from-2', code: 'A-02', quantity: '2' },
    ];

    await gateway.emitStockTransferUpdated('tenant-a', {
      action: 'UPDATED',
      fromSiteId: 'site-from',
      toSiteId: 'site-to',
      transfer: {
        id: 'transfer-1',
        lines: [
          {
            id: 'line-1',
            sourceLocationId: 'bin-from',
            fromBinCode: 'A-01',
            fromBinName: 'Regal A',
            sourceBins,
            availableQty: null,
            availableByBin: null,
          },
        ],
      },
      recipients: [
        { firebaseUid: 'from-user', userId: 'db-from', includeSourceBin: true },
        { firebaseUid: 'to-user', userId: 'db-to', includeSourceBin: false },
      ],
    });

    expect(
      emit.mock.calls.map(([, eventPayload]) => eventPayload.transfer),
    ).toEqual([
      {
        id: 'transfer-1',
        lines: [
          {
            id: 'line-1',
            sourceLocationId: 'bin-from',
            fromBinCode: 'A-01',
            fromBinName: 'Regal A',
            sourceBins,
            availableQty: null,
            availableByBin: null,
          },
        ],
        requestedByMe: false,
      },
      {
        id: 'transfer-1',
        lines: [
          {
            id: 'line-1',
            sourceLocationId: null,
            fromBinCode: null,
            fromBinName: null,
            sourceBins: null,
            availableQty: null,
            availableByBin: null,
          },
        ],
        requestedByMe: false,
      },
    ]);
    expect(
      emit.mock.calls.every(
        ([eventName]) => eventName === STOCK_TRANSFER_UPDATED_EVENT,
      ),
    ).toBe(true);
  });

  describe('legacy open items snapshot events (AUT-2985)', () => {
    const payload = {
      type: 'LEGACY_OPEN_ITEM_SNAPSHOT' as const,
      action: 'UPDATED' as const,
      entityId: 'run-1',
      asOf: '2026-12-18',
      timestamp: 't',
    };

    /** Sockets of the tenant room; `userId` doubles as the member's role. */
    function connect(sockets: { userId: string; tenantId: string }[]) {
      const emits = new Map<
        string,
        jest.Mock<(event: string, body: Record<string, unknown>) => boolean>
      >();
      const rooms: string[] = [];
      gateway.server = asFake<Server>({
        in: (room: string) => {
          rooms.push(room);
          return asFake<ReturnType<Server['in']>>({
            fetchSockets: async () =>
              sockets.map((entry) => {
                const emit =
                  jest.fn<
                    (event: string, body: Record<string, unknown>) => boolean
                  >();
                emits.set(entry.userId, emit);
                return asFake<RemoteSocketFake>({ data: entry, emit });
              }),
          });
        },
        to: () => {
          throw new Error('Snapshot events must never use a room broadcast');
        },
      });
      return { emits, rooms };
    }

    it('reaches only members of the own tenant who may read the open items', async () => {
      findMembers.mockResolvedValue([
        transferMember('owner', 'OWNER'),
        transferMember('admin', 'ADMIN'),
        transferMember('accounting', 'ACCOUNTING'),
        transferMember('sales', 'SALES'),
        transferMember('mechanic', 'TECH'),
      ]);
      const users = ['owner', 'admin', 'accounting', 'sales', 'mechanic'];
      const { emits, rooms } = connect([
        ...users.map((userId) => ({ userId, tenantId: 'tenant-a' })),
        { userId: 'stranger', tenantId: 'tenant-b' },
      ]);

      gateway.emitEntityUpdated('tenant-a', payload);
      await new Promise((resolve) => setImmediate(resolve));

      expect(rooms).toEqual(['tenant_tenant-a']);
      for (const userId of ['owner', 'admin', 'accounting']) {
        expect(emits.get(userId)).toHaveBeenCalledWith(
          'entity_updated',
          payload,
        );
      }
      for (const userId of ['sales', 'mechanic', 'stranger']) {
        expect(emits.get(userId)).not.toHaveBeenCalled();
      }
    });
  });

  describe('ESTIMATE events (AUT-2530)', () => {
    const payload = (overrides: Record<string, unknown> = {}) => ({
      type: 'ESTIMATE' as const,
      action: 'UPDATED' as const,
      entityId: 'version-1',
      siteId: 'site-a',
      status: 'SENT',
      ...overrides,
    });

    /** One fake socket per user, in the rooms of its site; `in(room)` only returns the sockets of that room. */
    function connectSiteSockets(
      sockets: { userId: string; tenantId: string; site: string }[],
    ) {
      const emits = new Map<
        string,
        jest.Mock<(event: string, payload: Record<string, unknown>) => boolean>
      >();
      const rooms: string[] = [];
      gateway.server = asFake<Server>({
        in: (room: string) => {
          rooms.push(room);
          return asFake<ReturnType<Server['in']>>({
            fetchSockets: async () =>
              sockets
                .filter((entry) => `site_${entry.site}` === room)
                .map((entry) => {
                  const emit =
                    jest.fn<
                      (
                        event: string,
                        payload: Record<string, unknown>,
                      ) => boolean
                    >();
                  emits.set(entry.userId, emit);
                  return asFake<RemoteSocketFake>({
                    data: { tenantId: entry.tenantId, userId: entry.userId },
                    emit,
                  });
                }),
          });
        },
        to: () => {
          throw new Error('ESTIMATE events must never use a room broadcast');
        },
      });
      return { emits, rooms };
    }
    const settle = () => new Promise((resolve) => setImmediate(resolve));

    it('delivers to permitted sockets of the site and carries only type, action, id, site and status', async () => {
      findMembers.mockResolvedValue([transferMember('advisor', 'SALES')]);
      const { emits, rooms } = connectSiteSockets([
        { userId: 'advisor', tenantId: 'tenant-a', site: 'site-a' },
      ]);

      gateway.emitEntityUpdated('tenant-a', {
        ...payload(),
        timestamp: 't',
      });
      await settle();

      expect(rooms).toEqual(['site_site-a']);
      expect(emits.get('advisor')).toHaveBeenCalledWith(
        'entity_updated',
        expect.objectContaining(payload()),
      );
      expect(
        Object.keys(emits.get('advisor')!.mock.calls[0][1]).sort(),
      ).toEqual([
        'action',
        'entityId',
        'siteId',
        'status',
        'timestamp',
        'type',
      ]);
    });

    it('does not deliver to a TECH socket of the same site', async () => {
      findMembers.mockResolvedValue([transferMember('mechanic', 'TECH')]);
      const { emits } = connectSiteSockets([
        { userId: 'mechanic', tenantId: 'tenant-a', site: 'site-a' },
      ]);

      gateway.emitEntityUpdated('tenant-a', { ...payload(), timestamp: 't' });
      await settle();

      expect(emits.get('mechanic')).not.toHaveBeenCalled();
    });

    it('does not deliver an event of site A to a socket of site B', async () => {
      findMembers.mockResolvedValue([transferMember('advisor-b', 'ADMIN')]);
      const { emits } = connectSiteSockets([
        { userId: 'advisor-b', tenantId: 'tenant-a', site: 'site-b' },
      ]);

      gateway.emitEntityUpdated('tenant-a', { ...payload(), timestamp: 't' });
      await settle();

      expect(emits.get('advisor-b')).toBeUndefined();
    });

    it('does not deliver to a socket of another tenant in the same site id', async () => {
      findMembers.mockResolvedValue([transferMember('stranger', 'ADMIN')]);
      const { emits } = connectSiteSockets([
        { userId: 'stranger', tenantId: 'tenant-b', site: 'site-a' },
      ]);

      gateway.emitEntityUpdated('tenant-a', { ...payload(), timestamp: 't' });
      await settle();

      expect(emits.get('stranger')).not.toHaveBeenCalled();
    });

    it.each([
      ['entityId', { entityId: undefined }],
      ['siteId', { siteId: undefined }],
    ])(
      'sends nothing, not even to the tenant room, when %s is missing',
      async (_name, overrides) => {
        findMembers.mockResolvedValue([transferMember('advisor', 'ADMIN')]);
        const { emits, rooms } = connectSiteSockets([
          { userId: 'advisor', tenantId: 'tenant-a', site: 'site-a' },
        ]);

        gateway.emitEntityUpdated('tenant-a', {
          ...payload(overrides),
          timestamp: 't',
        });
        await settle();

        expect(rooms).toEqual([]);
        expect(emits.size).toBe(0);
      },
    );
  });

  it('sets requestedByMe per socket from the database user id, not the firebase uid (AUT-2688)', async () => {
    findMembers.mockResolvedValue([
      transferMember('from-user'),
      transferMember('to-user'),
    ]);
    const emit = connectTransferRecipients([
      { tenantId: 'tenant-a', userId: 'from-user' },
      { tenantId: 'tenant-a', userId: 'to-user' },
    ]);

    await gateway.emitStockTransferUpdated('tenant-a', {
      action: 'UPDATED',
      fromSiteId: 'site-from',
      toSiteId: 'site-to',
      transfer: {
        id: 'transfer-1',
        requestedByUserId: 'db-to',
        requestedByMe: false,
        lines: [{ id: 'line-1', sourceLocationId: 'bin-from' }],
      },
      recipients: [
        { firebaseUid: 'from-user', userId: 'db-from', includeSourceBin: true },
        { firebaseUid: 'to-user', userId: 'db-to', includeSourceBin: false },
      ],
    });

    const transfers = emit.mock.calls.map(
      ([, eventPayload]) => eventPayload.transfer as Record<string, unknown>,
    );
    expect(transfers.map((t) => t.requestedByMe)).toEqual([false, true]);
    // Redaction of the source bin is unchanged for the requesting destination member.
    expect(transfers[1].lines).toEqual([
      {
        id: 'line-1',
        sourceLocationId: null,
        fromBinCode: null,
        fromBinName: null,
        sourceBins: null,
        availableQty: null,
        availableByBin: null,
      },
    ]);
  });

  it('stops sending stock transfer projections to a connected member after a downgrade', async () => {
    findMembers.mockResolvedValueOnce([transferMember('user-1')]);
    const emit = connectTransferRecipients([
      { tenantId: 'tenant-a', userId: 'user-1' },
    ]);
    const input = {
      action: 'UPDATED' as const,
      fromSiteId: 'site-from',
      toSiteId: 'site-to',
      transfer: { id: 'transfer-1' },
      recipients: [
        { firebaseUid: 'user-1', userId: 'db-1', includeSourceBin: true },
      ],
    };

    await gateway.emitStockTransferUpdated('tenant-a', input);
    findMembers.mockResolvedValueOnce([transferMember('user-1', 'TECH')]);
    await gateway.emitStockTransferUpdated('tenant-a', input);

    expect(emit.mock.calls.map(([event]) => event)).toEqual([
      STOCK_TRANSFER_UPDATED_EVENT,
    ]);
  });

  it('moves the active site of every user-room socket, keeps its other site rooms, then emits site context updated', async () => {
    const emit =
      jest.fn<(event: string, payload: Record<string, unknown>) => boolean>();
    const to = jest
      .fn<Server['to']>()
      .mockReturnValue(asFake<ReturnType<Server['to']>>({ emit }));
    const leave = jest.fn();
    const join = jest.fn();
    const socketData = { activeSiteId: 'site-old', tenantId: 'tenant-a' };
    const fetchSockets = jest
      .fn<ReturnType<Server['in']>['fetchSockets']>()
      .mockResolvedValue([
        asFake<RemoteSocketFake>({
          data: socketData,
          rooms: new Set(['socket-1', 'user_user-1', 'site_site-old']),
          leave,
          join,
        }),
      ]);
    const inRoom = jest
      .fn<Server['in']>()
      .mockReturnValue(asFake<ReturnType<Server['in']>>({ fetchSockets }));
    gateway.server = asFake<Server>({
      to,
      in: inRoom,
    });

    const payload: SiteContextUpdatedPayload = {
      siteId: 'site-new',
      timestamp: new Date().toISOString(),
    };

    await gateway.emitSiteContextUpdated('user-1', 'tenant-a', payload);

    expect(inRoom).toHaveBeenCalledWith('user_user-1');
    expect(leave).not.toHaveBeenCalled();
    expect(join).toHaveBeenCalledWith('site_site-new');
    expect(socketData.activeSiteId).toBe('site-new');
    expect(to).toHaveBeenCalledWith('user_user-1');
    expect(emit).toHaveBeenCalledWith(SITE_CONTEXT_UPDATED_EVENT, payload);
  });

  it('leaves a socket of another tenant out of the site change (AUT-2752)', async () => {
    const emit =
      jest.fn<(event: string, payload: Record<string, unknown>) => boolean>();
    const leave = jest.fn();
    const joinA = jest.fn();
    const joinB = jest.fn();
    const foreignData = { activeSiteId: 'site-a1', tenantId: 'tenant-a' };
    const ownData = { activeSiteId: 'site-b0', tenantId: 'tenant-b' };
    const fetchSockets = jest
      .fn<ReturnType<Server['in']>['fetchSockets']>()
      .mockResolvedValue([
        asFake<RemoteSocketFake>({
          data: foreignData,
          rooms: new Set(['user_user-1']),
          leave,
          join: joinA,
        }),
        asFake<RemoteSocketFake>({
          data: ownData,
          rooms: new Set(['user_user-1']),
          leave,
          join: joinB,
        }),
      ]);
    gateway.server = asFake<Server>({
      to: jest
        .fn<Server['to']>()
        .mockReturnValue(asFake<ReturnType<Server['to']>>({ emit })),
      in: jest
        .fn<Server['in']>()
        .mockReturnValue(asFake<ReturnType<Server['in']>>({ fetchSockets })),
    });

    await gateway.emitSiteContextUpdated('user-1', 'tenant-b', {
      siteId: 'site-b1',
      timestamp: new Date().toISOString(),
    });

    expect(joinA).not.toHaveBeenCalled();
    expect(foreignData.activeSiteId).toBe('site-a1');
    expect(joinB).toHaveBeenCalledWith('site_site-b1');
    expect(ownData.activeSiteId).toBe('site-b1');
  });

  it('clears only the active site when site context updates with null', async () => {
    const emit =
      jest.fn<(event: string, payload: Record<string, unknown>) => boolean>();
    const to = jest
      .fn<Server['to']>()
      .mockReturnValue(asFake<ReturnType<Server['to']>>({ emit }));
    const leave = jest.fn();
    const join = jest.fn();
    const socketData = { activeSiteId: 'site-old', tenantId: 'tenant-a' };
    const fetchSockets = jest
      .fn<ReturnType<Server['in']>['fetchSockets']>()
      .mockResolvedValue([
        asFake<RemoteSocketFake>({
          data: socketData,
          rooms: new Set(['socket-1', 'user_user-1', 'site_site-old']),
          leave,
          join,
        }),
      ]);
    gateway.server = asFake<Server>({
      to,
      in: jest
        .fn<Server['in']>()
        .mockReturnValue(asFake<ReturnType<Server['in']>>({ fetchSockets })),
    });

    const payload: SiteContextUpdatedPayload = {
      siteId: null,
      timestamp: new Date().toISOString(),
    };

    await gateway.emitSiteContextUpdated('user-1', 'tenant-a', payload);

    expect(leave).not.toHaveBeenCalled();
    expect(join).not.toHaveBeenCalled();
    expect(socketData.activeSiteId).toBeNull();
  });

  it('follows repeated site context changes without dropping rooms', async () => {
    const leave = jest.fn();
    const join = jest.fn();
    const emit =
      jest.fn<(event: string, payload: Record<string, unknown>) => boolean>();
    const remoteSocket = (activeSiteId: string, siteRoom: string) =>
      asFake<RemoteSocketFake>({
        data: { activeSiteId, tenantId: 'tenant-a' },
        rooms: new Set(['socket-1', 'user_user-1', siteRoom]),
        leave,
        join,
      });
    const fetchSockets = jest
      .fn<ReturnType<Server['in']>['fetchSockets']>()
      .mockResolvedValueOnce([remoteSocket('site-old', 'site_site-old')])
      .mockResolvedValueOnce([remoteSocket('site-old', 'site_site-new')]);
    gateway.server = asFake<Server>({
      to: jest
        .fn<Server['to']>()
        .mockReturnValue(asFake<ReturnType<Server['to']>>({ emit })),
      in: jest
        .fn<Server['in']>()
        .mockReturnValue(asFake<ReturnType<Server['in']>>({ fetchSockets })),
    });

    await gateway.emitSiteContextUpdated('user-1', 'tenant-a', {
      siteId: 'site-new',
      timestamp: new Date().toISOString(),
    });
    await gateway.emitSiteContextUpdated('user-1', 'tenant-a', {
      siteId: 'site-third',
      timestamp: new Date().toISOString(),
    });

    expect(leave).not.toHaveBeenCalled();
    expect(join).toHaveBeenNthCalledWith(1, 'site_site-new');
    expect(join).toHaveBeenNthCalledWith(2, 'site_site-third');
  });

  describe('connectRedisClients', () => {
    it('rejects when connect does not finish before the timeout', async () => {
      await expect(
        connectRedisClients(() => new Promise(() => {}), 20),
      ).rejects.toThrow(/Redis connect timed out after 20ms/);
    });

    it('resolves when connect finishes before the timeout', async () => {
      await expect(
        connectRedisClients(() => Promise.resolve(), 200),
      ).resolves.toBeUndefined();
    });
  });

  describe('Redis adapter initialization', () => {
    afterEach(() => {
      mockPubConnect.mockReset();
      mockPubConnect.mockResolvedValue('OK');
      mockSubConnect.mockReset();
      mockSubConnect.mockResolvedValue('OK');
    });

    it('attaches Redis adapter when REDIS_URL is provided and connect succeeds', async () => {
      jest.clearAllMocks();
      const gatewayWithRedis = createGateway();
      const mockServer = {
        use: jest.fn(),
        adapter: jest.fn(),
      };

      gatewayWithRedis.afterInit(
        mockServer as unknown as Server,
        'redis://10.0.0.3:6379',
      );
      await gatewayWithRedis.onApplicationBootstrap();

      expect(Redis).toHaveBeenCalledWith('redis://10.0.0.3:6379', {
        lazyConnect: true,
        connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
      });
      expect(mockPubConnect).toHaveBeenCalled();
      expect(mockSubConnect).toHaveBeenCalled();
      expect(createAdapter).toHaveBeenCalled();
      expect(mockServer.adapter).toHaveBeenCalledWith('mock-redis-adapter');
    });

    it('attaches Redis adapter to root server when afterInit receives a Namespace object', async () => {
      jest.clearAllMocks();
      const gatewayWithRedis = createGateway();
      const rootServer = {
        adapter: jest.fn(),
      };
      const mockNamespace = {
        name: '/dashboard-realtime',
        adapter: { rooms: new Map(), sids: new Map() }, // Namespace.adapter is an Adapter instance, not a function
        server: rootServer,
        use: jest.fn(),
      };

      gatewayWithRedis.afterInit(
        mockNamespace as unknown as Server,
        'redis://10.0.0.3:6379',
      );
      await gatewayWithRedis.onApplicationBootstrap();

      expect(createAdapter).toHaveBeenCalled();
      expect(rootServer.adapter).toHaveBeenCalledWith('mock-redis-adapter');
    });

    it('does not attach adapter or log success when connect fails outside production', async () => {
      jest.clearAllMocks();
      mockPubConnect.mockRejectedValueOnce(new Error('Connection refused'));

      const gatewayWithRedis = createGateway();
      const mockServer = {
        use: jest.fn(),
        adapter: jest.fn(),
      };

      gatewayWithRedis.afterInit(
        mockServer as unknown as Server,
        'redis://10.0.0.3:6379',
      );
      await gatewayWithRedis.onApplicationBootstrap();

      expect(createAdapter).not.toHaveBeenCalled();
      expect(mockServer.adapter).not.toHaveBeenCalled();
    });

    it('registers handshake auth before Redis connect completes', async () => {
      jest.clearAllMocks();
      let releaseConnect: (() => void) | undefined;
      mockPubConnect.mockImplementation(
        () =>
          new Promise((resolve) => {
            releaseConnect = () => resolve('OK');
          }),
      );

      const gatewayWithRedis = createGateway();
      const mockServer = {
        use: jest.fn(),
        adapter: jest.fn(),
      };

      gatewayWithRedis.afterInit(
        mockServer as unknown as Server,
        'redis://10.0.0.3:6379',
      );

      expect(mockServer.use).toHaveBeenCalled();
      expect(createAdapter).not.toHaveBeenCalled();

      releaseConnect?.();
      await gatewayWithRedis.onApplicationBootstrap();
      expect(createAdapter).toHaveBeenCalled();
    });

    it('fails closed from onApplicationBootstrap when Redis connect fails in production', async () => {
      jest.clearAllMocks();
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      mockPubConnect.mockRejectedValueOnce(new Error('Connection refused'));

      const gatewayWithRedis = createGateway();
      const mockServer = {
        use: jest.fn(),
        adapter: jest.fn(),
      };

      try {
        gatewayWithRedis.afterInit(
          mockServer as unknown as Server,
          'redis://10.0.0.3:6379',
        );
        await expect(gatewayWithRedis.onApplicationBootstrap()).rejects.toThrow(
          /CRITICAL: Failed to connect to Redis at redis:\/\/10.0.0.3:6379/,
        );
      } finally {
        process.env.NODE_ENV = originalEnv;
      }

      expect(createAdapter).not.toHaveBeenCalled();
      expect(mockServer.adapter).not.toHaveBeenCalled();
    });

    it('keeps default in-memory adapter when REDIS_URL is unset', () => {
      jest.clearAllMocks();
      const gatewayWithoutRedis = createGateway();
      const mockServer = {
        use: jest.fn(),
        adapter: jest.fn(),
      };

      gatewayWithoutRedis.afterInit(mockServer as unknown as Server, undefined);

      expect(createAdapter).not.toHaveBeenCalled();
      expect(mockServer.adapter).not.toHaveBeenCalled();
    });

    it('closes the Redis clients at shutdown after the running cron jobs', async () => {
      jest.clearAllMocks();
      const gatewayWithRedis = createGateway();
      const mockServer = {
        use: jest.fn(),
        adapter: jest.fn(),
      };

      gatewayWithRedis.afterInit(
        mockServer as unknown as Server,
        'redis://10.0.0.3:6379',
      );
      await gatewayWithRedis.onApplicationBootstrap();
      let finishCronJobs!: () => void;
      mockWaitForRunningCronJobs.mockReturnValueOnce(
        new Promise((resolve) => {
          finishCronJobs = resolve;
        }),
      );
      const shutdown = gatewayWithRedis.onApplicationShutdown();
      await new Promise(setImmediate);
      expect(mockPubQuit).not.toHaveBeenCalled();
      finishCronJobs();
      await shutdown;

      expect(mockPubQuit).toHaveBeenCalledTimes(1);
      expect(mockSubQuit).toHaveBeenCalledTimes(1);
    });
  });
});
