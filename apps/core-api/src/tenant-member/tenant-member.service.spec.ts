import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import {
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { TenantMemberRole } from '@prisma/client';
import type { Auth } from 'firebase-admin/auth';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { TenantMemberService } from './tenant-member.service.js';
import type { TenantInvitationService } from './tenant-member.invitation.js';
import type { PermissionResolver } from '../permissions/permission-resolver.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import { roleHistoryRead } from './member-roles-read.spec.support.js';

const mockSystemPrisma = {
  tenantMember: {
    findMany: jest.fn(),
    count: jest.fn(),
    upsert: jest.fn(),
    findFirst: jest.fn(),
    findFirstOrThrow: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  tenantRole: { findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
  tenantMemberRoleAssignment: {
    createMany: jest.fn(),
    deleteMany: jest.fn(),
  },
  $executeRaw: jest.fn(),
  tenant: {
    updateMany: jest.fn(),
    findFirst: jest.fn(),
  },
  user: {
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  auditLog: {
    create: jest.fn(),
  },
  site: { count: jest.fn() },
  siteMembership: {
    findMany: jest.fn(),
    createMany: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
  },
  $transaction: jest.fn(),
};

const mockPrisma = {
  tenantMember: {
    delete: jest.fn(),
    updateMany: jest.fn(),
    // remove() re-reads the member under the tenant lock: same row as the system client returns.
    findFirst: jest.fn((args: unknown) =>
      mockSystemPrisma.tenantMember.findFirst(args),
    ),
    count: jest.fn((args: unknown) =>
      mockSystemPrisma.tenantMember.count(args),
    ),
  },
  savedView: {
    deleteMany: jest.fn(),
    updateMany: jest.fn(),
  },
  tenant: {
    updateMany: jest.fn(),
  },
  $executeRaw: jest.fn(),
  $transaction: jest.fn(),
};

const mockTenantContext = {
  getRequiredTenantId: jest.fn().mockReturnValue('tenant-a'),
  getTenantId: jest.fn().mockResolvedValue('tenant-a'),
  getAuthenticatedUser: jest.fn().mockReturnValue({
    userId: 'admin-user',
    email: 'admin@autocore.com',
    tenantId: 'tenant-a',
    role: 'ADMIN',
  }),
};

const mockInvitations = {
  deliver: jest.fn(),
  notifyExistingAccount: jest.fn(),
};

class TestableTenantMemberService extends TenantMemberService {
  public override getFirebaseAuth() {
    return super.getFirebaseAuth();
  }
}

describe('TenantMemberService', () => {
  let service: TestableTenantMemberService;
  let mockDashboardRealtime: {
    emitClaimsUpdated: jest.Mock;
    emitSiteContextUpdated: jest.Mock;
    emitSiteAccessScopeUpdated: jest.Mock;
  };
  let mockFirebaseAuth: {
    getUsers: jest.Mock;
    getUserByEmail: jest.Mock;
    createUser: jest.Mock;
    getUser: jest.Mock;
    setCustomUserClaims: jest.Mock;
    revokeRefreshTokens: jest.Mock;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockSystemPrisma.tenant.findFirst.mockReset();
    mockSystemPrisma.tenant.findFirst.mockResolvedValue({
      name: 'Autohaus Muster',
      default_locale: 'de',
    });
    mockInvitations.notifyExistingAccount.mockReset();
    mockInvitations.deliver.mockReset();
    mockInvitations.deliver.mockResolvedValue({
      inviteLink: 'https://auth.example/reset?oobCode=abc',
      emailSent: true,
    });
    mockTenantContext.getRequiredTenantId.mockReturnValue('tenant-a');
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'admin-user',
      email: 'admin@autocore.com',
      tenantId: 'tenant-a',
      role: 'ADMIN',
    });
    mockSystemPrisma.tenantMember.findMany.mockReset();
    mockSystemPrisma.tenantMember.count.mockReset();
    mockSystemPrisma.tenantMember.upsert.mockReset();
    mockSystemPrisma.tenantMember.findFirst.mockReset();
    mockSystemPrisma.tenantMember.findFirstOrThrow.mockReset();
    mockSystemPrisma.tenantMember.findFirstOrThrow.mockImplementation(
      async () => {
        const writes = [
          ...mockSystemPrisma.tenantMember.update.mock.results,
          ...mockSystemPrisma.tenantMember.upsert.mock.results,
        ];
        const last = writes.at(-1);
        if (last?.type === 'return') {
          return last.value;
        }
        throw new Error('membership row missing after write');
      },
    );
    mockSystemPrisma.tenantMember.update.mockReset();
    mockSystemPrisma.tenantMember.findUnique.mockReset();
    mockSystemPrisma.tenantMember.findUnique.mockResolvedValue(null);
    mockSystemPrisma.$executeRaw.mockReset();
    mockSystemPrisma.$executeRaw.mockResolvedValue(1);
    mockSystemPrisma.tenantRole.findMany.mockReset();
    mockSystemPrisma.tenantRole.findMany.mockResolvedValue([]);
    mockSystemPrisma.tenantRole.create.mockReset();
    mockSystemPrisma.tenantMemberRoleAssignment.createMany.mockReset();
    mockSystemPrisma.tenantMemberRoleAssignment.deleteMany.mockReset();
    mockSystemPrisma.auditLog.create.mockReset();
    mockSystemPrisma.auditLog.create.mockResolvedValue({ id: 'audit-1' });
    mockSystemPrisma.user.findFirst.mockReset();
    mockSystemPrisma.user.create.mockReset();
    mockSystemPrisma.user.update.mockReset();
    mockSystemPrisma.$transaction.mockReset();
    mockSystemPrisma.$transaction.mockImplementation(
      async (fn: (tx: typeof mockSystemPrisma) => Promise<unknown>) =>
        fn(mockSystemPrisma),
    );
    mockPrisma.tenantMember.delete.mockReset();
    mockPrisma.tenantMember.updateMany.mockReset();
    mockPrisma.savedView.deleteMany.mockReset();
    mockPrisma.savedView.updateMany.mockReset();
    mockPrisma.$transaction.mockReset();
    mockPrisma.$transaction.mockImplementation(
      async (fn: (tx: typeof mockPrisma) => Promise<unknown>) => fn(mockPrisma),
    );

    mockDashboardRealtime = {
      emitClaimsUpdated: jest.fn(),
      emitSiteContextUpdated: jest.fn(),
      emitSiteAccessScopeUpdated: jest.fn(),
    };

    service = new TestableTenantMemberService(
      mockSystemPrisma as unknown as SystemPrismaService,
      mockTenantContext as unknown as TenantContextService,
      mockDashboardRealtime as unknown as DashboardRealtimeService,
      mockPrisma as unknown as PrismaService,
      mockInvitations as unknown as TenantInvitationService,
    );

    mockFirebaseAuth = {
      getUsers: jest.fn().mockResolvedValue({ users: [], notFound: [] }),
      getUserByEmail: jest.fn(),
      createUser: jest.fn(),
      getUser: jest.fn(),
      setCustomUserClaims: jest.fn(),
      revokeRefreshTokens: jest.fn(),
    };

    jest
      .spyOn(service, 'getFirebaseAuth')
      .mockImplementation(jest.fn().mockReturnValue(mockFirebaseAuth));
  });

  it.each(['TECH', 'ACCOUNTING', 'DEMO', 'SALES'])(
    'answers 403 for the member list with role %s',
    async (role) => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'u',
        tenantId: 'tenant-a',
        role,
      });

      await expect(
        service.findAll({ page: 1, limit: 25 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(mockSystemPrisma.tenantMember.findMany).not.toHaveBeenCalled();
    },
  );

  it('allows SALES with an additional role holding employee.update to read the member list', async () => {
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'u-sales-hr',
      tenantId: 'tenant-a',
      role: 'SALES',
    });
    mockSystemPrisma.tenantMember.findMany.mockResolvedValue([]);
    mockSystemPrisma.tenantMember.count.mockResolvedValue(0);
    mockFirebaseAuth.getUsers.mockResolvedValue({ users: [], notFound: [] });

    const resolver = {
      resolve: () =>
        Promise.resolve({ permissions: new Set(['employee.update']) }),
    } as unknown as PermissionResolver;
    const serviceWithResolver = new TestableTenantMemberService(
      mockSystemPrisma as unknown as SystemPrismaService,
      mockTenantContext as unknown as TenantContextService,
      mockDashboardRealtime as unknown as DashboardRealtimeService,
      mockPrisma as unknown as PrismaService,
      mockInvitations as unknown as TenantInvitationService,
      resolver,
    );
    jest
      .spyOn(serviceWithResolver, 'getFirebaseAuth')
      .mockImplementation(jest.fn().mockReturnValue(mockFirebaseAuth));

    const result = await serviceWithResolver.findAll({ page: 1, limit: 25 });

    expect(result.data).toEqual([]);
  });

  it('answers 403 for SALES when resolved permissions do not include employee.update', async () => {
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'u-sales',
      tenantId: 'tenant-a',
      role: 'SALES',
    });

    const resolver = {
      resolve: () => Promise.resolve({ permissions: new Set<string>() }),
    } as unknown as PermissionResolver;
    const serviceWithResolver = new TestableTenantMemberService(
      mockSystemPrisma as unknown as SystemPrismaService,
      mockTenantContext as unknown as TenantContextService,
      mockDashboardRealtime as unknown as DashboardRealtimeService,
      mockPrisma as unknown as PrismaService,
      mockInvitations as unknown as TenantInvitationService,
      resolver,
    );

    await expect(
      serviceWithResolver.findAll({ page: 1, limit: 25 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mockSystemPrisma.tenantMember.findMany).not.toHaveBeenCalled();
  });

  it('lists tenant members with related user data in a paginated response', async () => {
    mockSystemPrisma.tenantMember.findMany.mockResolvedValue([
      memberRow('ADMIN', {
        id: 'membership-1',
        tenant_id: 'tenant-a',
        user_id: 'user-1',
        is_active: true,
        createdAt: new Date('2026-04-23T10:00:00.000Z'),
        updatedAt: new Date('2026-04-23T11:00:00.000Z'),
        user: {
          id: 'user-1',
          email: 'admin@autocore.com',
          firstName: 'Auto',
          lastName: 'Admin',
          firebaseUid: 'fb-admin',
        },
      }),
    ]);
    mockSystemPrisma.tenantMember.count.mockResolvedValue(1);
    mockFirebaseAuth.getUsers.mockResolvedValue({
      users: [{ uid: 'fb-admin', metadata: { lastSignInTime: null } }],
      notFound: [],
    });

    const result = await service.findAll({ page: 1, limit: 25 });

    expect(mockSystemPrisma.tenantMember.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-a', is_active: true },
      }),
    );
    expect(mockSystemPrisma.tenantMember.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          user: true,
          roleAssignments: expect.objectContaining({
            where: { tenant_id: 'tenant-a' },
          }),
        }),
      }),
    );
    expect(result).toEqual({
      data: [
        {
          id: 'membership-1',
          tenantId: 'tenant-a',
          userId: 'user-1',
          email: 'admin@autocore.com',
          firstName: 'Auto',
          lastName: 'Admin',
          role: TenantMemberRole.ADMIN,
          isActive: true,
          canCollectPayment: false,
          canApproveDunning: false,
          invitationStatus: 'INVITED',
          createdAt: new Date('2026-04-23T10:00:00.000Z'),
          updatedAt: new Date('2026-04-23T11:00:00.000Z'),
          assignedRoles: expect.any(Array),
        },
      ],
      meta: {
        total: 1,
        page: 1,
        limit: 25,
        totalPages: 1,
      },
    });
  });

  it('invites a tenant member, provisioning the Firebase user when it does not yet exist', async () => {
    mockSystemPrisma.tenantMember.count.mockResolvedValue(0);
    mockFirebaseAuth.getUserByEmail.mockRejectedValue({
      code: 'auth/user-not-found',
    });
    mockFirebaseAuth.createUser.mockResolvedValue({
      uid: 'firebase-uid-1',
      email: 'tech@autocore.com',
    });
    mockSystemPrisma.user.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'user-1',
        firebaseUid: 'firebase-uid-1',
        email: 'tech@autocore.com',
        active_tenant_id: 'tenant-a',
        platformAdmin: null,
        memberships: [
          memberRow('TECH', {
            tenant_id: 'tenant-a',
            is_active: true,
          }),
        ],
      });
    mockSystemPrisma.user.create.mockResolvedValue({
      id: 'user-1',
      active_tenant_id: null,
    });
    mockSystemPrisma.user.update.mockResolvedValue({
      id: 'user-1',
      active_tenant_id: 'tenant-a',
    });
    mockSystemPrisma.tenantMember.upsert.mockResolvedValue(
      memberRow('TECH', {
        id: 'membership-1',
        tenant_id: 'tenant-a',
        user_id: 'user-1',
        is_active: true,
        createdAt: new Date('2026-04-23T10:00:00.000Z'),
        updatedAt: new Date('2026-04-23T10:00:00.000Z'),
        user: {
          id: 'user-1',
          email: 'tech@autocore.com',
          firstName: null,
          lastName: null,
        },
      }),
    );
    mockFirebaseAuth.getUser.mockResolvedValue({
      uid: 'firebase-uid-1',
      customClaims: { existing: 'claim' },
    });
    mockFirebaseAuth.setCustomUserClaims.mockResolvedValue(undefined);

    const result = await service.invite({
      email: 'tech@autocore.com',
      role: TenantMemberRole.TECH,
    });

    expect(mockFirebaseAuth.createUser).toHaveBeenCalledWith({
      email: 'tech@autocore.com',
    });
    expect(mockSystemPrisma.tenantMember.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id_user_id: {
            tenant_id: 'tenant-a',
            user_id: 'user-1',
          },
        },
      }),
    );
    expect(mockFirebaseAuth.setCustomUserClaims).toHaveBeenCalledWith(
      'firebase-uid-1',
      {
        existing: 'claim',
        tenantId: 'tenant-a',
        role: TenantMemberRole.TECH,
      },
    );
    expect(mockDashboardRealtime.emitClaimsUpdated).toHaveBeenCalledWith(
      'firebase-uid-1',
    );
    expect(mockInvitations.deliver).toHaveBeenCalledTimes(1);
    expect(mockInvitations.deliver).toHaveBeenCalledWith(
      mockFirebaseAuth,
      expect.objectContaining({
        email: 'tech@autocore.com',
        tenantName: 'Autohaus Muster',
        inviterLabel: 'admin@autocore.com',
        roleLabel: 'Mechaniker',
        language: 'de',
      }),
    );
    expect(result).toMatchObject({
      id: 'membership-1',
      tenantId: 'tenant-a',
      userId: 'user-1',
      email: 'tech@autocore.com',
      role: TenantMemberRole.TECH,
      isActive: true,
      invitationStatus: 'INVITED',
      inviteLink: 'https://auth.example/reset?oobCode=abc',
      emailSent: true,
    });
  });

  it('invites a tenant member with two sites: both memberships in one transaction, first site becomes active', async () => {
    mockSystemPrisma.tenantMember.count.mockResolvedValue(0);
    mockFirebaseAuth.getUserByEmail.mockRejectedValue({
      code: 'auth/user-not-found',
    });
    mockFirebaseAuth.createUser.mockResolvedValue({
      uid: 'firebase-uid-1',
      email: 'tech@autocore.com',
    });
    mockSystemPrisma.user.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'user-1',
        firebaseUid: 'firebase-uid-1',
        email: 'tech@autocore.com',
        active_tenant_id: 'tenant-a',
        platformAdmin: null,
        memberships: [
          memberRow('TECH', {
            tenant_id: 'tenant-a',
            is_active: true,
          }),
        ],
      });
    mockSystemPrisma.user.create.mockResolvedValue({
      id: 'user-1',
      active_tenant_id: null,
    });
    mockSystemPrisma.user.update.mockResolvedValue({
      id: 'user-1',
      active_tenant_id: 'tenant-a',
    });
    mockSystemPrisma.tenantMember.upsert.mockResolvedValue(
      memberRow('TECH', {
        id: 'membership-1',
        tenant_id: 'tenant-a',
        user_id: 'user-1',
        is_active: true,
        createdAt: new Date('2026-04-23T10:00:00.000Z'),
        updatedAt: new Date('2026-04-23T10:00:00.000Z'),
        user: {
          id: 'user-1',
          email: 'tech@autocore.com',
          firstName: null,
          lastName: null,
        },
      }),
    );
    mockFirebaseAuth.getUser.mockResolvedValue({
      uid: 'firebase-uid-1',
      customClaims: { existing: 'claim' },
    });
    mockFirebaseAuth.setCustomUserClaims.mockResolvedValue(undefined);

    mockSystemPrisma.site.count.mockResolvedValue(2);
    mockSystemPrisma.siteMembership.findMany.mockResolvedValue([]);
    mockSystemPrisma.siteMembership.createMany.mockResolvedValue({ count: 2 });
    mockSystemPrisma.user.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.invite({
      email: 'tech@autocore.com',
      role: TenantMemberRole.TECH,
      siteIds: ['site-wien', 'site-graz'],
    });

    expect(mockSystemPrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mockSystemPrisma.site.count).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-a',
        id: { in: ['site-wien', 'site-graz'] },
        is_active: true,
      },
    });
    expect(mockSystemPrisma.siteMembership.createMany).toHaveBeenCalledWith({
      data: [
        {
          tenant_id: 'tenant-a',
          user_id: 'user-1',
          site_id: 'site-wien',
          is_active: true,
        },
        {
          tenant_id: 'tenant-a',
          user_id: 'user-1',
          site_id: 'site-graz',
          is_active: true,
        },
      ],
    });
    expect(mockSystemPrisma.user.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'user-1',
        active_tenant_id: 'tenant-a',
        active_site_id: null,
      },
      data: { active_site_id: 'site-wien' },
    });
  });

  describe('member sites', () => {
    const membership = {
      id: 'membership-1',
      tenant_id: 'tenant-a',
      user_id: 'user-1',
      is_active: true,
      user: { id: 'user-1', firebaseUid: 'fb-1' },
    };

    it('lists and replaces the sites of a member (add and remove from the member side)', async () => {
      mockSystemPrisma.tenantMember.findFirst.mockResolvedValue(membership);
      mockSystemPrisma.siteMembership.findMany
        .mockResolvedValueOnce([{ site_id: 'site-wien' }])
        .mockResolvedValue([
          { id: 'm1', site_id: 'site-wien', is_active: true },
        ]);
      mockSystemPrisma.tenantMember.updateMany.mockClear();
      mockSystemPrisma.site.count.mockResolvedValue(1);
      mockSystemPrisma.siteMembership.createMany.mockResolvedValue({
        count: 1,
      });
      mockSystemPrisma.siteMembership.deleteMany.mockResolvedValue({
        count: 1,
      });
      mockSystemPrisma.user.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.getSites('membership-1')).resolves.toEqual({
        siteIds: ['site-wien'],
      });
      await expect(
        service.setSites('membership-1', { siteIds: ['site-graz'] }),
      ).resolves.toEqual({ siteIds: ['site-graz'] });

      expect(mockSystemPrisma.$transaction).toHaveBeenCalledTimes(1);
      expect(mockSystemPrisma.tenantMember.updateMany).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-a', user_id: 'user-1' },
        data: { scope_epoch: { increment: 1 } },
      });
      expect(mockSystemPrisma.siteMembership.createMany).toHaveBeenCalledWith({
        data: [
          {
            tenant_id: 'tenant-a',
            user_id: 'user-1',
            site_id: 'site-graz',
            is_active: true,
          },
        ],
      });
      expect(mockSystemPrisma.siteMembership.deleteMany).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant-a',
          user_id: 'user-1',
          site_id: { in: ['site-wien'] },
        },
      });
      expect(
        mockDashboardRealtime.emitSiteAccessScopeUpdated,
      ).toHaveBeenCalledWith('fb-1');
    });

    it('rejects site assignment for an inactive member', async () => {
      mockSystemPrisma.tenantMember.findFirst.mockResolvedValue({
        ...membership,
        is_active: false,
      });

      await expect(
        service.setSites('membership-1', { siteIds: ['site-wien'] }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it.each(['TECH', 'SERVICE_ADVISOR'])(
      'answers 403 for role %s',
      async (role) => {
        mockTenantContext.getAuthenticatedUser.mockReturnValue({
          userId: 'u',
          tenantId: 'tenant-a',
          role,
        });

        await expect(service.getSites('membership-1')).rejects.toBeInstanceOf(
          ForbiddenException,
        );
        await expect(
          service.setSites('membership-1', { siteIds: [] }),
        ).rejects.toBeInstanceOf(ForbiddenException);
      },
    );
  });

  it('throws UnprocessableEntityException when inviting an email with an unverified existing Firebase account', async () => {
    mockFirebaseAuth.getUserByEmail.mockResolvedValue({
      uid: 'attacker-uid',
      email: 'unverified@autocore.com',
      emailVerified: false,
    });

    await expect(
      service.invite({
        email: 'unverified@autocore.com',
        role: TenantMemberRole.TECH,
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    expect(mockFirebaseAuth.createUser).not.toHaveBeenCalled();
    expect(mockSystemPrisma.user.create).not.toHaveBeenCalled();
    expect(mockSystemPrisma.tenantMember.upsert).not.toHaveBeenCalled();
  });

  describe('re-invite of an open invitation (AUT-2604)', () => {
    const ownMember = (firebaseUid: string | null) =>
      memberRow('TECH', {
        id: 'membership-pending',
        tenant_id: 'tenant-a',
        user_id: 'user-pending',
        is_active: true,
        user: {
          id: 'user-pending',
          email: 'pending@autocore.com',
          firebaseUid,
        },
      });

    it('answers 409 INVITATION_PENDING with the member id when the own tenant has an open invitation', async () => {
      mockSystemPrisma.tenantMember.findFirst.mockResolvedValueOnce(
        ownMember('pending-uid'),
      );
      mockFirebaseAuth.getUser.mockResolvedValue({
        uid: 'pending-uid',
        metadata: {},
      });

      const error = await service
        .invite({ email: 'pending@autocore.com', role: TenantMemberRole.SALES })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'INVITATION_PENDING',
        memberId: 'membership-pending',
      });
      expect(mockFirebaseAuth.getUserByEmail).not.toHaveBeenCalled();
      expect(mockSystemPrisma.tenantMember.upsert).not.toHaveBeenCalled();
      expect(mockInvitations.deliver).not.toHaveBeenCalled();
    });

    it('keeps the unverified-account answer for an address without an own open invitation (foreign account, other tenant)', async () => {
      // The membership lookup is scoped to the caller's tenant: an invitation elsewhere is not found.
      mockSystemPrisma.tenantMember.findFirst.mockResolvedValueOnce(null);
      mockFirebaseAuth.getUserByEmail.mockResolvedValue({
        uid: 'foreign-uid',
        email: 'foreign@autocore.com',
        emailVerified: false,
      });

      const error = await service
        .invite({ email: 'foreign@autocore.com', role: TenantMemberRole.TECH })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(mockSystemPrisma.tenantMember.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: 'tenant-a' }),
        }),
      );
      expect(mockFirebaseAuth.getUser).not.toHaveBeenCalled();
      expect(mockFirebaseAuth.createUser).not.toHaveBeenCalled();
    });

    it('answers TENANT_MEMBER_ALREADY_EXISTS for a member who already signed in', async () => {
      mockSystemPrisma.tenantMember.findFirst.mockResolvedValueOnce(
        ownMember('pending-uid'),
      );
      mockFirebaseAuth.getUser.mockResolvedValue({
        uid: 'pending-uid',
        metadata: { lastSignInTime: 'Tue, 01 Dec 2026 10:00:00 GMT' },
      });

      const error = await service
        .invite({ email: 'pending@autocore.com', role: TenantMemberRole.SALES })
        .catch((e: unknown) => e);

      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'TENANT_MEMBER_ALREADY_EXISTS',
        memberId: 'membership-pending',
        role: TenantMemberRole.TECH,
        isActive: 'true',
      });
      expect(mockFirebaseAuth.getUserByEmail).not.toHaveBeenCalled();
      expect(mockSystemPrisma.tenantMember.upsert).not.toHaveBeenCalled();
    });
  });

  it('invites a tenant member when existing Firebase account has emailVerified: true', async () => {
    mockFirebaseAuth.getUserByEmail.mockResolvedValue({
      uid: 'verified-uid-2',
      email: 'verified@autocore.com',
      emailVerified: true,
    });
    mockSystemPrisma.user.findFirst
      .mockResolvedValueOnce(null) // by UID
      .mockResolvedValueOnce(null) // by email unbound
      .mockResolvedValueOnce(null) // by email conflict check
      .mockResolvedValueOnce({
        id: 'user-2',
        firebaseUid: 'verified-uid-2',
        email: 'verified@autocore.com',
        active_tenant_id: 'tenant-a',
        platformAdmin: null,
        memberships: [
          memberRow('TECH', {
            tenant_id: 'tenant-a',
            is_active: true,
          }),
        ],
      });
    mockSystemPrisma.user.create.mockResolvedValue({
      id: 'user-2',
      active_tenant_id: null,
    });
    mockSystemPrisma.user.update.mockResolvedValue({
      id: 'user-2',
      active_tenant_id: 'tenant-a',
    });
    mockSystemPrisma.tenantMember.upsert.mockResolvedValue(
      memberRow('TECH', {
        id: 'membership-2',
        tenant_id: 'tenant-a',
        user_id: 'user-2',
        is_active: true,
        createdAt: new Date('2026-04-23T10:00:00.000Z'),
        updatedAt: new Date('2026-04-23T10:00:00.000Z'),
        user: {
          id: 'user-2',
          email: 'verified@autocore.com',
          firstName: null,
          lastName: null,
        },
      }),
    );
    mockFirebaseAuth.getUser.mockResolvedValue({
      uid: 'verified-uid-2',
      customClaims: {},
    });
    mockFirebaseAuth.setCustomUserClaims.mockResolvedValue(undefined);

    const result = await service.invite({
      email: 'verified@autocore.com',
      role: TenantMemberRole.TECH,
    });

    expect(result).toMatchObject({
      id: 'membership-2',
      tenantId: 'tenant-a',
      userId: 'user-2',
      email: 'verified@autocore.com',
      role: TenantMemberRole.TECH,
    });
  });

  it('throws ConflictException when inviting an email that belongs to another UID in the database', async () => {
    mockFirebaseAuth.getUserByEmail.mockResolvedValue({
      uid: 'attacker-uid-3',
      email: 'victim@autocore.com',
      emailVerified: true,
    });
    mockSystemPrisma.user.findFirst
      .mockResolvedValueOnce(null) // by UID attacker-uid-3
      .mockResolvedValueOnce(null) // by email unbound
      .mockResolvedValueOnce({
        id: 'victim-user-id',
        firebaseUid: 'victim-uid-original',
        email: 'victim@autocore.com',
      }); // by email conflict check

    await expect(
      service.invite({
        email: 'victim@autocore.com',
        role: TenantMemberRole.TECH,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(mockSystemPrisma.user.create).not.toHaveBeenCalled();
    expect(mockSystemPrisma.tenantMember.upsert).not.toHaveBeenCalled();
  });

  it('updates the shadow assignment and authorization version in the same transaction as a legacy role change', async () => {
    const calls: string[] = [];
    const member = (role: TenantMemberRole) =>
      memberRow(role, {
        id: 'membership-1',
        tenant_id: 'tenant-a',
        user_id: 'user-1',
        is_active: true,
        createdAt: new Date('2026-04-23T10:00:00.000Z'),
        updatedAt: new Date('2026-04-23T10:00:00.000Z'),
        user: { id: 'user-1', email: 'a@autocore.com', firebaseUid: 'uid-1' },
      });
    mockSystemPrisma.tenantMember.findFirst.mockImplementation(
      async (args?: { select?: { roleAssignments?: unknown } }) =>
        roleHistoryRead(args) ??
        (args?.select?.roleAssignments
          ? {
              id: 'membership-1',
              role: TenantMemberRole.TECH,
              is_owner: false,
              is_demo: false,
              roleAssignments: [{ role_id: 'role-ADMIN' }],
            }
          : member(TenantMemberRole.ADMIN)),
    );
    mockSystemPrisma.tenantMember.update.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => {
        calls.push(
          'authorization_version' in data ? 'shadow-version' : 'legacy-update',
        );
        return member(TenantMemberRole.TECH);
      },
    );
    mockSystemPrisma.$executeRaw.mockImplementation(async () => {
      calls.push('advisory-lock');
      return 1;
    });
    mockSystemPrisma.tenantRole.create.mockImplementation(
      async ({ data }: { data: { system_key: string } }) => ({
        id: `role-${data.system_key}`,
      }),
    );
    mockSystemPrisma.tenantMemberRoleAssignment.deleteMany.mockImplementation(
      async () => {
        calls.push('shadow-unassign');
        return { count: 1 };
      },
    );
    mockSystemPrisma.tenantMemberRoleAssignment.createMany.mockImplementation(
      async () => {
        calls.push('shadow-assign');
        return { count: 1 };
      },
    );
    mockSystemPrisma.user.findFirst.mockResolvedValue({
      id: 'user-1',
      firebaseUid: 'uid-1',
      email: 'a@autocore.com',
      active_tenant_id: null,
      platformAdmin: null,
      memberships: [],
    });
    mockFirebaseAuth.getUser.mockResolvedValue({
      uid: 'uid-1',
      customClaims: {},
    });
    mockFirebaseAuth.setCustomUserClaims.mockResolvedValue(undefined);
    mockFirebaseAuth.revokeRefreshTokens.mockResolvedValue(undefined);

    await service.update('membership-1', { role: TenantMemberRole.TECH });

    expect(mockSystemPrisma.$transaction).toHaveBeenCalledTimes(1);
    // The lock comes first; the re-entrant locks of the sync helpers follow the legacy write.
    expect(calls).toEqual([
      'advisory-lock',
      'legacy-update',
      'advisory-lock',
      'advisory-lock',
      'shadow-unassign',
      'shadow-assign',
      'shadow-version',
    ]);
    expect(
      mockSystemPrisma.tenantMemberRoleAssignment.deleteMany,
    ).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-a',
        member_id: 'membership-1',
        role_id: { in: ['role-ADMIN'] },
      },
    });
    expect(
      mockSystemPrisma.tenantMemberRoleAssignment.createMany,
    ).toHaveBeenCalledWith({
      data: [
        {
          tenant_id: 'tenant-a',
          member_id: 'membership-1',
          role_id: 'role-TECH',
        },
      ],
      skipDuplicates: true,
    });
    expect(mockSystemPrisma.tenantMember.update).toHaveBeenLastCalledWith({
      where: { id: 'membership-1' },
      data: {
        is_owner: false,
        is_demo: false,
        authorization_version: { increment: 1 },
      },
    });
  });

  it('updates a membership, revokes refresh tokens for security-sensitive changes, and emits claims refresh', async () => {
    mockSystemPrisma.tenantMember.findFirst.mockImplementation(
      async (args?: { select?: { roleAssignments?: unknown } }) =>
        roleHistoryRead(args) ??
        (args?.select?.roleAssignments
          ? null
          : memberRow('ADMIN', {
              id: 'membership-1',
              tenant_id: 'tenant-a',
              user_id: 'user-1',
              is_active: true,
              createdAt: new Date('2026-04-23T10:00:00.000Z'),
              updatedAt: new Date('2026-04-23T10:00:00.000Z'),
              user: {
                id: 'user-1',
                email: 'admin@autocore.com',
                firstName: 'Auto',
                lastName: 'Admin',
              },
            })),
    );
    mockSystemPrisma.tenantMember.update.mockResolvedValue(
      memberRow('TECH', {
        id: 'membership-1',
        tenant_id: 'tenant-a',
        user_id: 'user-1',
        is_active: false,
        createdAt: new Date('2026-04-23T10:00:00.000Z'),
        updatedAt: new Date('2026-04-23T11:00:00.000Z'),
        user: {
          id: 'user-1',
          email: 'admin@autocore.com',
          firstName: 'Auto',
          lastName: 'Admin',
        },
      }),
    );
    mockSystemPrisma.user.findFirst
      .mockResolvedValueOnce({
        id: 'user-1',
        firebaseUid: 'firebase-uid-1',
        email: 'admin@autocore.com',
        active_tenant_id: null,
        platformAdmin: null,
        memberships: [],
      })
      .mockResolvedValueOnce({
        id: 'user-1',
        firebaseUid: 'firebase-uid-1',
      });
    mockFirebaseAuth.getUser.mockResolvedValue({
      uid: 'firebase-uid-1',
      customClaims: {
        tenantId: 'tenant-a',
        role: TenantMemberRole.ADMIN,
      },
    });
    mockFirebaseAuth.setCustomUserClaims.mockResolvedValue(undefined);
    mockFirebaseAuth.revokeRefreshTokens.mockResolvedValue(undefined);

    const result = await service.update('membership-1', {
      role: TenantMemberRole.TECH,
      isActive: false,
    });

    expect(mockSystemPrisma.tenantMember.update).toHaveBeenCalledWith({
      where: { id: 'membership-1', tenant_id: 'tenant-a' },
      data: {
        role: TenantMemberRole.TECH,
        can_collect_payment: false,
        can_approve_dunning: false,
        is_active: false,
      },
      include: { user: true },
    });
    expect(mockFirebaseAuth.setCustomUserClaims).toHaveBeenCalledWith(
      'firebase-uid-1',
      {},
    );
    expect(mockFirebaseAuth.revokeRefreshTokens).toHaveBeenCalledWith(
      'firebase-uid-1',
    );
    expect(mockDashboardRealtime.emitClaimsUpdated).toHaveBeenCalledWith(
      'firebase-uid-1',
    );
    expect(result).toMatchObject({
      id: 'membership-1',
      role: TenantMemberRole.TECH,
      isActive: false,
    });
  });

  it('rejects membership management for non-admin tenant users', async () => {
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'tech-user',
      email: 'tech@autocore.com',
      tenantId: 'tenant-a',
      role: 'TECH',
    });

    await expect(
      service.invite({
        email: 'sales@autocore.com',
        role: TenantMemberRole.SALES,
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(service.remove('membership-1')).rejects.toThrow(
      ForbiddenException,
    );
    expect(mockPrisma.tenantMember.delete).not.toHaveBeenCalled();
  });

  it('removes membership, deletes PERSONAL saved views, and nulls TENANT owner in one transaction', async () => {
    mockSystemPrisma.tenantMember.findFirst.mockResolvedValue(
      memberRow('SALES', {
        id: 'membership-1',
        tenant_id: 'tenant-a',
        user_id: 'user-1',
        is_active: true,
        user: {
          id: 'user-1',
          firebaseUid: 'firebase-uid-1',
          active_tenant_id: 'tenant-a',
        },
      }),
    );
    mockSystemPrisma.user.findFirst.mockResolvedValue({
      id: 'user-1',
      firebaseUid: 'firebase-uid-1',
      active_tenant_id: 'tenant-a',
      platformAdmin: null,
      memberships: [],
    });
    mockFirebaseAuth.getUser.mockResolvedValue({
      uid: 'firebase-uid-1',
      customClaims: {
        tenantId: 'tenant-a',
        role: TenantMemberRole.SALES,
      },
    });
    mockFirebaseAuth.setCustomUserClaims.mockResolvedValue(undefined);
    mockFirebaseAuth.revokeRefreshTokens.mockResolvedValue(undefined);

    await service.remove('membership-1');

    expect(mockPrisma.tenantMember.delete).toHaveBeenCalledWith({
      where: { id: 'membership-1' },
    });
    expect(mockPrisma.savedView.deleteMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-a',
        owner_user_id: 'user-1',
        visibility: 'PERSONAL',
      },
    });
    expect(mockPrisma.savedView.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-a',
        owner_user_id: 'user-1',
        visibility: 'TENANT',
      },
      data: {
        owner_user_id: null,
        version: { increment: 1 },
      },
    });
    expect(mockPrisma.tenantMember.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-a', user_id: 'user-1' },
      data: { scope_epoch: { increment: 1 } },
    });
    expect(mockFirebaseAuth.setCustomUserClaims).toHaveBeenCalledWith(
      'firebase-uid-1',
      {},
    );
  });

  describe('resendInvite', () => {
    const membershipRow = memberRow('TECH', {
      id: 'membership-1',
      tenant_id: 'tenant-a',
      user_id: 'user-1',
      is_active: true,
      createdAt: new Date('2026-04-23T10:00:00.000Z'),
      updatedAt: new Date('2026-04-23T10:00:00.000Z'),
      user: {
        id: 'user-1',
        email: 'tech@autocore.com',
        firebaseUid: 'fb-tech',
        firstName: null,
        lastName: null,
      },
    });

    it('sends the invitation again while the member has not signed in', async () => {
      mockSystemPrisma.tenantMember.count.mockResolvedValue(0);
      mockSystemPrisma.tenantMember.findFirst.mockResolvedValue(membershipRow);
      mockFirebaseAuth.getUser.mockResolvedValue({
        uid: 'fb-tech',
        metadata: { lastSignInTime: null },
      });

      const result = await service.resendInvite('membership-1');

      expect(mockSystemPrisma.tenantMember.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'membership-1', tenant_id: 'tenant-a' },
        }),
      );
      expect(mockInvitations.deliver).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({
        id: 'membership-1',
        invitationStatus: 'INVITED',
        emailSent: true,
        inviteLink: 'https://auth.example/reset?oobCode=abc',
      });
    });

    it('rejects a resend once the member has signed in', async () => {
      mockSystemPrisma.tenantMember.findFirst.mockResolvedValue(membershipRow);
      mockFirebaseAuth.getUser.mockResolvedValue({
        uid: 'fb-tech',
        metadata: { lastSignInTime: 'Mon, 01 Dec 2026 10:00:00 GMT' },
      });

      await expect(service.resendInvite('membership-1')).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(mockInvitations.deliver).not.toHaveBeenCalled();
    });

    it('sends the mail but withholds the link for an account that belongs to another tenant', async () => {
      mockSystemPrisma.tenantMember.findFirst.mockResolvedValue(membershipRow);
      mockFirebaseAuth.getUser.mockResolvedValue({
        uid: 'fb-tech',
        metadata: { lastSignInTime: null },
      });
      mockSystemPrisma.tenantMember.count.mockResolvedValue(1);

      const result = await service.resendInvite('membership-1');

      expect(mockSystemPrisma.tenantMember.count).toHaveBeenCalledWith({
        where: { user_id: 'user-1', tenant_id: { not: 'tenant-a' } },
      });
      expect(mockInvitations.deliver).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ emailSent: true, inviteLink: null });
    });

    it('answers 503, not "already signed in", when Firebase cannot be read', async () => {
      mockSystemPrisma.tenantMember.findFirst.mockResolvedValue(membershipRow);
      mockFirebaseAuth.getUser.mockRejectedValue(new Error('down'));

      await expect(service.resendInvite('membership-1')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(mockInvitations.deliver).not.toHaveBeenCalled();
    });

    it('rejects a resend for a member of another tenant', async () => {
      mockSystemPrisma.tenantMember.findFirst.mockResolvedValue(null);

      await expect(service.resendInvite('foreign-membership')).rejects.toThrow(
        'not found',
      );
      expect(mockSystemPrisma.tenantMember.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'foreign-membership', tenant_id: 'tenant-a' },
        }),
      );
      expect(mockInvitations.deliver).not.toHaveBeenCalled();
    });

    it('rejects a resend for non-admin tenant users', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'tech-user',
        email: 'tech@autocore.com',
        tenantId: 'tenant-a',
        role: 'TECH',
      });

      await expect(service.resendInvite('membership-1')).rejects.toThrow(
        ForbiddenException,
      );
      expect(mockInvitations.deliver).not.toHaveBeenCalled();
    });
  });

  describe('platform area (AUT-3223)', () => {
    const operator = {
      userId: 'root-user',
      email: 'support@autocore.com',
    } as AuthenticatedUser;
    const openRow = memberRow('OWNER', {
      id: 'membership-1',
      tenant_id: 'tenant-b',
      user_id: 'user-1',
      is_active: true,
      createdAt: new Date('2026-04-23T10:00:00.000Z'),
      updatedAt: new Date('2026-04-23T10:00:00.000Z'),
      user: {
        id: 'user-1',
        email: 'chef@autocore.com',
        firebaseUid: 'fb-chef',
        firstName: null,
        lastName: null,
      },
    });

    function stubExistingAccountInvite() {
      mockFirebaseAuth.getUserByEmail.mockResolvedValue({
        uid: 'fb-chef',
        email: 'chef@autocore.com',
        emailVerified: true,
        metadata: { lastSignInTime: 'Mon, 01 Dec 2026 10:00:00 GMT' },
      });
      mockSystemPrisma.user.findFirst.mockResolvedValue({
        ...openRow.user,
        active_tenant_id: 'tenant-a',
        platformAdmin: null,
        memberships: [],
      });
      mockSystemPrisma.tenantMember.upsert.mockResolvedValue(openRow);
      mockFirebaseAuth.getUser.mockResolvedValue({ customClaims: {} });
    }

    it.each([true, false])(
      'tells an existing account about the new access instead of sending a link (sent: %s)',
      async (sent) => {
        stubExistingAccountInvite();
        mockInvitations.notifyExistingAccount.mockResolvedValue(sent);

        const result = await service.inviteIntoTenantAsPlatformAdmin(
          'tenant-b',
          { email: 'chef@autocore.com', role: TenantMemberRole.OWNER },
          operator,
        );

        expect(result).toMatchObject({
          invitationStatus: 'ACCEPTED',
          inviteLink: null,
          emailSent: sent,
        });
        expect(mockInvitations.deliver).not.toHaveBeenCalled();
        expect(mockInvitations.notifyExistingAccount).toHaveBeenCalledWith(
          expect.objectContaining({
            email: 'chef@autocore.com',
            tenantName: 'Autohaus Muster',
            roleLabel: 'Inhaber',
            inviterLabel: 'support@autocore.com',
          }),
        );
      },
    );

    it('resends for the given tenant and leaves the role as it is', async () => {
      mockSystemPrisma.tenantMember.findFirst.mockResolvedValue(openRow);
      mockSystemPrisma.tenantMember.count.mockResolvedValue(0);
      mockFirebaseAuth.getUser.mockResolvedValue({
        uid: 'fb-chef',
        metadata: { lastSignInTime: null },
      });

      const result = await service.resendInviteAsPlatformAdmin(
        'tenant-b',
        'membership-1',
        operator,
      );

      expect(mockSystemPrisma.tenantMember.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'membership-1', tenant_id: 'tenant-b' },
        }),
      );
      expect(result).toMatchObject({
        role: TenantMemberRole.OWNER,
        emailSent: true,
      });
      expect(mockSystemPrisma.tenantMember.upsert).not.toHaveBeenCalled();
      expect(mockSystemPrisma.tenantMember.update).not.toHaveBeenCalled();
    });
  });

  it('does not send an invitation to a member who already signed in', async () => {
    mockFirebaseAuth.getUserByEmail.mockResolvedValue({
      uid: 'verified-uid-3',
      email: 'active@autocore.com',
      emailVerified: true,
      metadata: { lastSignInTime: 'Mon, 01 Dec 2026 10:00:00 GMT' },
    });
    mockSystemPrisma.user.findFirst
      .mockResolvedValueOnce({
        id: 'user-3',
        firebaseUid: 'verified-uid-3',
        email: 'active@autocore.com',
        active_tenant_id: 'tenant-a',
      })
      .mockResolvedValue({
        id: 'user-3',
        firebaseUid: 'verified-uid-3',
        email: 'active@autocore.com',
        active_tenant_id: 'tenant-a',
        platformAdmin: null,
        memberships: [
          memberRow('SALES', {
            tenant_id: 'tenant-a',
            is_active: true,
          }),
        ],
      });
    mockSystemPrisma.user.update.mockResolvedValue({ id: 'user-3' });
    mockSystemPrisma.tenantMember.upsert.mockResolvedValue(
      memberRow('SALES', {
        id: 'membership-3',
        tenant_id: 'tenant-a',
        user_id: 'user-3',
        is_active: true,
        createdAt: new Date('2026-04-23T10:00:00.000Z'),
        updatedAt: new Date('2026-04-23T10:00:00.000Z'),
        user: {
          id: 'user-3',
          email: 'active@autocore.com',
          firstName: null,
          lastName: null,
        },
      }),
    );
    mockFirebaseAuth.getUser.mockResolvedValue({
      uid: 'verified-uid-3',
      customClaims: {},
    });
    mockFirebaseAuth.setCustomUserClaims.mockResolvedValue(undefined);

    const result = await service.invite({
      email: 'active@autocore.com',
      role: TenantMemberRole.SALES,
    });

    expect(mockInvitations.deliver).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      invitationStatus: 'ACCEPTED',
      inviteLink: null,
      emailSent: false,
    });
  });

  it('withholds the link when an unsigned account belongs to another tenant', async () => {
    mockFirebaseAuth.getUserByEmail.mockResolvedValue({
      uid: 'verified-uid-3',
      email: 'active@autocore.com',
      emailVerified: true,
      metadata: { lastSignInTime: null },
    });
    mockSystemPrisma.tenantMember.count.mockResolvedValue(2);
    mockSystemPrisma.user.findFirst
      .mockResolvedValueOnce({
        id: 'user-3',
        firebaseUid: 'verified-uid-3',
        email: 'active@autocore.com',
        active_tenant_id: 'tenant-a',
      })
      .mockResolvedValue({
        id: 'user-3',
        firebaseUid: 'verified-uid-3',
        email: 'active@autocore.com',
        active_tenant_id: 'tenant-a',
        platformAdmin: null,
        memberships: [
          memberRow('SALES', {
            tenant_id: 'tenant-a',
            is_active: true,
          }),
        ],
      });
    mockSystemPrisma.user.update.mockResolvedValue({ id: 'user-3' });
    mockSystemPrisma.tenantMember.upsert.mockResolvedValue(
      memberRow('SALES', {
        id: 'membership-3',
        tenant_id: 'tenant-a',
        user_id: 'user-3',
        is_active: true,
        createdAt: new Date('2026-04-23T10:00:00.000Z'),
        updatedAt: new Date('2026-04-23T10:00:00.000Z'),
        user: {
          id: 'user-3',
          email: 'active@autocore.com',
          firstName: null,
          lastName: null,
        },
      }),
    );
    mockFirebaseAuth.getUser.mockResolvedValue({
      uid: 'verified-uid-3',
      customClaims: {},
    });
    mockFirebaseAuth.setCustomUserClaims.mockResolvedValue(undefined);

    const result = await service.invite({
      email: 'active@autocore.com',
      role: TenantMemberRole.SALES,
    });

    expect(mockInvitations.deliver).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      invitationStatus: 'INVITED',
      inviteLink: null,
      emailSent: true,
    });
  });

  describe('setActiveByUserId (AUT-3043)', () => {
    const updatedMemberStub = {
      id: 'member-1',
      tenantId: 'tenant-1',
      userId: 'user-sales-1',
      email: 'sales@firma.at',
      firstName: 'Laura',
      lastName: 'Verkauf',
      role: TenantMemberRole.SALES,
      isActive: false,
      canCollectPayment: false,
      canApproveDunning: expect.any(Boolean),
      invitationStatus: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    };

    it('deactivates membership scoped by tenant_id and user_id', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'owner-uid',
        tenantId: 'tenant-1',
        role: 'OWNER',
      });
      mockSystemPrisma.tenantMember.findFirst.mockResolvedValue({
        id: 'member-1',
        is_active: true,
      });
      const updateSpy = jest
        .spyOn(service, 'update')
        .mockResolvedValue(updatedMemberStub);

      await service.setActiveByUserId('tenant-1', 'user-sales-1', false);

      expect(mockSystemPrisma.tenantMember.findFirst).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', user_id: 'user-sales-1' },
        select: { id: true, is_active: true },
      });
      expect(updateSpy).toHaveBeenCalledWith('member-1', { isActive: false });
      updateSpy.mockRestore();
    });

    it('is a no-op when membership is already in desired state or missing', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'owner-uid',
        tenantId: 'tenant-1',
        role: 'OWNER',
      });
      const updateSpy = jest
        .spyOn(service, 'update')
        .mockResolvedValue(updatedMemberStub);

      mockSystemPrisma.tenantMember.findFirst.mockResolvedValueOnce(null);
      await service.setActiveByUserId('tenant-1', 'user-none', false);

      mockSystemPrisma.tenantMember.findFirst.mockResolvedValueOnce({
        id: 'member-1',
        is_active: false,
      });
      await service.setActiveByUserId('tenant-1', 'user-sales-1', false);

      expect(updateSpy).not.toHaveBeenCalled();
      updateSpy.mockRestore();
    });

    it('forbids non-admin caller (SALES)', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'sales-uid',
        tenantId: 'tenant-1',
        role: 'SALES',
      });

      await expect(
        service.setActiveByUserId('tenant-1', 'user-sales-1', false),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
