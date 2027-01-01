import { type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { VendorArticleController } from './vendor-article.controller.js';
import type { LegacyRole } from '../permissions/operation-types.js';
import { memberRow } from '../permissions/member-row.spec.support.js';

const ROUTES = [
  { handler: 'create', method: 'POST', path: '/api/vendors/v1/articles' },
  { handler: 'update', method: 'PATCH', path: '/api/vendors/v1/articles/a1' },
  { handler: 'remove', method: 'DELETE', path: '/api/vendors/v1/articles/a1' },
] as const;

function canActivate(
  role: string,
  route: (typeof ROUTES)[number],
): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const context = {
    getClass: () => VendorArticleController,
    getHandler: () => VendorArticleController.prototype[route.handler],
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'uid-1', tenantId: 'tenant-1', role },
        method: route.method,
        path: route.path,
      }),
    }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

const matrix = (roles: string[]) =>
  roles.flatMap((role) => ROUTES.map((route) => [role, route] as const));

describe('VendorArticleController permissions (AUT-3712)', () => {
  it.each(matrix(['TECH', 'DEMO', 'ACCOUNTING']))(
    'forbids %s %o',
    async (role, route) => {
      await expect(canActivate(role, route)).rejects.toThrow();
    },
  );

  // SALES is the role of the Teiledienst.
  it.each(matrix(['OWNER', 'ADMIN', 'SALES']))(
    'allows %s %o',
    async (role, route) => {
      await expect(canActivate(role, route)).resolves.toBe(true);
    },
  );
});
