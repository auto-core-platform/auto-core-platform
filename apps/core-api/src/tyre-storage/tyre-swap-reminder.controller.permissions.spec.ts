import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApiRootModule } from '../api-root.module.js';
import { OPERATION_TABLE } from '../permissions/operation-table.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../permissions/route-inventory.js';
import { TyreStorageController } from './tyre-storage.controller.js';
import type { LegacyRole } from '../permissions/operation-types.js';
import { memberRow } from '../permissions/member-row.spec.support.js';

type Handler = (...args: never[]) => unknown;

const HANDLERS = {
  previewSwapReminders: {
    method: 'POST',
    path: '/api/tyre-sets/due-for-swap/reminders/preview',
  },
  sendSwapReminders: {
    method: 'POST',
    path: '/api/tyre-sets/due-for-swap/reminders',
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
    getClass: () => TyreStorageController,
    getHandler: () => TyreStorageController.prototype[handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('TyreStorageController swap reminder permissions (AUT-2100)', () => {
  it('registers both routes and maps them to the tyre set update permission', () => {
    const routes = listRegisteredRoutes(ApiRootModule).filter((route) =>
      HANDLER_NAMES.some(
        (name) => route.id === `TyreStorageController.${name}`,
      ),
    );

    expect(routes).toHaveLength(HANDLER_NAMES.length);
    for (const name of HANDLER_NAMES) {
      expect(OPERATION_TABLE[`TyreStorageController.${name}`]).toMatchObject({
        kind: 'protected',
        permissions: ['tyre.set.update'],
      });
    }
  });

  it.each(['ACCOUNTING', 'TECH'])(
    'denies %s on both reminder routes with 403',
    async (role) => {
      for (const name of HANDLER_NAMES) {
        await expect(canActivate(role, name)).rejects.toThrow(
          ForbiddenException,
        );
      }
    },
  );

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'allows %s on both reminder routes',
    async (role) => {
      for (const name of HANDLER_NAMES) {
        await expect(canActivate(role, name)).resolves.toBe(true);
      }
    },
  );
});
