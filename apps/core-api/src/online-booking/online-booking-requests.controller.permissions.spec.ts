import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApiRootModule } from '../api-root.module.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../permissions/route-inventory.js';
import { OnlineBookingRequestsController } from './online-booking-requests.controller.js';

type Handler = (...args: never[]) => unknown;

const HANDLERS = {
  list: { method: 'GET', path: '/api/online-booking/requests' },
  summary: { method: 'GET', path: '/api/online-booking/requests/summary' },
  match: { method: 'GET', path: '/api/online-booking/requests/r1/match' },
  history: { method: 'GET', path: '/api/online-booking/requests/history' },
  accept: { method: 'POST', path: '/api/online-booking/requests/r1/accept' },
  reject: { method: 'POST', path: '/api/online-booking/requests/r1/reject' },
  setRetentionHold: {
    method: 'POST',
    path: '/api/online-booking/requests/r1/retention-hold',
  },
} as const;

type HandlerName = keyof typeof HANDLERS;
const HANDLER_NAMES = Object.keys(HANDLERS) as HandlerName[];

function canActivate(role: string, handler: HandlerName): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const request = {
    user: { userId: 'uid-1', tenantId: 'tenant-1', role },
    ...HANDLERS[handler],
  };
  const context = {
    getClass: () => OnlineBookingRequestsController,
    getHandler: () =>
      OnlineBookingRequestsController.prototype[handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('OnlineBookingRequestsController permissions (AUT-1878)', () => {
  it('registers the PermissionGuard on every booking-request route', () => {
    const routes = listRegisteredRoutes(ApiRootModule).filter((route) =>
      route.id.startsWith('OnlineBookingRequestsController.'),
    );

    expect(routes).toHaveLength(HANDLER_NAMES.length);
    for (const route of routes) {
      expect(route.guardTypes).toContain(PermissionGuard);
    }
  });

  describe.each(['ACCOUNTING', 'TECH'])('role %s', (role) => {
    it.each(HANDLER_NAMES)('denies %s with 403', async (name) => {
      await expect(canActivate(role, name)).rejects.toThrow(ForbiddenException);
    });
  });

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'still allows %s on every booking-request route',
    async (role) => {
      for (const name of HANDLER_NAMES) {
        await expect(canActivate(role, name)).resolves.toBe(true);
      }
    },
  );
});
