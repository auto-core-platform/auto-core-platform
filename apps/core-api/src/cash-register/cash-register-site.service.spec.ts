import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CashRegisterSiteService } from './cash-register-site.service.js';

describe('CashRegisterSiteService (S23)', () => {
  it.each(['OWNER', 'ADMIN'] as const)(
    'rejects %s without an active site membership on loadSite',
    async (role) => {
      const siteMembershipFindFirst = vi.fn().mockResolvedValue(null);
      const prisma = {
        site: {
          findFirst: vi.fn().mockResolvedValue({
            id: 'site-b',
            is_active: true,
            legal_entity_id: 'le-1',
            legal_entity: {
              country_iso: 'DE',
              rksv_mode: null,
              private_owner: null,
            },
          }),
        },
        user: {
          findUnique: vi.fn().mockResolvedValue({ id: 'user-1' }),
        },
        tenantMember: {
          findFirst: vi.fn().mockResolvedValue({ id: 'member-1' }),
        },
        siteMembership: {
          findFirst: siteMembershipFindFirst,
        },
      } as unknown as PrismaService;
      const tenantContext = {
        getTenantId: vi.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: vi.fn().mockReturnValue({
          userId: 'fb-1',
          tenantId: 'tenant-1',
          role,
        }),
      } as unknown as TenantContextService;
      const service = new CashRegisterSiteService(prisma, tenantContext);

      await expect(service.loadSite('site-b')).rejects.toThrow(
        NotFoundException,
      );
      expect(siteMembershipFindFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            user_id: 'user-1',
            site_id: 'site-b',
            is_active: true,
          }),
        }),
      );
    },
  );
});
