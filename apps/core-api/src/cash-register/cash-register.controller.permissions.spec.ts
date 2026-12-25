import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { CashRegisterController } from './cash-register.controller.js';

type Handler = (...args: never[]) => unknown;

function guardFor(role: string, handler: Handler) {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue({ role, demo_access_expires_at: null }),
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

const { listCashRegisters, createCashRegister } =
  CashRegisterController.prototype;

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
