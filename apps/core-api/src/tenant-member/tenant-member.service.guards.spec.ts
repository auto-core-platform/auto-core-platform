import { describe, expect, it, vi } from 'vitest';
import { TenantMemberRole } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import type { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SystemPrismaService } from '../prisma/system-prisma.service.js';
import { TENANT_MEMBER_ERROR_CODES } from './tenant-member.guards.js';
import type { TenantInvitationService } from './tenant-member.invitation.js';
import { TenantMemberService } from './tenant-member.service.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import { roleHistoryRead } from './member-roles-read.spec.support.js';

type Role = TenantMemberRole;

function membership(over: {
  id?: string;
  userId?: string;
  role?: Role;
  active?: boolean;
}) {
  return memberRow(over.role ?? TenantMemberRole.TECH, {
    id: over.id ?? 'm-target',
    tenant_id: 'tenant-a',
    user_id: over.userId ?? 'target-user',
    is_active: over.active ?? true,
    // The database user id and the Firebase UID differ, as in production.
    user: {
      id: over.userId ?? 'target-user',
      firebaseUid: `fb-${over.userId ?? 'target-user'}`,
      email: 't@x.de',
    },
  });
}

function setup(
  caller: { userId: string; role: string },
  target: unknown,
  others = 1,
) {
  const calls: string[] = [];
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    tenant: {
      updateMany: vi.fn(() => {
        calls.push('lock');
        return Promise.resolve({ count: 1 });
      }),
    },
    tenantMember: {
      findFirst: vi.fn((args?: { select?: { roleAssignments?: unknown } }) =>
        Promise.resolve(
          roleHistoryRead(args) ??
            (args?.select?.roleAssignments ? null : target),
        ),
      ),
      findUnique: vi.fn().mockResolvedValue(null),
      findFirstOrThrow: vi.fn().mockResolvedValue(target),
      count: vi.fn(() => {
        calls.push('count');
        return Promise.resolve(others);
      }),
      update: vi.fn(),
      upsert: vi.fn(),
      delete: vi.fn(),
    },
  };
  const runTx = vi.fn((cb: (client: typeof tx) => unknown) => cb(tx));
  const systemPrisma = { tenantMember: tx.tenantMember, $transaction: runTx };
  const prisma = { $transaction: runTx };
  const tenantContext = {
    getRequiredTenantId: vi.fn().mockReturnValue('tenant-a'),
    getAuthenticatedUser: vi.fn().mockReturnValue({
      ...caller,
      email: 'c@x.de',
      tenantId: 'tenant-a',
    }),
  };
  const service = new TenantMemberService(
    systemPrisma as unknown as SystemPrismaService,
    tenantContext as unknown as TenantContextService,
    {} as DashboardRealtimeService,
    prisma as unknown as PrismaService,
    {} as TenantInvitationService,
  );
  return { service, systemPrisma, prisma, tx, calls };
}

// `AuthenticatedUser.userId` is the Firebase UID.
const ADMIN = { userId: 'fb-admin-user', role: 'ADMIN' };
const OWNER = { userId: 'fb-owner-user', role: 'OWNER' };

function rejectsWith(promise: Promise<unknown>, code: string) {
  return expect(promise).rejects.toMatchObject({
    response: { code },
  });
}

