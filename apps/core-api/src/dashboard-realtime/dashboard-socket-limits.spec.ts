import { describe, expect, it, vi } from 'vitest';
import type { Logger } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import type { Socket } from 'socket.io';
import type { AuthService } from '../auth/auth.service.js';
import { resolveTrustProxySetting } from '../common/http/trusted-proxy.js';
import { createSocketAuthMiddleware } from './dashboard.gateway.js';
import {
  DASHBOARD_MAX_SOCKETS_PER_USER,
  DashboardSocketLimits,
  resolveHandshakeIp,
} from './dashboard-socket-limits.js';

function fakeSocket(id: string, address = '10.0.0.1', headers = {}) {
  const socket = new EventEmitter() as EventEmitter & {
    id: string;
    data: Record<string, unknown>;
    handshake: unknown;
    conn: EventEmitter & { readyState: string };
  };
  socket.id = id;
  socket.data = {};
  socket.handshake = { auth: { token: 'tok' }, address, headers };
  socket.conn = Object.assign(new EventEmitter(), { readyState: 'open' });
  return socket as unknown as Socket & EventEmitter;
}

function connect(
  middleware: ReturnType<typeof createSocketAuthMiddleware>,
  socket: Socket,
): Promise<Error | undefined> {
  return new Promise((resolve) => middleware(socket, resolve));
}

describe('dashboard socket limits', () => {
  const authService = {
    authenticateBearerToken: vi
      .fn<AuthService['authenticateBearerToken']>()
      .mockResolvedValue({ userId: 'u1', tenantId: 't1' } as never),
    // By default no token is validly signed, so handshakes count per address.
    verifiedTokenSubject: vi
      .fn<AuthService['verifiedTokenSubject']>()
      .mockResolvedValue(undefined),
  } as unknown as AuthService;
  const logger = { debug: vi.fn() } as unknown as Logger;

  it('rejects the 11th connection of a user and frees a slot on disconnect', async () => {
    const middleware = createSocketAuthMiddleware(
      authService,
      logger,
      undefined,
      new DashboardSocketLimits(DASHBOARD_MAX_SOCKETS_PER_USER, 1000),
    );
    const sockets = Array.from(
      { length: DASHBOARD_MAX_SOCKETS_PER_USER },
      (_, i) => fakeSocket(`s${i}`),
    );
    for (const socket of sockets) {
      expect(await connect(middleware, socket)).toBeUndefined();
    }
    const eleventh = await connect(middleware, fakeSocket('s11'));
    expect(eleventh?.message).toBe('Too many connections');

    sockets[0].emit('disconnect');
    expect(await connect(middleware, fakeSocket('s12'))).toBeUndefined();
  });

  it('frees the slot when the connection closes before the handshake finishes', async () => {
    const middleware = createSocketAuthMiddleware(
      authService,
      logger,
      undefined,
      new DashboardSocketLimits(1, 1000),
    );
    const dropped = fakeSocket('dropped') as Socket & {
      conn: EventEmitter;
    };
    expect(await connect(middleware, dropped)).toBeUndefined();
    // socket.io drops the socket without emitting `disconnect`; only the engine connection closes.
    dropped.conn.emit('close');
    expect(await connect(middleware, fakeSocket('next'))).toBeUndefined();
  });

  it('frees the slot when the connection is already closed once authentication ends', async () => {
    const middleware = createSocketAuthMiddleware(
      authService,
      logger,
      undefined,
      new DashboardSocketLimits(1, 1000),
    );
    const gone = fakeSocket('gone') as Socket & {
      conn: { readyState: string };
    };
    gone.conn.readyState = 'closed';
    await connect(middleware, gone);
    expect(await connect(middleware, fakeSocket('next'))).toBeUndefined();
  });

  it('rate-limits handshakes per IP before authenticating', async () => {
    vi.mocked(authService.authenticateBearerToken).mockClear();
    const middleware = createSocketAuthMiddleware(
      authService,
      logger,
      undefined,
      new DashboardSocketLimits(100, 2),
    );
    expect(await connect(middleware, fakeSocket('a'))).toBeUndefined();
    expect(await connect(middleware, fakeSocket('b'))).toBeUndefined();
    const blocked = await connect(middleware, fakeSocket('c'));
    expect(blocked?.message).toBe('Too many connections');
    expect(authService.authenticateBearerToken).toHaveBeenCalledTimes(2);
    expect(
      await connect(middleware, fakeSocket('d', '10.0.0.2')),
    ).toBeUndefined();
  });

  it('counts handshakes with a valid token per user, so one address can reconnect at once', async () => {
    const middleware = createSocketAuthMiddleware(
      {
        authenticateBearerToken: vi
          .fn<AuthService['authenticateBearerToken']>()
          .mockResolvedValue({ tenantId: 't1' } as never),
        verifiedTokenSubject: vi.fn(async (header?: string) =>
          header?.replace('Bearer ', ''),
        ),
      } as unknown as AuthService,
      logger,
      undefined,
      new DashboardSocketLimits(100, 2),
    );
    const socketOf = (id: string, token: string) => {
      const socket = fakeSocket(id);
      socket.handshake.auth = { token };
      return socket;
    };

    for (let user = 0; user < 90; user += 1) {
      expect(
        await connect(middleware, socketOf(`s${user}`, `user-${user}`)),
      ).toBeUndefined();
    }
    expect(
      await connect(middleware, socketOf('again', 'user-0')),
    ).toBeUndefined();
    const flood = await connect(middleware, socketOf('flood', 'user-0'));
    expect(flood?.message).toBe('Too many connections');
  });

  it('allows handshakes again after the window', () => {
    let now = 0;
    const limits = new DashboardSocketLimits(10, 1, 1000, () => now);
    expect(limits.allowHandshake('ip')).toBe(true);
    expect(limits.allowHandshake('ip')).toBe(false);
    now = 1001;
    expect(limits.allowHandshake('ip')).toBe(true);
  });

  it('skips forwarded hops that the trust setting covers (Firebase Hosting CIDRs)', () => {
    const trust = resolveTrustProxySetting('1', '35.1.0.0/16');
    const socket = fakeSocket('x', '10.9.9.9', {
      'x-forwarded-for': '6.6.6.6, 203.0.113.7, 35.1.2.3',
    });
    expect(resolveHandshakeIp(socket, trust)).toBe('203.0.113.7');
  });

  it('takes the client IP from the trusted proxy hop', () => {
    const socket = fakeSocket('x', '10.9.9.9', {
      'x-forwarded-for': '6.6.6.6, 1.2.3.4',
    });
    expect(resolveHandshakeIp(socket, 1)).toBe('1.2.3.4');
    expect(resolveHandshakeIp(socket, 0)).toBe('10.9.9.9');
  });
});
