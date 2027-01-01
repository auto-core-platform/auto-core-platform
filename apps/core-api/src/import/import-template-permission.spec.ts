import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { OPERATION_TABLE } from '../permissions/operation-table.js';
import { ImportController } from './import.controller.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';

type Handler = (...args: never[]) => unknown;

const TEMPLATE_ROUTES = [
  ['getTemplate', '/api/imports/templates/CUSTOMER'],
  ['downloadTemplateCsv', '/api/imports/templates/CUSTOMER/csv'],
  ['listEntityTypes', '/api/imports/entity-types'],
] as const;

function guardFor(role: LegacyRole, handler: string, path: string) {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role)),
    },
  } as never);
  const context = {
    getClass: () => ImportController,
    getHandler: () =>
      ImportController.prototype[handler as keyof ImportController] as Handler,
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'uid-1', tenantId: 'tenant-1', role },
        method: 'GET',
        path,
      }),
    }),
  } as unknown as ExecutionContext;
  return { guard: new PermissionGuard(resolver), context };
}

describe('import template routes follow import.template.read (AUT-2216)', () => {
  it.each(TEMPLATE_ROUTES.map(([handler]) => handler))(
    '%s is classified under import.template.read',
    (handler: string) => {
      expect(OPERATION_TABLE[`ImportController.${handler}`]).toMatchObject({
        permissions: ['import.template.read'],
      });
    },
  );

  describe.each(TEMPLATE_ROUTES)('%s', (handler, path) => {
    it.each<LegacyRole>(['ADMIN', 'SALES'])('allows %s (200)', async (role) => {
      const { guard, context } = guardFor(role, handler, path);
      await expect(guard.canActivate(context)).resolves.toBe(true);
    });

    it.each<LegacyRole>(['ACCOUNTING', 'TECH'])(
      'refuses %s (403)',
      async (role) => {
        const { guard, context } = guardFor(role, handler, path);
        await expect(guard.canActivate(context)).rejects.toThrow(
          ForbiddenException,
        );
      },
    );
  });
});
