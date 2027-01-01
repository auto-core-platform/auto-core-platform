import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { BrandController } from './brand.controller.js';
import type { LegacyRole } from '../permissions/operation-types.js';
import { memberRow } from '../permissions/member-row.spec.support.js';

type Handler = (...args: never[]) => unknown;

function guardFor(role: string, handler: Handler) {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const request = {
    user: { userId: 'uid-1', tenantId: 'tenant-1', role },
    method: 'GET',
    path: '/api/brands',
  };
  const context = {
    getClass: () => BrandController,
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { guard: new PermissionGuard(resolver), context };
}

const proto = BrandController.prototype;
const writes: [string, Handler][] = [
  ['create', proto.create],
  ['update', proto.update],
  ['merge', proto.merge],
  ['remove', proto.remove],
];
const reads: [string, Handler][] = [
  ['findAll', proto.findAll],
  ['findOne', proto.findOne],
];

describe('BrandController role matrix (AUT-2138)', () => {
  it.each(['ACCOUNTING', 'TECH'])(
    '%s is denied create, update and delete',
    async (role) => {
      for (const [, handler] of writes) {
        const { guard, context } = guardFor(role, handler);
        await expect(guard.canActivate(context)).rejects.toThrow(
          ForbiddenException,
        );
      }
    },
  );

  it.each(['ACCOUNTING', 'TECH'])('%s is denied reads', async (role) => {
    for (const [, handler] of reads) {
      const { guard, context } = guardFor(role, handler);
      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );
    }
  });

  it.each(['ADMIN', 'SALES'])('%s keeps full access', async (role) => {
    for (const [, handler] of [...writes, ...reads]) {
      const { guard, context } = guardFor(role, handler);
      await expect(guard.canActivate(context)).resolves.toBe(true);
    }
  });
});
