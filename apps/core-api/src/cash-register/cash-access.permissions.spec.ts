import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  PermissionResolver,
  isMcpToolAllowed,
  legacyAccess,
} from '../permissions/permission-resolver.js';
import { MCP_TOOL_TABLE } from '../permissions/operation-table.js';
import { CashRegisterAccessController } from './cash-register-access.controller.js';
import { CashRegisterActionsController } from './cash-register-actions.controller.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';

const ROLES = [
  'OWNER',
  'ADMIN',
  'ACCOUNTING',
  'SALES',
  'TECH',
  'DEMO',
] as const;
const ADMINS = ['OWNER', 'ADMIN'];
const BACK = [...ADMINS, 'ACCOUNTING'];
const CASHIERS = [...BACK, 'SALES'];

const actions = CashRegisterActionsController.prototype;
const settings = CashRegisterAccessController.prototype;

const ROUTES = [
  [CashRegisterActionsController, actions.takePayment, CASHIERS],
  [CashRegisterActionsController, actions.reprintReceipt, CASHIERS],
  [CashRegisterActionsController, actions.recordExpense, CASHIERS],
  [CashRegisterActionsController, actions.recordTransfer, CASHIERS],
  [CashRegisterActionsController, actions.payOutCredit, BACK],
  [CashRegisterActionsController, actions.correctPayment, CASHIERS],
  [CashRegisterActionsController, actions.closeDay, CASHIERS],
  [CashRegisterActionsController, actions.recordPrivateMovement, ADMINS],
  [CashRegisterActionsController, actions.listApprovals, BACK],
  [CashRegisterActionsController, actions.confirmApproval, BACK],
  [CashRegisterAccessController, settings.updateLimits, ADMINS],
  [CashRegisterAccessController, settings.listUsers, BACK],
  [CashRegisterAccessController, settings.setUsers, ADMINS],
] as const;

async function allowed(
  role: string,
  controller: object,
  handler: (...args: never[]) => unknown,
): Promise<boolean> {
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
    path: '/api/sites/site-1/cash-registers/r-1/clearances/payment',
  };
  const context = {
    getClass: () => controller,
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  try {
    return await new PermissionGuard(resolver).canActivate(context);
  } catch (error) {
    if (error instanceof ForbiddenException) return false;
    throw error;
  }
}

describe('cash register role table (AUT-4575)', () => {
  it.each(ROUTES.map((route) => [route[1].name, ...route] as const))(
    '%s: only its roles pass, demo and technicians never',
    async (_name, controller, handler, roles) => {
      const passed: string[] = [];
      for (const role of ROLES) {
        if (await allowed(role, controller, handler)) passed.push(role);
      }
      expect(passed).toEqual(ROLES.filter((role) => roles.includes(role)));
    },
  );

  it('offers agents no cash register action', () => {
    const access = legacyAccess('OWNER');
    const tools = Object.entries(MCP_TOOL_TABLE).filter(
      ([tool, entry]) =>
        entry.kind === 'protected' &&
        entry.permissions.some((id) => id.startsWith('cash_register.')) &&
        isMcpToolAllowed(tool, access),
    );
    expect(tools).toEqual([]);
  });
});
