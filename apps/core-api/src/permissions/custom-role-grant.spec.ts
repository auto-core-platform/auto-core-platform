import { describe, expect, it } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';
import { pickClientSafeHttpErrorStructuredDetails } from '../common/errors/client-safe-http-error-codes.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { assertCanLiftLegacyRestriction } from '../customer/customer-legacy-restriction.js';
import { HrIdentityService } from '../hr/hr-identity.service.js';
import { assertCanBookOpeningStock } from '../inventory/inventory-access.guards.js';
import { assertTyreStorageEvent } from '../tyre-storage/tyre-storage-access.js';
import { assertCustomRoleMayHandleOrderDocuments } from '../workshop/workshop-estimate-scope.js';
import { assertWorkshopTaskWriteRole } from '../workshop/workshop-task-scope.js';
import { PermissionGuard } from './permission.guard.js';
import {
  accessOfMember,
  type MemberAccessRow,
  type PermissionResolver,
} from './permission-resolver.js';

/** AUT-4919: a custom role has no role name, so a name check accepts the operation its rights open. */
describe('custom role grant', () => {
  const role = (system_key: string | null, permission_ids: string[] = []) => ({
    role: { system_key, permission_ids, is_active: true },
  });
  const member = (
    roleAssignments: MemberAccessRow['roleAssignments'],
    flags: Partial<MemberAccessRow> = {},
  ): MemberAccessRow => ({
    is_owner: false,
    is_demo: false,
    can_collect_payment: false,
    can_approve_dunning: false,
    roleAssignments,
    ...flags,
  });

  const taskWrite = () =>
    assertWorkshopTaskWriteRole(
      {
        getAuthenticatedUser: () => ({ role: '' }),
      } as unknown as Parameters<typeof assertWorkshopTaskWriteRole>[0],
      'Creating workshop tasks',
    );

  async function call(
    row: MemberAccessRow,
    handler = 'createTask',
    method = 'POST',
  ) {
    const guard = new PermissionGuard({
      resolveUser: () => Promise.resolve(accessOfMember(row)),
    } as unknown as PermissionResolver);
    const context = {
      getClass: () => ({ name: 'WorkshopOrderTasksController' }),
      getHandler: () => ({ name: handler }),
      switchToHttp: () => ({
        getRequest: () => ({
          method,
          path: '/api/workshop/orders/1/tasks',
          user: { tenantId: 't', userId: 'u', role: '' },
        }),
      }),
    } as unknown as ExecutionContext;
    await guard.canActivate(context);
    return {
      granted: TenantContextStorage.isGrantedByCustomRole(),
      permissions: [...TenantContextStorage.getCustomRolePermissions()],
    };
  }
  const inRequest = <T>(run: () => Promise<T>) => TenantContextStorage.run(run);

  it('opens a role-name check for a member who holds the right through a custom role', () =>
    inRequest(async () => {
      const result = await call(member([role(null, ['workshop.task.create'])]));

      expect(result).toEqual({
        granted: true,
        permissions: ['workshop.task.create'],
      });
      expect(taskWrite).not.toThrow();
    }));

  it('stays closed when only a system role holds the right', () =>
    inRequest(async () => {
      const result = await call(
        member([role('SALES'), role(null, ['customer.read'])]),
      );

      expect(result.granted).toBe(false);
      expect(taskWrite).toThrow('requires the owner, admin or sales role');
    }));

  it('stays closed for a demo member', () =>
    inRequest(async () => {
      await expect(
        call(member([role(null, ['workshop.task.create'])], { is_demo: true })),
      ).resolves.toMatchObject({ granted: false, permissions: [] });
    }));

  it('is not set outside a guarded request', () => {
    TenantContextStorage.run(() => {
      expect(TenantContextStorage.isGrantedByCustomRole()).toBe(false);
      expect(taskWrite).toThrow();
    });
  });
});

/** AUT-4919: the right that opens a route does not widen what the route protects on top of it. */
describe('custom role grant, stronger checks inside a route', () => {
  const identity = (role: string) =>
    new HrIdentityService(
      {} as never,
      { getAuthenticatedUser: () => ({ role }) } as never,
    );
  const noRole = {
    getAuthenticatedUser: () => ({ role: '', userId: 'u' }),
  } as never;
  const withRights = <T>(rights: string[], run: () => T) =>
    TenantContextStorage.run(() => {
      TenantContextStorage.setCustomRoleGrant({
        permissions: new Set(rights),
        operation: true,
      });
      return run();
    });

  it('shows no colleague leave on the own-leave right alone', () => {
    withRights(['hr.self.leave.create'], () => {
      expect(() => identity('').assertOtherEmployeeLeave()).toThrow();
    });
    withRights(['hr.leave.read'], () => {
      expect(() => identity('').assertOtherEmployeeLeave()).not.toThrow();
    });
    withRights([], () => {
      expect(() => identity('ADMIN').assertOtherEmployeeLeave()).not.toThrow();
    });
  });

  it('shows no attendance details on the payroll report right alone', () => {
    withRights(['hr.attendance.report.read'], () => {
      expect(identity('').seesAttendanceDetails()).toBe(false);
    });
    withRights(['hr.attendance.read'], () => {
      expect(identity('').seesAttendanceDetails()).toBe(true);
    });
  });

  it('books opening stock only with a right that books stock', () => {
    withRights(['stock.item.create'], () => {
      expect(() => assertCanBookOpeningStock('')).toThrow();
    });
    withRights(['stock.item.create', 'stock.receive'], () => {
      expect(() => assertCanBookOpeningStock('')).not.toThrow();
    });
  });

  it('lifts an imported customer restriction on the right that edits the customer', () => {
    withRights(['customer.update'], () => {
      expect(assertCanLiftLegacyRestriction(noRole)).toBe('u');
    });
    TenantContextStorage.run(() => {
      expect(() => assertCanLiftLegacyRestriction(noRole)).toThrow();
    });
  });

  it('books the tyre storage fee only for those who edit tyre sets', () => {
    withRights(['tyre.set.check_in'], () => {
      expect(() => assertTyreStorageEvent(noRole, 'CHECK_IN', true)).toThrow();
    });
    withRights(['tyre.set.check_in', 'tyre.set.update'], () => {
      expect(() =>
        assertTyreStorageEvent(noRole, 'CHECK_IN', true),
      ).not.toThrow();
    });
  });

  it('keeps the approval document from a role that only reads orders', () => {
    withRights(['workshop.order.read'], () => {
      expect(() => assertCustomRoleMayHandleOrderDocuments(noRole)).toThrow();
    });
    withRights(['workshop.estimate.read'], () => {
      expect(() =>
        assertCustomRoleMayHandleOrderDocuments(noRole),
      ).not.toThrow();
    });
  });

  it('tells the client which rights are missing', () => {
    expect(
      pickClientSafeHttpErrorStructuredDetails({
        code: 'TENANT_ROLE_PERMISSION_NOT_HELD',
        missingPermissionIds: ['stock.adjust', '<script>'],
      }),
    ).toEqual({ missingPermissionIds: ['stock.adjust'] });
  });
});
