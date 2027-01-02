import { describe, expect, it, vi } from 'vitest';
import { TenantMemberRole } from '@prisma/client';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SystemPrismaService } from '../prisma/system-prisma.service.js';
import {
  buildMembershipUpdateData,
  isSecuritySensitiveChange,
} from './tenant-member.update.js';
import { membershipAuditSnapshot } from './tenant-member.audit.js';
import type { TenantInvitationService } from './tenant-member.invitation.js';
import { TenantMemberService } from './tenant-member.service.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import { roleHistoryRead } from './member-roles-read.spec.support.js';

describe('buildMembershipUpdateData', () => {
  it('maps only the role when only the role is provided', () => {
    expect(
      buildMembershipUpdateData(
        { role: TenantMemberRole.SALES },
        TenantMemberRole.ADMIN,
      ),
    ).toStrictEqual({
      role: TenantMemberRole.SALES,
      can_approve_dunning: false,
    });
  });

  it('clears the payment right when the member leaves the sales role (AUT-3326)', () => {
    expect(
      buildMembershipUpdateData(
        { role: TenantMemberRole.TECH },
        TenantMemberRole.SALES,
      ),
    ).toStrictEqual({
      role: TenantMemberRole.TECH,
      can_collect_payment: false,
      can_approve_dunning: false,
    });
  });

  it('stores the dunning approval right for an accounting member only (AUT-1085)', () => {
    expect(
      buildMembershipUpdateData(
        { canApproveDunning: true },
        TenantMemberRole.ACCOUNTING,
      ),
    ).toStrictEqual({ can_approve_dunning: true });
    expect(
      buildMembershipUpdateData(
        { canApproveDunning: true },
        TenantMemberRole.SALES,
      ),
    ).toStrictEqual({ can_approve_dunning: false });
    expect(
      buildMembershipUpdateData(
        { canApproveDunning: null as unknown as boolean },
        TenantMemberRole.ACCOUNTING,
      ),
    ).toStrictEqual({});
  });

  it('stores the payment right for a sales member (AUT-3326)', () => {
    expect(
      buildMembershipUpdateData(
        { canCollectPayment: true },
        TenantMemberRole.SALES,
      ),
    ).toStrictEqual({ can_collect_payment: true });
  });

  it('ignores a null payment right (AUT-3326)', () => {
    expect(
      buildMembershipUpdateData(
        { canCollectPayment: null as unknown as boolean },
        TenantMemberRole.SALES,
      ),
    ).toStrictEqual({});
  });

  it('never stores the payment right for another role (AUT-3326)', () => {
    expect(
      buildMembershipUpdateData(
        { canCollectPayment: true },
        TenantMemberRole.ACCOUNTING,
      ),
    ).toStrictEqual({ can_collect_payment: false });
  });

  it('maps only the active flag when only isActive is provided', () => {
    expect(
      buildMembershipUpdateData({ isActive: false }, TenantMemberRole.SALES),
    ).toStrictEqual({
      is_active: false,
    });
  });

  it('returns an empty update when nothing is provided', () => {
    expect(buildMembershipUpdateData({}, TenantMemberRole.TECH)).toStrictEqual(
      {},
    );
  });
});

describe('isSecuritySensitiveChange', () => {
  it('flags a role that differs from the current role', () => {
    expect(
      isSecuritySensitiveChange(TenantMemberRole.ADMIN, {
        role: TenantMemberRole.TECH,
      }),
    ).toBe(true);
  });

  it('ignores a role that is unchanged', () => {
    expect(
      isSecuritySensitiveChange(TenantMemberRole.TECH, {
        role: TenantMemberRole.TECH,
      }),
    ).toBe(false);
  });

  it('flags deactivation regardless of the role', () => {
    expect(
      isSecuritySensitiveChange(TenantMemberRole.TECH, { isActive: false }),
    ).toBe(true);
  });

  it('does not flag reactivation or an empty update', () => {
    expect(
      isSecuritySensitiveChange(TenantMemberRole.TECH, { isActive: true }),
    ).toBe(false);
    expect(isSecuritySensitiveChange(TenantMemberRole.TECH, {})).toBe(false);
  });
});

describe('membershipAuditSnapshot', () => {
  it('keeps the role assignments include out of the history row (AUT-869)', () => {
    expect(
      membershipAuditSnapshot(memberRow('SALES', { user: { id: 'user-1' } })),
    ).not.toHaveProperty('roleAssignments');
  });
});

