import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type TenantMemberRole } from '@prisma/client';
import {
  AUTHORIZATION_ADVISORY_LOCK_NAMESPACE,
  acquireTenantAuthorizationLock,
} from '../src/permissions/authorization-lock.js';
import { backfillShadowRoles } from '../src/permissions/shadow-backfill.js';
import { legacyAccess } from '../src/permissions/permission-resolver.js';
import {
  resolveShadowAccess,
  syncActivatedMemberShadow,
} from '../src/permissions/shadow-roles.js';
import { getSharedRuntimePool } from '../src/prisma/shared-pg-pool.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';

/** AUT-867 / ADR-0034 rollout 2: schema, advisory lock protocol and idempotent shadow backfill on a real database. */
describe('roles shadow data (AUT-867)', () => {
  const db = new PrismaClient({
    adapter: new PrismaPg(getSharedRuntimePool()),
  });
  const system = new SystemPrismaService();
  const tenantIds: string[] = [];

  async function createTenant(): Promise<string> {
    const id = randomUUID();
    await db.tenant.create({
      data: { id, name: `Roles ${id}`, slug: `roles-${id}` },
    });
    tenantIds.push(id);
    return id;
  }

  async function createMember(tenantId: string, role: TenantMemberRole) {
    const user = await db.user.create({
      data: {
        firebaseUid: `roles-${randomUUID()}`,
        email: `${randomUUID()}@example.com`,
      },
    });
    return db.tenantMember.create({
      data: { tenant_id: tenantId, user_id: user.id, role },
    });
  }

  async function lockIsFree(tenantId: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ free: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(${AUTHORIZATION_ADVISORY_LOCK_NAMESPACE}::int, hashtext(${tenantId}::text)) AS free`;
    return rows[0].free;
  }

  beforeAll(async () => {
    await system.onModuleInit();
  });

  afterEach(async () => {
    const ids = tenantIds.splice(0);
    const members = await db.tenantMember.findMany({
      where: { tenant_id: { in: ids } },
      select: { user_id: true },
    });
    await db.tenantMemberRoleAssignment.deleteMany({
      where: { tenant_id: { in: ids } },
    });
    await db.tenantMember.deleteMany({ where: { tenant_id: { in: ids } } });
    await db.tenantRole.deleteMany({ where: { tenant_id: { in: ids } } });
    await db.customer.deleteMany({ where: { tenant_id: { in: ids } } });
    await db.user.deleteMany({
      where: { id: { in: members.map((m) => m.user_id) } },
    });
    await db.tenant.deleteMany({ where: { id: { in: ids } } });
  });

  afterAll(async () => {
    await system.onModuleDestroy();
    await db.$disconnect();
  });

  it('backfill rerun changes nothing and never restores a removed assignment', async () => {
    const tenantId = await createTenant();
    const owner = await createMember(tenantId, 'OWNER');
    const admin = await createMember(tenantId, 'ADMIN');
    const tech = await createMember(tenantId, 'TECH');
    const demo = await createMember(tenantId, 'DEMO');
    await createMember(tenantId, 'ACCOUNTING');

    const first = await backfillShadowRoles(system, { tenantId });
    expect(first).toEqual({
      tenantsCompleted: 1,
      membersSeeded: 5,
      accountingAssigned: 0,
    });
    const roles = await db.tenantRole.findMany({
      where: { tenant_id: tenantId },
    });
    expect(roles.map((r) => r.system_key).sort()).toEqual([
      'ACCOUNTING',
      'ADMIN',
      'SALES',
      'TECH',
    ]);
    expect(
      await db.tenantMemberRoleAssignment.count({
        where: { tenant_id: tenantId },
      }),
    ).toBe(3);
    expect(
      (await db.tenantMember.findUniqueOrThrow({ where: { id: owner.id } }))
        .is_owner,
    ).toBe(true);
    expect(
      (await db.tenantMember.findUniqueOrThrow({ where: { id: demo.id } }))
        .is_demo,
    ).toBe(true);

    // A later authorization edit: the admin loses the role, the tech gains is_owner by hand.
    await db.tenantMemberRoleAssignment.deleteMany({
      where: { member_id: admin.id },
    });
    await db.tenantMember.update({
      where: { id: tech.id },
      data: { is_owner: true },
    });
    const before = await db.tenantMember.findMany({
      where: { tenant_id: tenantId },
      orderBy: { id: 'asc' },
    });

    const second = await backfillShadowRoles(system, { tenantId });

    expect(second).toEqual({
      tenantsCompleted: 0,
      membersSeeded: 0,
      accountingAssigned: 0,
    });
    expect(
      await db.tenantMemberRoleAssignment.count({
        where: { member_id: admin.id },
      }),
    ).toBe(0);
    expect(
      await db.tenantMember.findMany({
        where: { tenant_id: tenantId },
        orderBy: { id: 'asc' },
      }),
    ).toEqual(before);
    expect(
      await db.tenantRole.findMany({
        where: { tenant_id: tenantId },
        orderBy: { id: 'asc' },
      }),
    ).toEqual([...roles].sort((a, b) => a.id.localeCompare(b.id)));
  });

  it('adds the missing assignment of existing accounting members once and never restores a removed one (AUT-4916)', async () => {
    const tenantId = await createTenant();
    const admin = await createMember(tenantId, 'ADMIN');
    const first = await createMember(tenantId, 'ACCOUNTING');
    const second = await createMember(tenantId, 'ACCOUNTING');
    await backfillShadowRoles(system, { tenantId });
    // The state before AUT-4916: backfill completed, accounting members seeded without role or assignment.
    await db.tenantMemberRoleAssignment.deleteMany({
      where: { member_id: { in: [first.id, second.id] } },
    });
    await db.tenantRole.deleteMany({
      where: { tenant_id: tenantId, system_key: 'ACCOUNTING' },
    });
    await db.tenantMember.update({
      where: { id: second.id },
      data: { is_active: false },
    });
    await db.tenant.update({
      where: { id: tenantId },
      data: { roles_accounting_done_at: null },
    });
    const snapshot = () =>
      db.tenantMember.findMany({
        where: { tenant_id: tenantId },
        include: { roleAssignments: { include: { role: true } } },
        orderBy: { id: 'asc' },
      });

    expect(
      await backfillShadowRoles(system, { tenantId, memberBatchSize: 1 }),
    ).toEqual({ tenantsCompleted: 1, membersSeeded: 0, accountingAssigned: 2 });

    const after = await snapshot();
    const stateOf = (id: string) => {
      const member = after.find((row) => row.id === id)!;
      return {
        version: member.authorization_version,
        roles: member.roleAssignments.map(({ role }) => role.system_key),
      };
    };
    expect(stateOf(first.id)).toEqual({ version: 2, roles: ['ACCOUNTING'] });
    expect(stateOf(second.id)).toEqual({ version: 2, roles: ['ACCOUNTING'] });
    expect(stateOf(admin.id)).toEqual({ version: 1, roles: ['ADMIN'] });

    const rerun = {
      tenantsCompleted: 0,
      membersSeeded: 0,
      accountingAssigned: 0,
    };
    expect(await backfillShadowRoles(system, { tenantId })).toEqual(rerun);
    expect(await snapshot()).toEqual(after);

    await db.tenantMemberRoleAssignment.deleteMany({
      where: { member_id: first.id },
    });
    expect(await backfillShadowRoles(system, { tenantId })).toEqual(rerun);
    expect(
      await db.tenantMemberRoleAssignment.count({
        where: { member_id: first.id },
      }),
    ).toBe(0);
  });

  it('gives a new accounting member the system role without a backfill (AUT-4916)', async () => {
    const tenantId = await createTenant();
    const member = await createMember(tenantId, 'ACCOUNTING');

    await db.$transaction((tx) =>
      syncActivatedMemberShadow(tx, tenantId, member.user_id),
    );

    const shadow = await resolveShadowAccess(db, tenantId, member.id);
    expect(shadow?.roleKeys).toEqual(['ACCOUNTING']);
    expect([...shadow!.permissions].sort()).toEqual(
      [...legacyAccess('ACCOUNTING').permissions].sort(),
    );
    const tenant = await db.tenant.findUniqueOrThrow({
      where: { id: tenantId },
    });
    expect(tenant.roles_accounting_done_at).not.toBeNull();
  });

  it('resolves the same permissions from the shadow as the legacy adapter for every backfilled role', async () => {
    const tenantId = await createTenant();
    const roles = [
      'OWNER',
      'ADMIN',
      'TECH',
      'SALES',
      'DEMO',
      'ACCOUNTING',
    ] as const;
    const members = await Promise.all(
      roles.map((role) => createMember(tenantId, role)),
    );
    await backfillShadowRoles(system, { tenantId });

    for (const [index, role] of roles.entries()) {
      const shadow = await resolveShadowAccess(db, tenantId, members[index].id);
      expect([...shadow!.permissions].sort()).toEqual(
        [...legacyAccess(role).permissions].sort(),
      );
    }
    const owner = await resolveShadowAccess(db, tenantId, members[0].id);
    expect(owner).toMatchObject({ isOwner: true, isDemo: false, roleKeys: [] });
  });

  it('rejects an assignment that references a role or member of another tenant', async () => {
    const tenantA = await createTenant();
    const tenantB = await createTenant();
    const member = await createMember(tenantA, 'ADMIN');
    const foreignRole = await db.tenantRole.create({
      data: { tenant_id: tenantB, name: 'Foreign', permission_ids: [] },
    });
    const ownRole = await db.tenantRole.create({
      data: { tenant_id: tenantA, name: 'Own', permission_ids: [] },
    });

    await expect(
      db.tenantMemberRoleAssignment.create({
        data: {
          tenant_id: tenantA,
          member_id: member.id,
          role_id: foreignRole.id,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await expect(
      db.tenantMemberRoleAssignment.create({
        data: {
          tenant_id: tenantB,
          member_id: member.id,
          role_id: foreignRole.id,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await expect(
      db.tenantMemberRoleAssignment.create({
        data: { tenant_id: tenantA, member_id: member.id, role_id: ownRole.id },
      }),
    ).resolves.toMatchObject({ tenant_id: tenantA });
  });

  it('serializes authorization writers of one tenant while a tenant FK write does not wait', async () => {
    const tenantId = await createTenant();
    const otherTenantId = await createTenant();
    const order: string[] = [];
    let releaseFirst!: () => void;
    const firstMayCommit = new Promise<void>(
      (resolve) => (releaseFirst = resolve),
    );
    let firstHolds!: () => void;
    const firstHeld = new Promise<void>((resolve) => (firstHolds = resolve));

    const first = db.$transaction(async (tx) => {
      await acquireTenantAuthorizationLock(tx, tenantId);
      order.push('first-locked');
      firstHolds();
      await firstMayCommit;
      order.push('first-commit');
    });
    await firstHeld;
    const second = db.$transaction(async (tx) => {
      await acquireTenantAuthorizationLock(tx, tenantId);
      order.push('second-locked');
    });
    const otherTenant = db.$transaction((tx) =>
      acquireTenantAuthorizationLock(tx, otherTenantId),
    );

    // Ordinary tenant write (FK to the tenant row, as invoices and imports do) completes while the lock is held.
    await db.customer.create({
      data: { tenant_id: tenantId, first_name: 'Lock', last_name: 'Free' },
    });
    await otherTenant;
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(order).toEqual(['first-locked']);

    releaseFirst();
    await Promise.all([first, second]);
    expect(order).toEqual(['first-locked', 'first-commit', 'second-locked']);
  });

  it('releases the authorization lock on commit and on rollback', async () => {
    const tenantId = await createTenant();

    await db.$transaction(async (tx) => {
      await acquireTenantAuthorizationLock(tx, tenantId);
      expect(await lockIsFree(tenantId)).toBe(false);
    });
    expect(await lockIsFree(tenantId)).toBe(true);

    await expect(
      db.$transaction(async (tx) => {
        await acquireTenantAuthorizationLock(tx, tenantId);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await lockIsFree(tenantId)).toBe(true);
  });
});
