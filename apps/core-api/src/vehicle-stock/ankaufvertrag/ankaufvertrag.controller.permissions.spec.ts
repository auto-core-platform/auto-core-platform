import { describe, expect, it, jest } from '@jest/globals';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { ApiRootModule } from '../../api-root.module.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { PermissionResolver } from '../../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../../permissions/route-inventory.js';
import { AnkaufvertragController } from './ankaufvertrag.controller.js';
import { memberRow } from '../../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../../permissions/operation-types.js';

type Handler = (...args: never[]) => unknown;

const BASE = '/api/vehicle-purchases/p1/purchase-contract';
const HANDLERS = {
  getText: { method: 'GET', path: '/api/vehicle-purchase-contract-text' },
  getState: { method: 'GET', path: BASE },
  getVersionPdf: { method: 'GET', path: `${BASE}/versions/1/pdf` },
  saveDetails: { method: 'PUT', path: `${BASE}/details` },
  createVersion: { method: 'POST', path: `${BASE}/versions` },
  uploadSignedCopy: { method: 'POST', path: `${BASE}/signed-copy` },
  downloadSignedCopy: { method: 'GET', path: `${BASE}/signed-copy` },
} as const;

type HandlerName = keyof typeof HANDLERS;
const NAMES = Object.keys(HANDLERS) as HandlerName[];

function canActivate(role: LegacyRole, handler: HandlerName): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role)),
    },
  } as never);
  const request = {
    user: { userId: 'uid-1', tenantId: 'tenant-1', role },
    ...HANDLERS[handler],
  };
  const context = {
    getClass: () => AnkaufvertragController,
    getHandler: () => AnkaufvertragController.prototype[handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('AnkaufvertragController permissions', () => {
  it('guards every route', () => {
    const routes = listRegisteredRoutes(ApiRootModule).filter((route) =>
      route.id.startsWith('AnkaufvertragController.'),
    );

    expect(routes).toHaveLength(NAMES.length);
    for (const route of routes) {
      expect(route.guardTypes).toContain(PermissionGuard);
    }
  });

  it.each<LegacyRole>(['ACCOUNTING', 'TECH'])(
    'denies %s on every contract route with 403',
    async (role) => {
      for (const name of NAMES) {
        await expect(canActivate(role, name)).rejects.toThrow(
          ForbiddenException,
        );
      }
    },
  );

  it.each<LegacyRole>(['OWNER', 'ADMIN', 'SALES'])(
    'allows %s on every contract route',
    async (role) => {
      for (const name of NAMES) {
        await expect(canActivate(role, name)).resolves.toBe(true);
      }
    },
  );
});
