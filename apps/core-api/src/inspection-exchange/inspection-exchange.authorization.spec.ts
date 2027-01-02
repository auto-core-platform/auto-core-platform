import { ForbiddenException } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PermissionResolver } from '../permissions/permission-resolver.js';
import {
  assertInspectionImportReadAccess,
  assertInspectionImportWriteAccess,
} from './inspection-exchange.authorization.js';

function contextWithRole(role: string | undefined): TenantContextService {
  return {
    getAuthenticatedUser: () => (role ? { role } : undefined),
    getTenantId: () => Promise.resolve('tenant-a'),
  } as unknown as TenantContextService;
}

function contextWithUser(role: string): TenantContextService {
  return {
    getAuthenticatedUser: () => ({ userId: 'u-custom', role }),
    getTenantId: () => Promise.resolve('tenant-a'),
  } as unknown as TenantContextService;
}

function resolverWithPermissions(permissions: string[]): PermissionResolver {
  return {
    resolve: () => Promise.resolve({ permissions: new Set(permissions) }),
  } as unknown as PermissionResolver;
}

describe('inspection-exchange authorization', () => {
  it.each(['OWNER', 'ADMIN', 'SALES', 'DEMO'])(
    'allows %s to read inspection imports',
    async (role) => {
      await expect(
        assertInspectionImportReadAccess(contextWithRole(role)),
      ).resolves.toBeUndefined();
    },
  );

  it.each(['TECH', 'ACCOUNTING', undefined])(
    'forbids %s from reading inspection imports',
    async (role) => {
      await expect(
        assertInspectionImportReadAccess(contextWithRole(role)),
      ).rejects.toThrow(ForbiddenException);
    },
  );

  it('allows a member with only a custom role holding inspection.exchange.read', async () => {
    await expect(
      assertInspectionImportReadAccess(
        contextWithUser(''),
        resolverWithPermissions(['inspection.exchange.read']),
      ),
    ).resolves.toBeUndefined();
  });

  it.each(['TECH', 'ACCOUNTING'])(
    'allows %s with an additional custom role holding inspection.exchange.read',
    async (role) => {
      await expect(
        assertInspectionImportReadAccess(
          contextWithUser(role),
          resolverWithPermissions(['inspection.exchange.read']),
        ),
      ).resolves.toBeUndefined();
    },
  );

  it('forbids a member with only a custom role lacking inspection.exchange.read', async () => {
    await expect(
      assertInspectionImportReadAccess(
        contextWithUser(''),
        resolverWithPermissions([]),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'allows %s to write inspection imports',
    (role) => {
      expect(() =>
        assertInspectionImportWriteAccess(contextWithRole(role)),
      ).not.toThrow();
    },
  );

  it.each(['DEMO', 'TECH', 'ACCOUNTING', undefined])(
    'forbids %s from writing inspection imports',
    (role) => {
      expect(() =>
        assertInspectionImportWriteAccess(contextWithRole(role)),
      ).toThrow(ForbiddenException);
    },
  );
});
