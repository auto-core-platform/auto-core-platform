import { describe, expect, it, jest } from '@jest/globals';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { ApiRootModule } from '../api-root.module.js';
import { AccountingWriteGuard } from './accounting-write.guard.js';
import { memberRow } from './member-row.spec.support.js';
import type { LegacyRole } from './operation-types.js';
import { PermissionGuard } from './permission.guard.js';
import { PermissionResolver } from './permission-resolver.js';
import { listRegisteredRoutes } from './route-inventory.js';

/** AUT-4909: rights of the repair order as for the check-in; the terms as for the other legal entity settings. */
const ORDER_ROUTES = [
  'get',
  'sign',
  'print',
  'waive',
  'uploadScan',
  'getPdf',
  'getScan',
].map((handler) => `WorkshopRepairOrderController.${handler}`);

const routes = new Map(
  listRegisteredRoutes(ApiRootModule).map((route) => [route.id, route]),
);

async function decide(role: string, id: string): Promise<boolean> {
  const route = routes.get(id);
  if (!route) throw new Error(`Unknown route ${id}`);
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const context = {
    getType: () => 'http',
    getClass: () => route.controller,
    getHandler: () => route.handler,
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'u-1', tenantId: 't-1', role },
        method: route.method,
        path: route.path.replace(/:\w+/g, 'x'),
      }),
    }),
  } as unknown as ExecutionContext;
  try {
    new AccountingWriteGuard().canActivate(context);
    return await new PermissionGuard(resolver).canActivate(context);
  } catch (error) {
    if (error instanceof ForbiddenException) return false;
    throw error;
  }
}

describe('AUT-4909 repair order role matrix', () => {
  it.each(ORDER_ROUTES)('office roles may call %s', async (id) => {
    for (const role of ['OWNER', 'ADMIN', 'SALES']) {
      await expect(decide(role, id)).resolves.toBe(true);
    }
  });

  it.each(ORDER_ROUTES)(
    'a mechanic and accounting get 403 on %s',
    async (id) => {
      await expect(decide('TECH', id)).resolves.toBe(false);
      await expect(decide('ACCOUNTING', id)).resolves.toBe(false);
    },
  );

  it('lets accounting read the terms and only admins change them', async () => {
    const read = 'WorkshopRepairOrderTermsController.getCurrent';
    const write = 'WorkshopRepairOrderTermsController.approve';
    await expect(decide('ACCOUNTING', read)).resolves.toBe(true);
    await expect(decide('SALES', read)).resolves.toBe(false);
    await expect(decide('ADMIN', write)).resolves.toBe(true);
    await expect(decide('ACCOUNTING', write)).resolves.toBe(false);
    await expect(decide('SALES', write)).resolves.toBe(false);
  });
});
