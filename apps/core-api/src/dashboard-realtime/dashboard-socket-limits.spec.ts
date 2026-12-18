import { jest } from '@jest/globals';
import type { Logger } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import type { Socket } from 'socket.io';
import type { AuthService } from '../auth/auth.service.js';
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
  };
  socket.id = id;
  socket.data = {};
  socket.handshake = { auth: { token: 'tok' }, address, headers };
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
    authenticateBearerToken: jest
      .fn<AuthService['authenticateBearerToken']>()
      .mockResolvedValue({ userId: 'u1', tenantId: 't1' } as never),
  } as unknown as AuthService;
  const logger = { debug: jest.fn() } as unknown as Logger;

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

  it('rate-limits handshakes per IP before authenticating', async () => {
    jest.mocked(authService.authenticateBearerToken).mockClear();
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

  it('allows handshakes again after the window', () => {
    let now = 0;
    const limits = new DashboardSocketLimits(10, 1, 1000, () => now);
    expect(limits.allowHandshake('ip')).toBe(true);
    expect(limits.allowHandshake('ip')).toBe(false);
    now = 1001;
    expect(limits.allowHandshake('ip')).toBe(true);
  });

  it('takes the client IP from the trusted proxy hop', () => {
    const socket = fakeSocket('x', '10.9.9.9', {
      'x-forwarded-for': '6.6.6.6, 1.2.3.4',
    });
    expect(resolveHandshakeIp(socket, 1)).toBe('1.2.3.4');
    expect(resolveHandshakeIp(socket, 0)).toBe('10.9.9.9');
  });
});
