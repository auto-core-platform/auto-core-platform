import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { MePermissionsController } from './me-permissions.controller.js';
import { PermissionGuard } from './permission.guard.js';
import { PermissionResolver } from './permission-resolver.js';
import { memberRow } from './member-row.spec.support.js';
import type { LegacyRole } from './operation-types.js';

const ROLES: LegacyRole[] = [
  'OWNER',
  'ADMIN',
  'TECH',
  'SALES',
  'DEMO',
  'ACCOUNTING',
];

function resolverFor(membership: object | null) {
  return new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(membership),
    },
  } as never);
}

const user = { userId: 'firebase-uid-1', tenantId: 'tenant-1', role: 'SALES' };

describe('GET /api/me/permissions', () => {
  // Role matrix: every tenant role may read its own set; nobody reads another member's.
  it.each(ROLES)(
    'admits a %s member and answers with their own set',
    async (role) => {
      const resolver = resolverFor(memberRow(role));
      const context = {
        getClass: () => MePermissionsController,
        getHandler: () => MePermissionsController.prototype.getPermissions,
        switchToHttp: () => ({
          getRequest: () => ({
            user,
            method: 'GET',
            path: '/api/me/permissions',
          }),
        }),
      } as unknown as ExecutionContext;

      await expect(
        new PermissionGuard(resolver).canActivate(context),
      ).resolves.toBe(true);
      const body = await new MePermissionsController(resolver).getPermissions({
        user,
      } as never);
      expect(body.memberId).toBe('firebase-uid-1');
      expect(body.uiProfile).toBe(role === 'TECH' ? 'MECHANIC' : 'STANDARD');
      expect(body.permissions.length).toBeGreaterThan(0);
    },
  );

  it('answers 403 for a caller without an active membership', async () => {
    const context = {
      getClass: () => MePermissionsController,
      getHandler: () => MePermissionsController.prototype.getPermissions,
      switchToHttp: () => ({
        getRequest: () => ({
          user,
          method: 'GET',
          path: '/api/me/permissions',
        }),
      }),
    } as unknown as ExecutionContext;

    await expect(
      new PermissionGuard(resolverFor(null)).canActivate(context),
    ).rejects.toThrow(ForbiddenException);
  });

  it('gives a member with an unknown role an empty set and no profile', async () => {
    const body = await new MePermissionsController(
      resolverFor(
        memberRow(null, {
          roleAssignments: [
            {
              role: {
                id: 'role-SOMETHING_ELSE',
                system_key: 'SOMETHING_ELSE',
                is_active: true,
                version: 1,
                permission_ids: [],
              },
            },
          ],
        }),
      ),
    ).getPermissions({ user } as never);
    expect(body).toMatchObject({ permissions: [], uiProfile: 'NONE' });
  });
});
