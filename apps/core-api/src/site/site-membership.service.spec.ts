import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { SiteMembershipService } from './site-membership.service.js';

const TENANT_ID = '00000000-0000-0000-0000-000000000001';

const adminUser = {
  userId: 'fb-admin',
  email: 'admin@example.com',
  tenantId: TENANT_ID,
  role: 'ADMIN',
};

const nonAdminUser = {
  userId: 'fb-member',
  email: 'member@example.com',
  tenantId: TENANT_ID,
  role: 'MEMBER',
};

function createPrismaMock() {
  const mock = {
    site: {
      findFirst: vi.fn(),
    },
    siteMembership: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
    },
    tenantMember: {
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
    tenant: {
      updateMany: vi.fn(),
    },
    user: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  mock.$transaction.mockImplementation((callback: (tx: unknown) => unknown) =>
    callback(mock),
  );
  return mock;
}

describe('SiteMembershipService', () => {
  let service: SiteMembershipService;
  let prisma: ReturnType<typeof createPrismaMock>;
  let tenantContext: {
    getTenantId: Mock;
    getAuthenticatedUser: Mock;
  };
  const dashboardRealtime = {
    emitSiteAccessScopeUpdated: vi.fn(),
    emitSiteContextUpdated: vi.fn(),
  };

  beforeEach(async () => {
    prisma = createPrismaMock();
    tenantContext = {
      getTenantId: vi.fn().mockResolvedValue(TENANT_ID),
      getAuthenticatedUser: vi.fn().mockReturnValue(adminUser),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SiteMembershipService,
        { provide: PrismaService, useValue: prisma },
        { provide: TenantContextService, useValue: tenantContext },
        { provide: DashboardRealtimeService, useValue: dashboardRealtime },
      ],
    }).compile();

    service = module.get(SiteMembershipService);
    prisma.user.findFirst.mockResolvedValue({
      firebaseUid: 'member-firebase-id',
      active_site_id: null,
    });
  });

  describe('listSiteMemberships', () => {
    it('requires tenant admin', async () => {
      tenantContext.getAuthenticatedUser.mockReturnValue(nonAdminUser);
      await expect(
        service.listSiteMemberships('site-1'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('requires site to exist in tenant', async () => {
      prisma.site.findFirst.mockResolvedValue(null);
      await expect(
        service.listSiteMemberships('site-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('returns memberships when valid', async () => {
      prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
      });
      prisma.siteMembership.findMany.mockResolvedValue([{ id: 'sm-1' }]);

      const result = await service.listSiteMemberships('site-1');
      expect(result).toEqual([{ id: 'sm-1' }]);
      expect(prisma.siteMembership.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: TENANT_ID, site_id: 'site-1' },
        }),
      );
    });
  });

  describe('addSiteMembership', () => {
    it('rejects a user with no TenantMember in tenant', async () => {
      prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
      });
      prisma.tenantMember.findFirst.mockResolvedValue(null);

      await expect(
        service.addSiteMembership('site-1', { userId: 'user-1' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects an inactive TenantMember', async () => {
      prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
      });
      prisma.tenantMember.findFirst.mockResolvedValue({
        id: 'tm-1',
        is_active: false,
      });

      await expect(
        service.addSiteMembership('site-1', { userId: 'user-1' }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('rejects duplicate site membership', async () => {
      prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
      });
      prisma.tenantMember.findFirst.mockResolvedValue({
        id: 'tm-1',
        is_active: true,
      });
      prisma.siteMembership.findFirst.mockResolvedValue({ id: 'sm-1' });

      await expect(
        service.addSiteMembership('site-1', { userId: 'user-1' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('creates membership when eligible', async () => {
      prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
      });
      prisma.tenantMember.findFirst.mockResolvedValue({
        id: 'tm-1',
        is_active: true,
      });
      prisma.siteMembership.findFirst.mockResolvedValue(null);
      prisma.siteMembership.create.mockResolvedValue({ id: 'sm-new' });
      prisma.$transaction.mockClear();

      const result = await service.addSiteMembership('site-1', {
        userId: 'user-1',
      });
      expect(result).toEqual({ id: 'sm-new' });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.siteMembership.create).toHaveBeenCalledWith({
        data: {
          tenant_id: TENANT_ID,
          user_id: 'user-1',
          site_id: 'site-1',
          is_active: true,
        },
      });
    });
  });

  describe('removeSiteMembership', () => {
    it('refuses to remove the own last site and deletes nothing', async () => {
      prisma.site.findFirst.mockResolvedValue({ id: 'site-1' });
      prisma.siteMembership.findFirst.mockResolvedValue({ id: 'sm-1' });
      prisma.tenantMember.findFirst.mockResolvedValue({
        role: 'ADMIN',
        user: { firebaseUid: adminUser.userId },
      });
      prisma.siteMembership.findMany.mockResolvedValue([{ site_id: 'site-1' }]);

      await expect(
        service.removeSiteMembership('site-1', 'user-1'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.siteMembership.delete).not.toHaveBeenCalled();
    });

    it('throws NotFoundException if membership does not exist', async () => {
      prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
      });
      prisma.siteMembership.findFirst.mockResolvedValue(null);

      await expect(
        service.removeSiteMembership('site-1', 'user-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('deletes membership and clears active_site_id', async () => {
      prisma.site.findFirst.mockResolvedValue({
        id: 'site-1',
        tenant_id: TENANT_ID,
      });
      prisma.siteMembership.findFirst.mockResolvedValue({ id: 'sm-1' });

      const result = await service.removeSiteMembership('site-1', 'user-1');
      expect(result).toEqual({ deleted: true });
      expect(prisma.siteMembership.delete).toHaveBeenCalledWith({
        where: { id: 'sm-1' },
      });
      expect(prisma.user.updateMany).toHaveBeenCalledWith({
        where: { active_site_id: 'site-1', id: 'user-1' },
        data: { active_site_id: null },
      });
    });
  });
});