describe('TenantMemberService membership guards', () => {
  it('rejects an admin changing their own role (nothing written)', async () => {
    const { service, tx } = setup(
      ADMIN,
      membership({ userId: 'admin-user', role: TenantMemberRole.ADMIN }),
    );
    await rejectsWith(
      service.update('m-target', { role: TenantMemberRole.TECH }),
      TENANT_MEMBER_ERROR_CODES.SELF_CHANGE_FORBIDDEN,
    );
    expect(tx.tenantMember.update).not.toHaveBeenCalled();
  });

  it('rejects self-deactivation and self-removal', async () => {
    const own = membership({
      userId: 'admin-user',
      role: TenantMemberRole.ADMIN,
    });
    const a = setup(ADMIN, own);
    await rejectsWith(
      a.service.update('m-target', { isActive: false }),
      TENANT_MEMBER_ERROR_CODES.SELF_CHANGE_FORBIDDEN,
    );
    const b = setup(ADMIN, own);
    await rejectsWith(
      b.service.remove('m-target'),
      TENANT_MEMBER_ERROR_CODES.SELF_CHANGE_FORBIDDEN,
    );
    expect(b.tx.tenantMember.delete).not.toHaveBeenCalled();
  });

  it('rejects demoting, deactivating and removing the last active admin', async () => {
    const lastAdmin = membership({ role: TenantMemberRole.ADMIN });
    for (const run of [
      (s: TenantMemberService) =>
        s.update('m-target', { role: TenantMemberRole.TECH }),
      (s: TenantMemberService) => s.update('m-target', { isActive: false }),
      (s: TenantMemberService) => s.remove('m-target'),
    ]) {
      const { service, tx, calls } = setup(OWNER, lastAdmin, 0);
      await rejectsWith(run(service), TENANT_MEMBER_ERROR_CODES.LAST_ADMIN);
      expect(tx.tenantMember.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: 'tenant-a' }),
        }),
      );
      // The count runs under the tenant lock, in the transaction of the write.
      expect(tx.tenant.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'tenant-a' } }),
      );
      expect(calls.indexOf('lock')).toBeLessThan(calls.indexOf('count'));
      expect(tx.tenantMember.update).not.toHaveBeenCalled();
      expect(tx.tenantMember.delete).not.toHaveBeenCalled();
    }
  });

  it('rejects removing the last active owner', async () => {
    const { service } = setup(
      OWNER,
      membership({ role: TenantMemberRole.OWNER }),
      0,
    );
    await rejectsWith(
      service.update('m-target', { role: TenantMemberRole.ADMIN }),
      TENANT_MEMBER_ERROR_CODES.LAST_OWNER,
    );
  });

  it('lets an admin neither grant OWNER nor change an owner', async () => {
    const grant = setup(ADMIN, membership({ role: TenantMemberRole.TECH }));
    await rejectsWith(
      grant.service.update('m-target', { role: TenantMemberRole.OWNER }),
      TENANT_MEMBER_ERROR_CODES.OWNER_ONLY,
    );
    const revoke = setup(ADMIN, membership({ role: TenantMemberRole.OWNER }));
    await rejectsWith(
      revoke.service.update('m-target', { isActive: false }),
      TENANT_MEMBER_ERROR_CODES.OWNER_ONLY,
    );
    const remove = setup(ADMIN, membership({ role: TenantMemberRole.OWNER }));
    await rejectsWith(
      remove.service.remove('m-target'),
      TENANT_MEMBER_ERROR_CODES.OWNER_ONLY,
    );
  });

  it('rejects an admin inviting with the OWNER role before any lookup', async () => {
    const { service, systemPrisma } = setup(ADMIN, null);
    await rejectsWith(
      service.invite({ email: 'new@x.de', role: TenantMemberRole.OWNER }),
      TENANT_MEMBER_ERROR_CODES.OWNER_ONLY,
    );
    expect(systemPrisma.tenantMember.findFirst).not.toHaveBeenCalled();
  });

  // AUT-3222: an invite never writes to an existing membership, on either route.
  it.each([
    ['the last owner', TenantMemberRole.OWNER, true],
    ['a deactivated member', TenantMemberRole.TECH, false],
  ])('leaves %s untouched when invited again', async (_name, role, active) => {
    const member = membership({ role, active });
    // No sign-in account: the team route has no open invitation to report.
    const existing = { ...member, user: { ...member.user, firebaseUid: null } };
    for (const run of [
      (s: TenantMemberService) =>
        s.invite({ email: 't@x.de', role: TenantMemberRole.ADMIN }),
      (s: TenantMemberService) =>
        s.inviteIntoTenantAsPlatformAdmin(
          'tenant-a',
          { email: 't@x.de', role: TenantMemberRole.ADMIN },
          { userId: 'fb-support', email: 's@x.de' } as AuthenticatedUser,
        ),
    ]) {
      const { service, tx } = setup(OWNER, existing);
      await expect(run(service)).rejects.toMatchObject({
        response: {
          code: TENANT_MEMBER_ERROR_CODES.ALREADY_EXISTS,
          memberId: 'm-target',
          role,
          isActive: String(active),
        },
      });
      expect(tx.tenantMember.upsert).not.toHaveBeenCalled();
      expect(tx.tenantMember.update).not.toHaveBeenCalled();
    }
  });

  it('looks up reactivation and resend targets in the given tenant only', async () => {
    const actor = { userId: 'fb-support' } as AuthenticatedUser;
    for (const run of [
      (s: TenantMemberService) =>
        s.reactivateAsPlatformAdmin('tenant-b', 'm-target', actor),
      (s: TenantMemberService) =>
        s.resendInviteAsPlatformAdmin('tenant-b', 'm-target', actor),
    ]) {
      const { service, tx } = setup(OWNER, null);
      await expect(run(service)).rejects.toThrow('not found');
      expect(tx.tenantMember.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'm-target', tenant_id: 'tenant-b' },
        }),
      );
      expect(tx.tenantMember.update).not.toHaveBeenCalled();
    }
  });

  it('lets an admin change another member whose database id equals the caller UID', async () => {
    // Identity is compared by Firebase UID: a database id that happens to equal the caller's UID is someone else.
    const { service, tx } = setup(
      ADMIN,
      membership({ userId: 'fb-admin-user', role: TenantMemberRole.TECH }),
    );
    tx.tenantMember.update.mockResolvedValue({ id: 'm-target', user_id: 'x' });
    await service
      .update('m-target', { role: TenantMemberRole.SALES })
      .catch(() => undefined);
    expect(tx.tenantMember.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'm-target', tenant_id: 'tenant-a' },
        data: expect.objectContaining({ role: TenantMemberRole.SALES }),
      }),
    );
  });
});