describe('membership role change when the audit insert fails', () => {
  it('rolls the role change back when the audit delegate rejects', async () => {
    const membership = memberRow(TenantMemberRole.ADMIN, {
      id: 'membership-1',
      tenant_id: 'tenant-a',
      user_id: 'user-1',
      is_active: true,
      createdAt: new Date('2026-04-23T10:00:00.000Z'),
      updatedAt: new Date('2026-04-23T10:00:00.000Z'),
      user: {
        id: 'user-1',
        email: 'tech@autocore.com',
        firstName: 'Tech',
        lastName: 'User',
        firebaseUid: 'firebase-uid-1',
        active_tenant_id: 'tenant-a',
      },
    });
    let committedRole: TenantMemberRole = TenantMemberRole.ADMIN;
    const auditCreate = vi
      .fn()
      .mockRejectedValue(new Error('audit insert failed'));
    const update = vi.fn(
      async (args: { data: { role?: TenantMemberRole } }) => ({
        ...membership,
        ...args.data,
      }),
    );
    const committedMembership = {
      ...membership,
      ...memberRow(TenantMemberRole.TECH),
      scope_epoch: 1n,
      updatedAt: new Date('2026-04-23T11:00:00.000Z'),
    };
    const systemPrisma = {
      tenantMember: {
        findFirst: vi.fn(
          (args?: { select?: { roleAssignments?: unknown } }) =>
            Promise.resolve(
              roleHistoryRead(args) ??
                (args?.select?.roleAssignments ? null : membership),
            ),
        ),
        findUnique: vi.fn().mockResolvedValue(null),
        findFirstOrThrow: vi.fn().mockResolvedValue(committedMembership),
        update,
        count: vi.fn().mockResolvedValue(1),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      tenant: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      $executeRaw: vi.fn().mockResolvedValue(1),
      user: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'user-1',
          firebaseUid: 'firebase-uid-1',
          email: 'tech@autocore.com',
          active_tenant_id: 'tenant-a',
          platformAdmin: null,
          memberships: [
            memberRow(TenantMemberRole.TECH, {
              tenant_id: 'tenant-a',
              is_active: true,
            }),
          ],
        }),
      },
      auditLog: { create: auditCreate },
      $transaction: vi.fn(
        async (
          fn: (
            client: typeof systemPrisma,
          ) => Promise<{ role: TenantMemberRole }>,
        ) => {
          const result = await fn(systemPrisma);
          committedRole = result.role;
          return result;
        },
      ),
    };
    const tenantContext = {
      getRequiredTenantId: vi.fn().mockReturnValue('tenant-a'),
      getAuthenticatedUser: vi.fn().mockReturnValue({
        userId: 'admin-user',
        email: 'admin@autocore.com',
        tenantId: 'tenant-a',
        role: 'ADMIN',
      }),
    };
    const realtime = {
      emitClaimsUpdated: vi.fn(),
      emitSiteContextUpdated: vi.fn(),
      emitSiteAccessScopeUpdated: vi.fn(),
    };

    class TestableTenantMemberService extends TenantMemberService {
      public override getFirebaseAuth() {
        return {
          getUser: vi.fn().mockResolvedValue({ customClaims: {} }),
          setCustomUserClaims: vi.fn().mockResolvedValue(undefined),
          revokeRefreshTokens: vi.fn().mockResolvedValue(undefined),
        } as never;
      }
    }

    const service = new TestableTenantMemberService(
      systemPrisma as unknown as SystemPrismaService,
      tenantContext as unknown as TenantContextService,
      realtime as unknown as DashboardRealtimeService,
      { $transaction: vi.fn() } as unknown as PrismaService,
      { deliver: vi.fn() } as unknown as TenantInvitationService,
    );

    let thrown: unknown;
    try {
      await service.update('membership-1', { role: TenantMemberRole.TECH });
    } catch (error) {
      thrown = error;
    }

    expect(committedRole).toBe(TenantMemberRole.ADMIN);
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe('audit insert failed');
    expect(auditCreate).toHaveBeenCalledTimes(1);
    expect(auditCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        after: expect.objectContaining({
          role: TenantMemberRole.TECH,
          scope_epoch: '1',
          updatedAt: '2026-04-23T11:00:00.000Z',
        }),
      }),
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'membership-1', tenant_id: 'tenant-a' },
        data: {
          role: TenantMemberRole.TECH,
          can_collect_payment: false,
          can_approve_dunning: false,
        },
      }),
    );
  });
});
