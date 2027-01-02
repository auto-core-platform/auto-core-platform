import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { DashboardRealtimeService } from '../src/dashboard-realtime/dashboard-realtime.service.js';
import { syncActivatedMemberShadow } from '../src/permissions/shadow-roles.js';
import { ensureSystemRoles } from '../src/permissions/system-roles.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { TenantMemberService } from '../src/tenant-member/tenant-member.service.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';
import { grantDemoSignIn } from './helpers/demo-sign-in-grant.js';
import { createE2eApp, createE2eTenant } from './helpers/e2e-suite.js';
import { dropMemberRoleMirror } from './support/e2e-member-role-mirror.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  withoutTenantContext,
} from './tenant-test-utils.js';

jest.setTimeout(120000);

type Person = { id: string; userId: string; uid: string; bearer: string };
type Held = { roleId: string; siteId?: string; expectedRoleVersion?: number };

/** AUT-870 / ADR-0034 §3, §4, §8: custom role CRUD, archive and the role set of a member. */
describe('tenant roles (AUT-870 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let admin: string;
  let siteId: string;
  let adminRoleId: string;
  let salesRoleId: string;
  let accountingRoleId: string;
  let techRoleId: string;
  let claimsEvents: jest.SpyInstance;

  const api = () => request(app.getHttpServer());
  const as = (bearer: string, req: request.Test) =>
    req.set('Authorization', bearer);

  async function member(
    role: 'OWNER' | 'ADMIN' | 'SALES' | 'TECH' | 'DEMO' | 'ACCOUNTING',
    inTenant = tenantId,
  ): Promise<Person> {
    const uid = `aut870-${randomUUID()}`;
    const email = `${uid}@example.com`;
    const user = await withoutTenantContext(basePrisma).user.create({
      data: {
        firebaseUid: uid,
        email,
        active_tenant_id: inTenant,
        memberships: {
          create: {
            tenant_id: inTenant,
            role,
            demo_access_expires_at:
              role === 'DEMO' ? new Date(Date.now() + 3_600_000) : null,
          },
        },
      },
      select: { id: true, memberships: { select: { id: true } } },
    });
    await createTenantAwarePrisma(basePrisma, inTenant).$transaction((tx) =>
      syncActivatedMemberShadow(tx, inTenant, user.id),
    );
    const token = createTestAuthToken(app.get(AuthService), {
      tenantId: inTenant,
      firebaseUid: uid,
      email,
      role,
    });
    return {
      id: user.memberships[0].id,
      userId: user.id,
      uid,
      bearer: `Bearer ${token}`,
    };
  }

  const memberRow = (person: Person) =>
    prisma.tenantMember.findFirstOrThrow({ where: { id: person.id } });

  async function createRole(permissionIds: string[], bearer = admin) {
    const response = await as(bearer, api().post('/api/tenant-roles'))
      .send({ name: `Role ${randomUUID()}`, permissionIds })
      .expect(201);
    return response.body as { id: string; version: number; name: string };
  }

  const roleVersion = async (id: string) =>
    (await prisma.tenantRole.findFirstOrThrow({ where: { id } })).version;

  /** Replaces the member's roles with the current versions. */
  async function assign(person: Person, roles: Held[], bearer = admin) {
    const assignments = await Promise.all(
      roles.map(async ({ roleId, siteId: at, expectedRoleVersion }) => ({
        roleId,
        siteId: at,
        expectedRoleVersion: expectedRoleVersion ?? (await roleVersion(roleId)),
      })),
    );
    const { authorization_version } = await memberRow(person);
    return as(bearer, api().put(`/api/tenant-members/${person.id}/roles`)).send(
      { expectedMemberVersion: authorization_version, assignments },
    );
  }

  const audits = (entityType: string, entityId: string) =>
    prisma.auditLog.findMany({
      where: { entity_type: entityType, entity_id: entityId },
      orderBy: { occurred_at: 'asc' },
    });

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    const tenant = await createE2eTenant(app, basePrisma, 'aut870');
    ({ tenantId, prisma } = tenant);
    admin = `Bearer ${tenant.authToken}`;
    // The mirror trigger would re-add a system role when the API writes the display column.
    await dropMemberRoleMirror();
    siteId = (await prisma.site.findFirstOrThrow()).id;
    const roles = await prisma.$transaction((tx) =>
      ensureSystemRoles(tx, tenantId),
    );
    adminRoleId = roles.get('ADMIN')!;
    salesRoleId = roles.get('SALES')!;
    accountingRoleId = roles.get('ACCOUNTING')!;
    techRoleId = roles.get('TECH')!;
    // No Firebase in tests: claim sync and token revocation of the member writers.
    const members: { getFirebaseAuth: () => unknown } = app.get<{
      getFirebaseAuth: () => unknown;
    }>(TenantMemberService);
    jest.spyOn(members, 'getFirebaseAuth').mockReturnValue({
      getUser: () => Promise.resolve({ customClaims: {} }),
      setCustomUserClaims: () => Promise.resolve(),
      revokeRefreshTokens: () => Promise.resolve(),
    });
    claimsEvents = jest.spyOn(
      app.get(DashboardRealtimeService),
      'emitClaimsUpdated',
    );
  });

  beforeEach(() => claimsEvents.mockClear());

  afterAll(async () => {
    await teardownTestApp(app);
  });

  it('WHEN an ADMIN assigns a receipt-only role THEN the member receives stock but cannot adjust or invoice', async () => {
    const clerk = await member('SALES');
    const role = await createRole(['stock.read', 'stock.receive']);
    expect((await assign(clerk, [{ roleId: role.id }])).status).toBe(200);
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `AUT870-${randomUUID()}`,
        name: 'Filter',
        cost_price: 5,
        retail_price: 9,
      },
    });
    const bin = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: `B-${randomUUID().slice(0, 8)}`,
        name: 'Bin',
        type: 'bin',
      },
    });
    await prisma.siteMembership.create({
      data: { tenant_id: tenantId, user_id: clerk.userId, site_id: siteId },
    });
    await withoutTenantContext(basePrisma).user.update({
      where: { id: clerk.userId },
      data: { active_site_id: siteId },
    });

    await as(clerk.bearer, api().post(`/api/inventory/${item.id}/receive`))
      .send({ locationId: bin.id, quantity: 2 })
      .then((r) => expect([r.status, r.body]).toEqual([204, {}]));
    await as(clerk.bearer, api().post(`/api/inventory/${item.id}/adjust`))
      .send({ locationId: bin.id, newQuantity: 1, reason: 'count' })
      .expect(403);
    await as(clerk.bearer, api().get('/api/sales/invoices')).expect(403);
    await as(
      clerk.bearer,
      api().patch(`/api/invoices/${randomUUID()}/issue`),
    ).expect(403);
  });

  it('WHEN an ADMIN grants a permission they do not hold THEN 403 and nothing is written', async () => {
    const name = `Escalation ${randomUUID()}`;
    const auditCount = await prisma.auditLog.count();
    const response = await as(admin, api().post('/api/tenant-roles'))
      .send({ name, permissionIds: ['stock.read', 'mechanic.queue.read'] })
      .expect(403);
    expect(response.body.code).toBe('TENANT_ROLE_PERMISSION_NOT_HELD');
    // AUT-4919: the missing right is named, also behind the production error filter.
    expect(response.body.missingPermissionIds).toEqual(['mechanic.queue.read']);
    expect(await prisma.tenantRole.count({ where: { name } })).toBe(0);
    expect(await prisma.auditLog.count()).toBe(auditCount);

    // The protected TECH role holds mechanic rights an ADMIN does not have.
    const target = await member('SALES');
    const before = await memberRow(target);
    const refused = await assign(target, [{ roleId: techRoleId }]);
    expect(refused.body.code).toBe('TENANT_ROLE_PERMISSION_NOT_HELD');
    expect(await memberRow(target)).toEqual(before);
    expect(claimsEvents).not.toHaveBeenCalled();
  });

  it('WHEN two editors save the same role with the same version THEN one succeeds and one gets 409', async () => {
    const role = await createRole(['stock.read']);
    const save = (permissionIds: string[]) =>
      as(admin, api().patch(`/api/tenant-roles/${role.id}`)).send({
        expectedVersion: role.version,
        permissionIds,
      });
    const results = await Promise.all([
      save(['stock.read', 'stock.receive']),
      save(['stock.read', 'stock.adjust']),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)!.body.code).toBe(
      'TENANT_ROLE_VERSION_CONFLICT',
    );
    expect(await roleVersion(role.id)).toBe(role.version + 1);
    // One create and one update.
    expect(await audits('TenantRole', role.id)).toHaveLength(2);
  });

  it('WHEN the last owner would lose OWNER access THEN the write is refused', async () => {
    const owner = await member('OWNER');
    const byAdmin = await assign(owner, [{ roleId: salesRoleId }]);
    expect(byAdmin.status).toBe(403);
    expect(byAdmin.body.code).toBe('TENANT_MEMBER_OWNER_ONLY');
    const bySelf = await assign(owner, [], owner.bearer);
    expect(bySelf.body.code).toBe('TENANT_MEMBER_SELF_CHANGE_FORBIDDEN');
    const legacy = await as(
      admin,
      api().patch(`/api/tenant-members/${owner.id}`),
    )
      .send({ role: 'ADMIN' })
      .expect(403);
    expect(legacy.body.code).toBe('TENANT_MEMBER_OWNER_ONLY');
    expect((await memberRow(owner)).is_owner).toBe(true);

    // The flag is not part of the role set: an owner keeps administration with no assignment.
    const second = await member('OWNER');
    await assign(owner, [{ roleId: salesRoleId }], second.bearer);
    const cleared = await assign(owner, [], second.bearer);
    expect(cleared.status).toBe(200);
    await as(owner.bearer, api().get('/api/tenant-roles')).expect(200);
  });

  it('WHEN an assigned role is archived THEN refused; after unassigning it succeeds and history resolves it', async () => {
    const holder = await member('SALES');
    const role = await createRole(['stock.read']);
    await assign(holder, [{ roleId: role.id }]);
    const archive = async () =>
      as(admin, api().post(`/api/tenant-roles/${role.id}/archive`)).send({
        expectedVersion: await roleVersion(role.id),
      });

    const refused = await archive();
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({
      code: 'TENANT_ROLE_IN_USE',
      memberCount: '1',
    });

    await assign(holder, []);
    const archived = await archive();
    expect(archived.status).toBe(200);
    expect(archived.body.isActive).toBe(false);

    const again = await assign(holder, [{ roleId: role.id }]);
    expect(again.body.code).toBe('TENANT_ROLE_ARCHIVED');
    const edit = await as(admin, api().patch(`/api/tenant-roles/${role.id}`))
      .send({ expectedVersion: archived.body.version, name: 'Again' })
      .expect(409);
    expect(edit.body.code).toBe('TENANT_ROLE_ARCHIVED');

    const history = await audits('TenantMemberRoleAssignment', holder.id);
    expect(history).toHaveLength(2);
    expect(JSON.stringify(history[0].after)).toContain(role.id);
    expect(
      await prisma.tenantRole.findFirst({ where: { id: role.id } }),
    ).toMatchObject({ name: role.name, is_active: false });
  });

  it('keeps custom roles when a legacy update does not set a role', async () => {
    const person = await member('SALES');
    const role = await createRole(['stock.read']);
    await assign(person, [{ roleId: salesRoleId }, { roleId: role.id }]);

    await as(admin, api().patch(`/api/tenant-members/${person.id}`))
      .send({ canCollectPayment: true })
      .then((r) =>
        expect([r.status, r.body]).toEqual([200, expect.anything()]),
      );
    await as(admin, api().patch(`/api/tenant-members/${person.id}`))
      .send({ isActive: false })
      .expect(200);

    const held = await as(
      admin,
      api().get(`/api/tenant-members/${person.id}/roles`),
    ).expect(200);
    expect(
      held.body.assignments.map((a: { roleId: string }) => a.roleId).sort(),
    ).toEqual([salesRoleId, role.id].sort());
    expect((await memberRow(person)).can_collect_payment).toBe(true);
  });

  it('refuses stale versions and replays without restoring a removed role', async () => {
    const person = await member('SALES');
    const role = await createRole(['stock.read']);
    const { authorization_version } = await memberRow(person);
    const body = {
      expectedMemberVersion: authorization_version,
      assignments: [{ roleId: role.id, expectedRoleVersion: role.version }],
    };
    const put = () =>
      as(admin, api().put(`/api/tenant-members/${person.id}/roles`)).send(body);

    await put().expect(200);
    await assign(person, []);
    const replay = await put().expect(409);
    expect(replay.body.code).toBe('TENANT_MEMBER_ROLES_CONFLICT');
    expect(
      await prisma.tenantMemberRoleAssignment.count({
        where: { member_id: person.id },
      }),
    ).toBe(0);

    const stale = await assign(person, [
      { roleId: role.id, expectedRoleVersion: role.version + 1 },
    ]);
    expect(stale.body.code).toBe('TENANT_ROLE_VERSION_CONFLICT');
  });

  it('notifies and fences every holder of a shared role that changes', async () => {
    const first = await member('SALES');
    const second = await member('SALES');
    const role = await createRole(['stock.read']);
    await assign(first, [{ roleId: role.id }]);
    await assign(second, [{ roleId: role.id }]);
    const epoch = (await memberRow(second)).scope_epoch;
    claimsEvents.mockClear();

    const updated = await as(admin, api().patch(`/api/tenant-roles/${role.id}`))
      .send({
        expectedVersion: role.version,
        permissionIds: ['stock.read', 'stock.receive'],
      })
      .expect(200);

    expect(updated.body.memberCount).toBe(2);
    expect(claimsEvents.mock.calls.map(([uid]) => uid).sort()).toEqual(
      [first.uid, second.uid].sort(),
    );
    expect((await memberRow(second)).scope_epoch).toBeGreaterThan(epoch);
  });

  it('lets only one of two admins who demote each other at once succeed', async () => {
    const left = await member('ADMIN');
    const right = await member('ADMIN');
    const results = await Promise.all([
      assign(right, [{ roleId: salesRoleId }], left.bearer),
      assign(left, [{ roleId: salesRoleId }], right.bearer),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(
      await prisma.tenantMemberRoleAssignment.count({
        where: {
          role_id: adminRoleId,
          member_id: { in: [left.id, right.id] },
        },
      }),
    ).toBe(1);
  });

  it('takes and returns a site, and refuses a member whose system roles are all site-bound', async () => {
    const person = await member('SALES');
    const role = await createRole(['invoice.draft.edit']);
    const refused = await assign(person, [{ roleId: role.id, siteId }]);
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('TENANT_MEMBER_ROLES_SITE_ONLY');

    const saved = await assign(person, [
      { roleId: salesRoleId },
      { roleId: role.id, siteId },
    ]);
    expect(saved.status).toBe(200);
    expect(
      saved.body.assignments.map((a: { siteId: string | null }) => a.siteId),
    ).toEqual(expect.arrayContaining([null, siteId]));

    const unknown = await assign(person, [
      { roleId: salesRoleId },
      { roleId: role.id, siteId: randomUUID() },
    ]);
    expect(unknown.status).toBe(404);
  });

  it("names who holds a role and previews a member's rights without writing (AUT-871)", async () => {
    const holder = await member('SALES');
    const role = await createRole(['stock.read', 'purchase.order.receive']);
    expect((await assign(holder, [{ roleId: role.id }])).status).toBe(200);

    const holders = await as(
      admin,
      api().get(`/api/tenant-roles/${role.id}/members`),
    ).expect(200);
    expect(holders.body.data).toEqual([
      expect.objectContaining({ memberId: holder.id, isActive: true }),
    ]);

    const listed = await as(
      admin,
      api().get('/api/tenant-members?limit=100'),
    ).expect(200);
    expect(
      listed.body.data.find((row: { id: string }) => row.id === holder.id)
        .assignedRoles,
    ).toEqual([{ name: role.name, systemKey: null }]);

    const before = await memberRow(holder);
    const preview = (assignments: object[], bearer = admin) =>
      as(
        bearer,
        api().post(`/api/tenant-members/${holder.id}/roles/preview`),
      ).send({ assignments });
    const result = await preview([
      { roleId: salesRoleId },
      { roleId: role.id, siteId },
    ]).expect(200);
    expect(result.body.before).toEqual({
      permissionIds: ['purchase.order.receive', 'stock.read'],
      sites: [],
    });
    expect(result.body.after.permissionIds).toContain('invoice.issue');
    // The site-bound role adds only what is not held everywhere and works on a site's documents.
    expect(result.body.after.sites).toEqual([
      { siteId, permissionIds: expect.any(Array) },
    ]);
    expect((await memberRow(holder)).authorization_version).toBe(
      before.authorization_version,
    );
    await preview([{ roleId: randomUUID() }]).expect(404);

    // Role matrix and tenant limits: only a role manager, only inside the own tenant.
    for (const person of [await member('SALES'), await member('TECH')]) {
      await as(
        person.bearer,
        api().get(`/api/tenant-roles/${role.id}/members`),
      ).expect(403);
      await preview([], person.bearer).expect(403);
    }
    const other = await createE2eTenant(app, basePrisma, 'aut871-other');
    const otherAdmin = (await member('ADMIN', other.tenantId)).bearer;
    await as(
      otherAdmin,
      api().get(`/api/tenant-roles/${role.id}/members`),
    ).expect(404);
    await preview([], otherAdmin).expect(404);
  });

  it('replaces custom roles with the role already shown, and keeps a grant of a site role (AUT-871)', async () => {
    const holder = await member('SALES');
    const role = await createRole(['stock.read']);
    expect((await assign(holder, [{ roleId: role.id }])).status).toBe(200);
    const patch = (body: object, bearer = admin) =>
      as(bearer, api().patch(`/api/tenant-members/${holder.id}`)).send(body);
    const assigned = async () =>
      (
        await as(
          admin,
          api().get(`/api/tenant-members/${holder.id}/roles`),
        ).expect(200)
      ).body.assignments.map((a: { systemKey: string | null }) => a.systemKey);

    // The custom-only member is stored as TECH: without the flag that is no change.
    await patch({ role: 'TECH' }).expect(200);
    expect(await assigned()).toEqual([null]);
    await patch({ role: 'TECH', replaceRoles: true }).expect(200);
    expect(await assigned()).toEqual(['TECH']);

    expect(
      (
        await assign(holder, [
          { roleId: accountingRoleId },
          { roleId: salesRoleId, siteId },
        ])
      ).status,
    ).toBe(200);
    await patch({ canCollectPayment: true }).expect(200);
    expect((await memberRow(holder)).can_collect_payment).toBe(true);

    // Nobody drops their own further roles this way.
    const self = await member('ADMIN');
    await as(self.bearer, api().patch(`/api/tenant-members/${self.id}`))
      .send({ role: 'ADMIN', replaceRoles: true })
      .expect(403);
  });

  it('protects system roles and keeps other tenants out', async () => {
    const list = await as(admin, api().get('/api/tenant-roles')).expect(200);
    expect(list.body.meta.total).toBeGreaterThanOrEqual(4);
    const system = list.body.data.find(
      (role: { systemKey: string }) => role.systemKey === 'ADMIN',
    );
    expect(system.permissionIds).toContain('role.manage');
    for (const send of [
      () =>
        api()
          .patch(`/api/tenant-roles/${adminRoleId}`)
          .send({ expectedVersion: system.version, name: 'Mine' }),
      () =>
        api()
          .post(`/api/tenant-roles/${adminRoleId}/archive`)
          .send({ expectedVersion: system.version }),
    ]) {
      const response = await as(admin, send()).expect(403);
      expect(response.body.code).toBe('TENANT_ROLE_PROTECTED');
    }

    const other = await createE2eTenant(app, basePrisma, 'aut870-other');
    const otherAdmin = (await member('ADMIN', other.tenantId)).bearer;
    const foreignRole = await createRole(['stock.read'], otherAdmin);
    const foreignMember = await member('SALES', other.tenantId);
    const own = await member('SALES');
    expect(
      (await assign(own, [{ roleId: foreignRole.id, expectedRoleVersion: 1 }]))
        .status,
    ).toBe(404);
    await as(
      admin,
      api().get(`/api/tenant-members/${foreignMember.id}/roles`),
    ).expect(404);
    await as(admin, api().patch(`/api/tenant-roles/${foreignRole.id}`))
      .send({ expectedVersion: 1, name: 'Taken over' })
      .expect(404);
  });

  it('counts the anti-escalation check per site', async () => {
    const actor = await member('ADMIN');
    const main = await prisma.site.findFirstOrThrow({ where: { id: siteId } });
    const second = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: main.legal_entity_id,
        code: `S${randomUUID().slice(0, 6)}`,
        name: 'Second',
      },
    });
    // A right the ADMIN system role does not have, held by the actor at the first site only.
    const extra = await prisma.tenantRole.create({
      data: {
        tenant_id: tenantId,
        name: `Extra ${randomUUID()}`,
        permission_ids: ['mechanic.queue.read'],
      },
    });
    await prisma.siteMembership.create({
      data: { tenant_id: tenantId, user_id: actor.userId, site_id: siteId },
    });
    await prisma.tenantMemberRoleAssignment.create({
      data: {
        tenant_id: tenantId,
        member_id: actor.id,
        role_id: extra.id,
        site_id: siteId,
      },
    });
    const target = await member('SALES');
    const grant = (at?: string) =>
      assign(
        target,
        [{ roleId: salesRoleId }, { roleId: extra.id, siteId: at }],
        actor.bearer,
      );

    for (const at of [second.id, undefined]) {
      const refused = await grant(at);
      expect(refused.body.code).toBe('TENANT_ROLE_PERMISSION_NOT_HELD');
    }
    expect((await grant(siteId)).status).toBe(200);
  });

  it('notifies on a changed role set only, and the next request uses the new access', async () => {
    const person = await member('SALES');
    const role = await createRole(['role.manage']);
    claimsEvents.mockClear();

    await assign(person, [{ roleId: adminRoleId }]);
    expect(claimsEvents.mock.calls).toEqual([[person.uid]]);
    await as(person.bearer, api().get('/api/tenant-roles')).expect(200);

    claimsEvents.mockClear();
    await assign(person, [{ roleId: adminRoleId }]);
    expect(claimsEvents).not.toHaveBeenCalled();

    await assign(person, [{ roleId: role.id }]);
    expect(claimsEvents.mock.calls).toEqual([[person.uid]]);
    await as(person.bearer, api().get('/api/tenant-roles')).expect(403);
  });

  it('writes actor, before, after and versions to the history', async () => {
    // The audit actor is the signed-in principal.
    const actorId = `e2e-user-${tenantId}`;
    const person = await member('SALES');
    const role = await createRole(['stock.read']);
    await as(admin, api().patch(`/api/tenant-roles/${role.id}`))
      .send({ expectedVersion: 1, permissionIds: ['stock.receive'] })
      .expect(200);
    await as(admin, api().post(`/api/tenant-roles/${role.id}/archive`))
      .send({ expectedVersion: 2 })
      .expect(200);
    await assign(person, []);

    const [, edited, archived] = await audits('TenantRole', role.id);
    expect(edited).toMatchObject({
      actor_user_id: actorId,
      before: { version: 1, permission_ids: ['stock.read'] },
      after: { version: 2, permission_ids: ['stock.receive'] },
    });
    expect(archived).toMatchObject({
      actor_user_id: actorId,
      before: { is_active: true },
      after: { is_active: false, version: 3 },
    });
    const [replaced] = await audits('TenantMemberRoleAssignment', person.id);
    expect(replaced).toMatchObject({
      actor_user_id: actorId,
      before: { assignments: [{ role_id: salesRoleId }] },
      after: { assignments: [] },
    });
  });

  it('keeps the role set when the old update repeats the shown role', async () => {
    const owner = await member('OWNER');
    const other = await member('OWNER');
    const role = await createRole(['stock.read']);
    await assign(owner, [{ roleId: role.id }], other.bearer);
    const before = await memberRow(owner);

    await as(admin, api().patch(`/api/tenant-members/${owner.id}`))
      .send({ role: 'OWNER' })
      .expect(200);

    expect(
      await prisma.tenantMemberRoleAssignment.count({
        where: { member_id: owner.id },
      }),
    ).toBe(1);
    expect((await memberRow(owner)).authorization_version).toBe(
      before.authorization_version,
    );

    // A member with a custom role only is shown as TECH.
    const custom = await member('SALES');
    await assign(custom, [{ roleId: role.id }]);
    await as(admin, api().patch(`/api/tenant-members/${custom.id}`))
      .send({ role: 'TECH' })
      .expect(200);
    const held = await as(
      admin,
      api().get(`/api/tenant-members/${custom.id}/roles`),
    ).expect(200);
    expect(held.body.assignments).toMatchObject([{ roleId: role.id }]);
  });

  it('records the removed custom roles when the old update sets another role', async () => {
    const person = await member('SALES');
    const role = await createRole(['stock.read']);
    await assign(person, [{ roleId: salesRoleId }, { roleId: role.id }]);

    await as(admin, api().patch(`/api/tenant-members/${person.id}`))
      .send({ role: 'ACCOUNTING' })
      .expect(200);

    const history = await audits('TenantMemberRoleAssignment', person.id);
    expect(JSON.stringify(history.at(-1)!.before)).toContain(role.id);
    expect(JSON.stringify(history.at(-1)!.after)).not.toContain(role.id);
  });

  it('grants payment and dunning rights by the held role, not the strongest one', async () => {
    const person = await member('SALES');
    const accounting = (
      await prisma.tenantRole.findFirstOrThrow({
        where: { system_key: 'ACCOUNTING' },
      })
    ).id;
    await assign(person, [{ roleId: salesRoleId }, { roleId: accounting }]);

    await as(admin, api().patch(`/api/tenant-members/${person.id}`))
      .send({ canApproveDunning: true, canCollectPayment: true })
      .expect(200);

    expect(await memberRow(person)).toMatchObject({
      can_approve_dunning: true,
      can_collect_payment: true,
    });
  });

  it('pages the role list, hides archived roles and counts a member once', async () => {
    const person = await member('SALES');
    const role = await createRole(['invoice.draft.edit']);
    await assign(person, [
      { roleId: salesRoleId },
      { roleId: role.id },
      { roleId: role.id, siteId },
    ]);
    const gone = await createRole([]);
    await as(admin, api().post(`/api/tenant-roles/${gone.id}/archive`))
      .send({ expectedVersion: 1 })
      .expect(200);
    const list = async (query: string) =>
      (await as(admin, api().get(`/api/tenant-roles?${query}`)).expect(200))
        .body as {
        data: { id: string; memberCount: number }[];
        meta: { total: number };
      };

    const active = await list('limit=100');
    const all = await list('limit=100&includeArchived=true');
    expect(active.data.map((r) => r.id)).not.toContain(gone.id);
    expect(all.data.map((r) => r.id)).toContain(gone.id);
    expect(active.data.find((r) => r.id === role.id)!.memberCount).toBe(1);
    const second = await list('limit=1&page=2');
    expect(second.data.map((r) => r.id)).toEqual([active.data[1].id]);
    expect(second.meta.total).toBe(active.meta.total);
  });

  it('treats % and _ in a role name as plain characters', async () => {
    const stem = randomUUID();
    const create = (name: string) =>
      as(admin, api().post('/api/tenant-roles')).send({
        name,
        permissionIds: [],
      });
    await create(`${stem}1`).expect(201);
    await create(`${stem}_`).expect(201);
    await create(`${stem.toUpperCase()}_`).expect(409);
  });

  it('separates purchase receiving and invoice drafting from ordering and issuing', async () => {
    const person = await member('SALES');
    const role = await createRole([
      'purchase.order.read',
      'purchase.order.receive',
      'invoice.draft.edit',
    ]);
    expect((await assign(person, [{ roleId: role.id }])).status).toBe(200);

    // The order list is scoped to the active site of the session.
    await prisma.siteMembership.create({
      data: { tenant_id: tenantId, user_id: person.userId, site_id: siteId },
    });
    await as(person.bearer, api().patch('/api/me/active-site'))
      .send({ siteId })
      .expect(200);
    await as(person.bearer, api().get('/api/purchase-orders')).expect(200);

    await as(person.bearer, api().post('/api/purchase-orders'))
      .send({})
      .expect(403);
    await as(
      person.bearer,
      api().patch(`/api/invoices/${randomUUID()}/issue`),
    ).expect(403);
  });

  it.each([
    'SALES',
    'TECH',
    'DEMO',
    'DEMO+ADMIN',
    'ACCOUNTING',
    'empty',
    'custom',
  ] as const)('answers 403 on every role endpoint for %s', async (kind) => {
    const person = await member(
      kind === 'empty' || kind === 'custom'
        ? 'SALES'
        : kind === 'DEMO+ADMIN'
          ? 'DEMO'
          : kind,
    );
    // The demo mask only blocks changes: the reads need the service's own DEMO refusal.
    if (kind === 'DEMO+ADMIN') {
      expect((await assign(person, [{ roleId: adminRoleId }])).status).toBe(
        200,
      );
    }
    if (kind === 'empty') expect((await assign(person, [])).status).toBe(200);
    if (kind.startsWith('DEMO')) {
      // Without a sign-in grant a DEMO session is already refused at authentication.
      await grantDemoSignIn(app.get(SystemPrismaService), prisma, person.uid);
    }
    if (kind === 'custom') {
      // The permissions without OWNER or the protected ADMIN role are not enough.
      const role = await createRole(['role.manage', 'member.roles.manage']);
      expect((await assign(person, [{ roleId: role.id }])).status).toBe(200);
    }
    const id = randomUUID();
    const requests = [
      () => api().get('/api/tenant-roles/templates'),
      () => api().get('/api/tenant-roles'),
      () =>
        api().post('/api/tenant-roles').send({ name: 'No', permissionIds: [] }),
      () =>
        api()
          .patch(`/api/tenant-roles/${id}`)
          .send({ expectedVersion: 1, name: 'No' }),
      () =>
        api()
          .post(`/api/tenant-roles/${id}/archive`)
          .send({ expectedVersion: 1 }),
      () => api().get(`/api/tenant-members/${person.id}/roles`),
      () =>
        api()
          .put(`/api/tenant-members/${person.id}/roles`)
          .send({ expectedMemberVersion: 0, assignments: [] }),
    ];
    for (const send of requests) {
      const response = await as(person.bearer, send());
      expect([response.status, response.body]).toMatchObject([403, {}]);
    }
  });
});
