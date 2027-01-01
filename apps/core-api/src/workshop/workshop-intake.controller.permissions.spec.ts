import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApiRootModule } from '../api-root.module.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../permissions/route-inventory.js';
import { WorkshopController } from './workshop.controller.js';
import { WorkshopOrdersController } from './workshop-orders.controller.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';

type Handler = (...args: never[]) => unknown;
type Controller = typeof WorkshopController | typeof WorkshopOrdersController;

const BACK_OFFICE = ['OWNER', 'ADMIN', 'SALES'];
const WITH_DEMO = [...BACK_OFFICE, 'DEMO'];
const WITH_ACCOUNTING = [...WITH_DEMO, 'ACCOUNTING'];
const ALL_ROLES = [...WITH_ACCOUNTING, 'TECH'];

type Row = {
  controller: Controller;
  handler: string;
  method: string;
  path: string;
  allowed: string[];
};

const ROUTES: Row[] = [
  {
    controller: WorkshopController,
    handler: 'register',
    method: 'POST',
    path: '/api/workshop/register',
    allowed: BACK_OFFICE,
  },
  {
    controller: WorkshopController,
    handler: 'search',
    method: 'GET',
    path: '/api/workshop/search',
    allowed: WITH_ACCOUNTING,
  },
  {
    controller: WorkshopController,
    handler: 'getBoardResources',
    method: 'GET',
    path: '/api/workshop/resources',
    allowed: WITH_DEMO,
  },
  {
    controller: WorkshopController,
    handler: 'getBoardActive',
    method: 'GET',
    path: '/api/workshop/board/active',
    allowed: WITH_DEMO,
  },
  {
    controller: WorkshopController,
    handler: 'assignBoard',
    method: 'PATCH',
    path: '/api/workshop/board/assign',
    allowed: BACK_OFFICE,
  },
  {
    controller: WorkshopController,
    handler: 'getReassignPreview',
    method: 'GET',
    path: '/api/workshop/board/reassign',
    allowed: BACK_OFFICE,
  },
  {
    controller: WorkshopController,
    handler: 'reassignBoard',
    method: 'POST',
    path: '/api/workshop/board/reassign',
    allowed: BACK_OFFICE,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'create',
    method: 'POST',
    path: '/api/workshop/orders',
    allowed: WITH_DEMO,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'payerProposal',
    method: 'GET',
    path: '/api/workshop/payer-proposal',
    allowed: WITH_DEMO,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'cappedCount',
    method: 'GET',
    path: '/api/workshop/orders/capped-count',
    allowed: WITH_ACCOUNTING,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'findAll',
    method: 'GET',
    path: '/api/workshop/orders',
    allowed: WITH_ACCOUNTING,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'pickList',
    method: 'GET',
    path: '/api/workshop/pick-list',
    allowed: WITH_ACCOUNTING,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'lastOdometer',
    method: 'GET',
    path: '/api/workshop/orders/last-odometer',
    allowed: WITH_ACCOUNTING,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'vehicleOpenOrders',
    method: 'GET',
    path: '/api/workshop/orders/vehicle-open',
    allowed: WITH_ACCOUNTING,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'findOne',
    method: 'GET',
    path: '/api/workshop/orders/o1',
    allowed: WITH_ACCOUNTING,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'intakeChanges',
    method: 'GET',
    path: '/api/workshop/orders/o1/intake-changes',
    allowed: WITH_ACCOUNTING,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'history',
    method: 'GET',
    path: '/api/workshop/orders/o1/history',
    allowed: WITH_ACCOUNTING,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'vatRates',
    method: 'GET',
    path: '/api/workshop/orders/o1/vat-rates',
    allowed: WITH_ACCOUNTING,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'updateOrder',
    method: 'PATCH',
    path: '/api/workshop/orders/o1',
    allowed: WITH_DEMO,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'undoOrderNotes',
    method: 'POST',
    path: '/api/workshop/orders/o1/notes/undo',
    allowed: WITH_DEMO,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'billingPreview',
    method: 'GET',
    path: '/api/workshop/orders/o1/billing-preview',
    allowed: WITH_ACCOUNTING,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'partyChangeStatus',
    method: 'GET',
    path: '/api/workshop/orders/o1/party-change',
    allowed: WITH_DEMO,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'intakeUndoStatus',
    method: 'GET',
    path: '/api/workshop/orders/o1/intake-undo',
    allowed: WITH_DEMO,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'undoIntake',
    method: 'POST',
    path: '/api/workshop/orders/o1/intake-undo',
    allowed: WITH_DEMO,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'cancelPreview',
    method: 'GET',
    path: '/api/workshop/orders/o1/cancel-preview',
    allowed: WITH_DEMO,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'reopenCancelledOrder',
    method: 'POST',
    path: '/api/workshop/orders/o1/reopen-cancelled',
    allowed: WITH_DEMO,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'cancelOrder',
    method: 'POST',
    path: '/api/workshop/orders/o1/cancel',
    allowed: BACK_OFFICE,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'abortOrder',
    method: 'POST',
    path: '/api/workshop/orders/o1/abort',
    allowed: BACK_OFFICE,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'createInvoiceFromOrder',
    method: 'POST',
    path: '/api/workshop/orders/o1/create-invoice',
    allowed: BACK_OFFICE,
  },
  {
    controller: WorkshopOrdersController,
    handler: 'startSupplementaryBilling',
    method: 'POST',
    path: '/api/workshop/orders/o1/supplementary-billing',
    allowed: BACK_OFFICE,
  },
];

