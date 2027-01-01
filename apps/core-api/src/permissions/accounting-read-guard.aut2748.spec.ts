import { describe, expect, it, jest } from '@jest/globals';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { ApiRootModule } from '../api-root.module.js';
import { OPERATION_TABLE } from './operation-table.js';
import { PermissionGuard } from './permission.guard.js';
import { PermissionResolver } from './permission-resolver.js';
import { listRegisteredRoutes } from './route-inventory.js';
import { memberRow } from './member-row.spec.support.js';
import type { LegacyRole } from './operation-types.js';

/** AUT-2748: controllers whose GET routes were readable by ACCOUNTING because no PermissionGuard was set. */
const GUARDED_CONTROLLERS = [
  'HrController',
  'InventoryController',
  'WorkshopCheckInController',
  'WorkshopEstimateController',
  'StockTransferController',
  'VehicleListingExportController',
  'WorkshopOrderTasksController',
  'WorkshopSettingsController',
  'WorkshopHolidayController',
  'VehicleEquipmentController',
  'VehiclePartyController',
  'CustomFieldsController',
  'CatalogController',
];

const routes = listRegisteredRoutes(ApiRootModule).filter((route) =>
  GUARDED_CONTROLLERS.includes(route.id.split('.')[0]),
);

async function decide(role: string, route: (typeof routes)[number]) {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const context = {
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
  return new PermissionGuard(resolver).canActivate(context);
}

describe('AUT-2748 read routes carry the PermissionGuard', () => {
  it('finds routes of every controller in scope', () => {
    const found = new Set(routes.map((route) => route.id.split('.')[0]));
    expect([...found].sort()).toEqual([...GUARDED_CONTROLLERS].sort());
  });

  it.each(routes.map((route) => [route.id, route] as const))(
    '%s runs the PermissionGuard',
    (_id, route) => {
      expect(route.guardTypes).toContain(PermissionGuard);
    },
  );

  const accountingExcluded = routes.filter((route) => {
    const entry = OPERATION_TABLE[route.id];
    return (
      route.method === 'GET' &&
      entry?.kind === 'protected' &&
      !entry.legacy.includes('ACCOUNTING')
    );
  });

  it('has GET routes that exclude ACCOUNTING for every controller', () => {
    const covered = new Set(
      accountingExcluded.map((route) => route.id.split('.')[0]),
    );
    expect(GUARDED_CONTROLLERS.filter((c) => !covered.has(c))).toEqual([]);
  });

  it.each(accountingExcluded.map((route) => [route.id, route] as const))(
    '%s answers 403 for ACCOUNTING',
    async (_id, route) => {
      await expect(decide('ACCOUNTING', route)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it.each([
    'HrController.listTeamLeave',
    'InventoryController.findAll',
    'StockTransferController.list',
  ])('keeps %s open for the roles the table lists', async (id) => {
    const route = routes.find((candidate) => candidate.id === id);
    const entry = OPERATION_TABLE[id];
    expect(route).toBeDefined();
    expect(entry?.kind).toBe('protected');
    if (!route || entry?.kind !== 'protected') return;
    for (const role of entry.legacy.filter((r) => r !== 'DEMO')) {
      await expect(decide(role, route)).resolves.toBe(true);
    }
    await expect(decide('ACCOUNTING', route)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
