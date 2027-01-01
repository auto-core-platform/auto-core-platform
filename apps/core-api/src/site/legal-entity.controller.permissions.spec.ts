import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { LegalEntityController } from './site.controller.js';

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
    method: 'PATCH',
    path: '/api/legal-entities/le-1',
  };
  const context = {
    getClass: () => LegalEntityController,
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { guard: new PermissionGuard(resolver), context };
}

const proto = LegalEntityController.prototype;
const writes: [string, Handler][] = [
  ['createLegalEntity', proto.createLegalEntity],
  ['updateLegalEntity', proto.updateLegalEntity],
  ['updateAccountingProfile', proto.updateAccountingProfile],
  ['addBankAccount', proto.addBankAccount],
  ['removeBankAccount', proto.removeBankAccount],
];

const reads: [string, Handler][] = [
  ['listBankAccounts', proto.listBankAccounts],
];

describe('LegalEntityController role matrix (AUT-1661)', () => {
  describe.each(reads)('%s (AUT-2922)', (_name, handler) => {
    it.each(['SALES', 'TECH'])('%s is denied', async (role) => {
      const { guard, context } = guardFor(role, handler);
      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it.each(['ACCOUNTING', 'ADMIN'])('%s is allowed', async (role) => {
      const { guard, context } = guardFor(role, handler);
      await expect(guard.canActivate(context)).resolves.toBe(true);
    });
  });

  describe.each(writes)('%s', (_name, handler) => {
    it.each(['ACCOUNTING', 'SALES', 'TECH'])('%s is denied', async (role) => {
      const { guard, context } = guardFor(role, handler);
      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('ADMIN is allowed', async () => {
      const { guard, context } = guardFor('ADMIN', handler);
      await expect(guard.canActivate(context)).resolves.toBe(true);
    });
  });
});
