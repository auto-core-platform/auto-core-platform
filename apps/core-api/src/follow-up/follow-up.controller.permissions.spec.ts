import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApiRootModule } from '../api-root.module.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../permissions/route-inventory.js';
import { FollowUpController } from './follow-up.controller.js';

type Handler = (...args: never[]) => unknown;

const HANDLERS = {
  history: { method: 'GET', path: '/api/follow-ups' },
  record: { method: 'POST', path: '/api/follow-ups' },
  recordCallReason: { method: 'POST', path: '/api/follow-ups/call-reasons' },
  vehicleNoticeHistory: {
    method: 'GET',
    path: '/api/follow-ups/vehicle-notices/:noticeId',
  },
  recordForVehicleNotices: {
    method: 'POST',
    path: '/api/follow-ups/vehicle-notices',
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
    getClass: () => FollowUpController,
    getHandler: () => FollowUpController.prototype[handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('FollowUpController permissions (AUT-1769)', () => {
  it('registers the PermissionGuard on every follow-up route', () => {
    const routes = listRegisteredRoutes(ApiRootModule).filter((route) =>
      route.id.startsWith('FollowUpController.'),
    );

    expect(routes).toHaveLength(HANDLER_NAMES.length);
    for (const route of routes) {
      expect(route.guardTypes).toContain(PermissionGuard);
    }
  });

  it.each(['ACCOUNTING', 'TECH'])(
    'denies %s on every follow-up route with 403',
    async (role) => {
      for (const name of HANDLER_NAMES) {
        await expect(canActivate(role, name)).rejects.toThrow(
          ForbiddenException,
        );
      }
    },
  );

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'allows %s on every follow-up route',
    async (role) => {
      for (const name of HANDLER_NAMES) {
        await expect(canActivate(role, name)).resolves.toBe(true);
      }
    },
  );
});
