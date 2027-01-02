import type { ExecutionContext } from '@nestjs/common';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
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
