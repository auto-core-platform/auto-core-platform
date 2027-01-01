import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { CashRegisterController } from './cash-register.controller.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';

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
    method: 'POST',
    path: '/api/sites/site-1/cash-registers',
  };
  const context = {
    getClass: () => CashRegisterController,
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { guard: new PermissionGuard(resolver), context };
}

const {
  listCashRegisters,
  createCashRegister,
  saveFinanzOnlineUser,
  setUpCashRegister,
  decommissionCashRegister,
  listRegisterReceipts,
  markRegisterReceiptPrinted,
  getTseTaxReport,
} = CashRegisterController.prototype;

describe('CashRegisterController role matrix (AUT-4488)', () => {
  it.each([
    ['list', 'ACCOUNTING', listCashRegisters],
    ['list', 'ADMIN', listCashRegisters],
    ['create', 'ADMIN', createCashRegister],
    ['create', 'OWNER', createCashRegister],
  ] as const)('%s: %s is allowed', async (_name, role, handler) => {
    const { guard, context } = guardFor(role, handler);
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it.each([
    ['list', 'SALES', listCashRegisters],
    ['list', 'TECH', listCashRegisters],
    ['create', 'ACCOUNTING', createCashRegister],
    ['create', 'SALES', createCashRegister],
    ['create', 'TECH', createCashRegister],
  ] as const)('%s: %s is denied (403)', async (_name, role, handler) => {
    const { guard, context } = guardFor(role, handler);
    await expect(guard.canActivate(context)).rejects.toThrow(
      ForbiddenException,
    );
  });
});

describe('CashRegisterController role matrix, Austria (AUT-4498)', () => {
  const manage = [
    saveFinanzOnlineUser,
    setUpCashRegister,
    decommissionCashRegister,
    markRegisterReceiptPrinted,
  ] as Handler[];

  it.each(['OWNER', 'ADMIN'])('%s may run every step', async (role) => {
    for (const handler of [...manage, listRegisterReceipts as Handler]) {
      const { guard, context } = guardFor(role, handler);
      await expect(guard.canActivate(context)).resolves.toBe(true);
    }
  });

  it('ACCOUNTING may only read the receipts', async () => {
    const read = guardFor('ACCOUNTING', listRegisterReceipts);
    await expect(read.guard.canActivate(read.context)).resolves.toBe(true);
  });

  it.each(['ACCOUNTING', 'SALES', 'TECH'])(
    '%s is denied every change (403)',
    async (role) => {
      for (const handler of manage) {
        const { guard, context } = guardFor(role, handler);
        await expect(guard.canActivate(context)).rejects.toThrow(
          ForbiddenException,
        );
      }
    },
  );

  it.each(['SALES', 'TECH'])('%s cannot read receipts (403)', async (role) => {
    const { guard, context } = guardFor(role, listRegisterReceipts);
    await expect(guard.canActivate(context)).rejects.toThrow(
      ForbiddenException,
    );
  });
});

describe('CashRegisterController role matrix, Germany (AUT-4687)', () => {
  const manage = [
    setUpCashRegister,
    decommissionCashRegister,
    getTseTaxReport,
  ] as Handler[];

  it.each(['OWNER', 'ADMIN'])('%s may set up, end and report', async (role) => {
    for (const handler of manage) {
      const { guard, context } = guardFor(role, handler);
      await expect(guard.canActivate(context)).resolves.toBe(true);
    }
  });

  it.each(['ACCOUNTING', 'SALES', 'TECH'])(
    '%s is denied (403)',
    async (role) => {
      for (const handler of manage) {
        const { guard, context } = guardFor(role, handler);
        await expect(guard.canActivate(context)).rejects.toThrow(
          ForbiddenException,
        );
      }
    },
  );
});
