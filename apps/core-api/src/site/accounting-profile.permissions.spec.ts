import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { LegalEntityController } from './site.controller.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';

type Handler = (...args: never[]) => unknown;

function decide(role: LegacyRole, handler: Handler) {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role)),
    },
  } as never);
  const context = {
    getClass: () => LegalEntityController,
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'uid-1', tenantId: 'tenant-1', role },
        method: 'GET',
        path: '/api/legal-entities/le-1/accounting-profile',
      }),
    }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

const proto = LegalEntityController.prototype;

describe('LegalEntityController accounting profile role matrix (AUT-3473)', () => {
  it.each<LegacyRole>(['OWNER', 'ADMIN', 'ACCOUNTING'])(
    '%s may read it',
    async (role) => {
      await expect(decide(role, proto.getAccountingProfile)).resolves.toBe(
        true,
      );
    },
  );

  it.each<LegacyRole>(['SALES', 'TECH', 'DEMO'])(
    '%s may not read it',
    async (role) => {
      await expect(decide(role, proto.getAccountingProfile)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it.each<LegacyRole>(['ACCOUNTING', 'SALES', 'TECH', 'DEMO'])(
    '%s may not change it',
    async (role) => {
      await expect(decide(role, proto.updateAccountingProfile)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );
});