const CASES = ROUTES.flatMap((route) =>
  ALL_ROLES.map((role) => ({
    name: `${route.controller.name}.${route.handler}`,
    route,
    role,
    allowed: route.allowed.includes(role),
  })),
);

const MEMBER_TENANT = 'tenant-1';

function canActivate(
  role: string,
  route: Row,
  requestTenant = MEMBER_TENANT,
  assignedRole: string | null = role,
): { result: Promise<boolean>; findFirst: jest.Mock } {
  // The member exists in tenant-1 only: any other tenant_id resolves to no membership.
  const findFirst = jest.fn(async (args: { where: { tenant_id: string } }) =>
    args.where.tenant_id === MEMBER_TENANT
      ? memberRow(assignedRole as LegacyRole | null)
      : null,
  );
  const resolver = new PermissionResolver({
    tenantMember: { findFirst },
  } as never);
  const context = {
    getClass: () => route.controller,
    getHandler: () =>
      (route.controller.prototype as unknown as Record<string, Handler>)[
        route.handler
      ],
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'uid-1', tenantId: requestTenant, role },
        method: route.method,
        path: route.path,
      }),
    }),
  } as unknown as ExecutionContext;
  return {
    result: new PermissionGuard(resolver).canActivate(context),
    findFirst: findFirst as unknown as jest.Mock,
  };
}

describe('Workshop intake and order permissions (AUT-1959)', () => {
  it('registers the PermissionGuard on every route of both controllers', () => {
    const routes = listRegisteredRoutes(ApiRootModule).filter(
      (route) =>
        route.id.startsWith('WorkshopController.') ||
        route.id.startsWith('WorkshopOrdersController.'),
    );
    expect(routes).toHaveLength(ROUTES.length);
    for (const route of routes) {
      expect(route.guardTypes).toContain(PermissionGuard);
    }
  });

  it.each(CASES.map((c) => [c.name, c.role, c.allowed, c] as const))(
    '%s as %s: allowed=%s',
    async (_name, _role, allowed, c) => {
      const { result } = canActivate(c.role, c.route);
      if (allowed) {
        await expect(result).resolves.toBe(true);
      } else {
        await expect(result).rejects.toThrow(ForbiddenException);
      }
    },
  );

  it('refuses a member without any assignment on every route (AUT-869)', async () => {
    for (const route of ROUTES) {
      const { result } = canActivate('', route, MEMBER_TENANT, null);
      await expect(result).rejects.toThrow(ForbiddenException);
    }
  });

  it('scopes the membership lookup to the request tenant', async () => {
    const { result, findFirst } = canActivate('SALES', ROUTES[0]);
    await expect(result).resolves.toBe(true);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: MEMBER_TENANT }),
      }),
    );
  });

  it.each(ROUTES.map((r) => [`${r.controller.name}.${r.handler}`, r] as const))(
    'denies a SALES member of another tenant on %s',
    async (_name, route) => {
      const { result } = canActivate('SALES', route, 'tenant-2');
      await expect(result).rejects.toThrow(ForbiddenException);
    },
  );
});
