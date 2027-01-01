import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { FinanceController } from './finance.controller.js';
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
    path: '/api/finance/revenue-groups',
  };
  const context = {
    getClass: () => FinanceController,
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { guard: new PermissionGuard(resolver), context };
}

const proto = FinanceController.prototype;
const revenueGroupWrite: [string, Handler] = [
  'createRevenueGroup',
  proto.createRevenueGroup,
];
const writes: [string, Handler][] = [
  ['updateSettings', proto.updateSettings],
  ['upsertCostBearerPayer', proto.upsertCostBearerPayer],
  ['deleteCostBearerPayer', proto.deleteCostBearerPayer],
];
const all: [string, Handler][] = [
  revenueGroupWrite,
  ['updateRevenueGroup', proto.updateRevenueGroup],
  ...writes,
  ['getSettings', proto.getSettings],
  ['listCostBearerPayers', proto.listCostBearerPayers],
  ['getRevenueGroups', proto.getRevenueGroups],
  ['getRevenueGroupTaxRates', proto.getRevenueGroupTaxRates],
];

describe('FinanceController role matrix (AUT-2173)', () => {
  it.each(['ACCOUNTING', 'TECH'])('%s is denied all writes', async (role) => {
    for (const [, handler] of writes) {
      const { guard, context } = guardFor(role, handler);
      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );
    }
  });

  it.each(['ACCOUNTING', 'ADMIN'])(
    '%s may create revenue groups (AUT-2174)',
    async (role) => {
      const { guard, context } = guardFor(role, proto.createRevenueGroup);
      await expect(guard.canActivate(context)).resolves.toBe(true);
    },
  );

  it.each(['ACCOUNTING', 'ADMIN'])(
    '%s may edit revenue groups (AUT-2169)',
    async (role) => {
      const { guard, context } = guardFor(role, proto.updateRevenueGroup);
      await expect(guard.canActivate(context)).resolves.toBe(true);
    },
  );

  it.each(['SALES', 'TECH', 'DEMO'])(
    '%s is denied editing revenue groups (AUT-2169)',
    async (role) => {
      const { guard, context } = guardFor(role, proto.updateRevenueGroup);
      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it.each(['SALES', 'TECH', 'DEMO'])(
    '%s is denied creating revenue groups',
    async (role) => {
      const { guard, context } = guardFor(role, proto.createRevenueGroup);
      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it.each(['ACCOUNTING', 'ADMIN'])(
    '%s may read the allowed revenue group tax rates (AUT-2277)',
    async (role) => {
      const { guard, context } = guardFor(role, proto.getRevenueGroupTaxRates);
      await expect(guard.canActivate(context)).resolves.toBe(true);
    },
  );

  it.each(['SALES', 'TECH', 'DEMO'])(
    '%s is denied the allowed revenue group tax rates (AUT-2277)',
    async (role) => {
      const { guard, context } = guardFor(role, proto.getRevenueGroupTaxRates);
      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it.each(['ACCOUNTING', 'SALES'])(
    '%s may read revenue groups (AUT-3473)',
    async (role) => {
      const { guard, context } = guardFor(role, proto.getRevenueGroups);
      await expect(guard.canActivate(context)).resolves.toBe(true);
    },
  );

  it('ADMIN keeps full access', async () => {
    for (const [, handler] of all) {
      const { guard, context } = guardFor('ADMIN', handler);
      await expect(guard.canActivate(context)).resolves.toBe(true);
    }
  });
});

describe('FinanceController revenue report role matrix (AUT-4415)', () => {
  const handler = proto.getRevenueStatement as Handler;

  it.each(['OWNER', 'ADMIN', 'ACCOUNTING'])('%s can open it', async (role) => {
    const { guard, context } = guardFor(role, handler);
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it.each(['SALES', 'TECH', 'DEMO'])('%s is denied', async (role) => {
    const { guard, context } = guardFor(role, handler);
    await expect(guard.canActivate(context)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
