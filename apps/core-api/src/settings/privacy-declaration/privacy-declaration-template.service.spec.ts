import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { AuditService } from '../../audit/audit.service.js';
import type { TenantContextService } from '../../common/services/tenant-context.service.js';
import type { PermissionResolver } from '../../permissions/permission-resolver.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { PrivacyDeclarationTemplateService } from './privacy-declaration-template.service.js';

/** The API route needs settings.integrations.autosign.manage; the service adds customer.consent.record (AUT-2732). */
describe('PrivacyDeclarationTemplateService consent permission', () => {
  const findMany = vi.fn().mockResolvedValue([]);
  const prisma = {
    privacyDeclarationTemplate: { findMany },
  } as unknown as PrismaService;
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: vi
      .fn()
      .mockReturnValue({ userId: 'user-1', role: 'ADMIN' }),
  } as unknown as TenantContextService;

  const serviceWith = (permissions: string[]) =>
    new PrivacyDeclarationTemplateService(
      prisma,
      tenantContext,
      {} as AuditService,
      {
        resolve: vi.fn().mockResolvedValue({
          permissions: new Set(permissions),
        }),
      } as unknown as PermissionResolver,
    );

  beforeEach(() => {
    findMany.mockClear();
  });

  it('refuses a member with autosign management but without customer.consent.record', async () => {
    const service = serviceWith(['settings.integrations.autosign.manage']);
    await expect(service.list()).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.publish('x')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.retire('x')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.validate('x')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(findMany).not.toHaveBeenCalled();
  });

  it('lists for a member who also records consent', async () => {
    const service = serviceWith([
      'settings.integrations.autosign.manage',
      'customer.consent.record',
    ]);
    await expect(service.list()).resolves.toEqual({ data: [] });
  });
});
