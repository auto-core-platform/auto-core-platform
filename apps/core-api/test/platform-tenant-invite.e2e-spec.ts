import { jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { UserRecord } from 'firebase-admin/auth';
import { TenantMemberRole } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { getFirebaseAdminAuth } from '../src/auth/firebase-admin.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestUsers,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestPlatformAdmin,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import { cleanupE2eTenantGraph, teardownTestApp } from './test-lifecycle.js';

describe('platform tenant first-admin invite (AUT-1502)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let target: TestTenantResult;
  let platformAdmin: Awaited<ReturnType<typeof createTestPlatformAdmin>>;
  const invitedUserIds: string[] = [];

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  beforeEach(async () => {
    target = await createTestTenant(prisma, 'platform-invite');
    platformAdmin = await createTestPlatformAdmin(prisma);
  });

  afterEach(async () => {
    await cleanupTestUsers(prisma, [platformAdmin.userId]);
    await cleanupE2eTenantGraph(prisma, target.tenantId);
    await prisma.user.deleteMany({
      where: { id: { in: invitedUserIds.splice(0) } },
    });
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const platformToken = () =>
    authService.createTestToken({
      sub: platformAdmin.firebaseUid,
      email: platformAdmin.email,
      platformRole: 'SUPER_ADMIN',
    });

  async function listedMemberCount(): Promise<number> {
    return (await listedTenant())?.memberCount ?? -1;
  }

  async function listedTenant() {
    const { slug } = await prisma.tenant.findFirstOrThrow({
      where: { id: target.tenantId },
      select: { slug: true },
    });
    const list = await request(app.getHttpServer())
      .get('/api/platform/tenants')
      .query({ search: slug, includeInactive: true })
      .set('Authorization', `Bearer ${platformToken()}`)
      .expect(200);
    return (
      list.body.data as {
        id: string;
        memberCount: number;
        hasOwner: boolean;
      }[]
    ).find((tenant) => tenant.id === target.tenantId);
  }

  function stubNewFirebaseUser(email: string) {
    const firebaseAuth = getFirebaseAdminAuth();
    jest
      .spyOn(firebaseAuth, 'getUserByEmail')
      .mockRejectedValue({ code: 'auth/user-not-found' });
    jest.spyOn(firebaseAuth, 'createUser').mockResolvedValue({
      uid: `platform-invite-uid-${Date.now()}`,
      email,
      emailVerified: true,
    } as UserRecord);
  }

  it('invites a first admin into a tenant the super admin is not a member of', async () => {
    const email = `platform-invite-${Date.now()}@example.com`;
    stubNewFirebaseUser(email);
    const countBefore = await listedMemberCount();

    const response = await request(app.getHttpServer())
      .post(`/api/platform/tenants/${target.tenantId}/members/invite`)
      .set('Authorization', `Bearer ${platformToken()}`)
      .send({ email, role: TenantMemberRole.ADMIN })
      .expect(201);
    invitedUserIds.push(response.body.userId as string);

    const membership = await createTenantAwarePrisma(
      prisma,
      target.tenantId,
    ).tenantMember.findFirstOrThrow({
      where: { user_id: response.body.userId as string },
    });
    expect(membership.tenant_id).toBe(target.tenantId);
    expect(membership.role).toBe(TenantMemberRole.ADMIN);

    expect(await listedMemberCount()).toBe(countBefore + 1);
  });

  it('makes the invited person owner of that tenant only and reports the owner', async () => {
    const email = `platform-owner-${Date.now()}@example.com`;
    stubNewFirebaseUser(email);
    const members = createTenantAwarePrisma(
      prisma,
      target.tenantId,
    ).tenantMember;
    await members.updateMany({
      where: { role: TenantMemberRole.OWNER },
      data: { role: TenantMemberRole.ADMIN },
    });
    expect((await listedTenant())?.hasOwner).toBe(false);

    const response = await request(app.getHttpServer())
      .post(`/api/platform/tenants/${target.tenantId}/members/invite`)
      .set('Authorization', `Bearer ${platformToken()}`)
      .send({ email, role: TenantMemberRole.OWNER })
      .expect(201);
    invitedUserIds.push(response.body.userId as string);

    // The system client is not tenant scoped, so a membership elsewhere would show up.
    const memberships = await app
      .get(SystemPrismaService)
      .tenantMember.findMany({
        where: { user_id: response.body.userId as string },
      });
    expect(memberships).toEqual([
      expect.objectContaining({
        tenant_id: target.tenantId,
        role: TenantMemberRole.OWNER,
      }),
    ]);
    expect((await listedTenant())?.hasOwner).toBe(true);
  });

  it('rejects a tenant admin inviting an owner through the platform route with 403', async () => {
    await request(app.getHttpServer())
      .post(`/api/platform/tenants/${target.tenantId}/members/invite`)
      .set(
        'Authorization',
        `Bearer ${createTestAuthToken(authService, target)}`,
      )
      .send({ email: 'nobody@example.com', role: TenantMemberRole.OWNER })
      .expect(403);
  });

  // AUT-3222: the seeded member of `target` is the person invited again.
  async function seedExisting(role: TenantMemberRole, isActive: boolean) {
    const members = createTenantAwarePrisma(
      prisma,
      target.tenantId,
    ).tenantMember;
    const { id } = await members.findFirstOrThrow({
      where: { user: { email: target.email } },
    });
    await members.update({
      where: { id },
      data: { role, is_active: isActive },
    });
    const read = () => members.findFirstOrThrow({ where: { id } });
    return { id, read };
  }

  const platformPost = (path: string) =>
    request(app.getHttpServer())
      .post(`/api/platform/tenants/${target.tenantId}/members/${path}`)
      .set('Authorization', `Bearer ${platformToken()}`);

  it('keeps the only owner an owner when invited again as admin', async () => {
    const existing = await seedExisting(TenantMemberRole.OWNER, true);

    const response = await platformPost('invite')
      .send({ email: target.email, role: TenantMemberRole.ADMIN })
      .expect(409);

    expect(response.body).toMatchObject({
      code: 'TENANT_MEMBER_ALREADY_EXISTS',
      memberId: existing.id,
      role: TenantMemberRole.OWNER,
      isActive: 'true',
    });
    expect(await existing.read()).toMatchObject({
      role: TenantMemberRole.OWNER,
      is_active: true,
    });
  });

  it('keeps a deactivated member deactivated until the explicit reactivation, which keeps the role', async () => {
    const firebaseAuth = getFirebaseAdminAuth();
    jest.spyOn(firebaseAuth, 'revokeRefreshTokens').mockResolvedValue();
    const existing = await seedExisting(TenantMemberRole.OWNER, false);

    const conflict = await platformPost('invite')
      .send({ email: target.email, role: TenantMemberRole.ADMIN })
      .expect(409);
    expect(conflict.body.isActive).toBe('false');
    expect((await existing.read()).is_active).toBe(false);

    await platformPost(`${existing.id}/reactivate`).expect(201);
    expect(await existing.read()).toMatchObject({
      role: TenantMemberRole.OWNER,
      is_active: true,
    });
  });

  it('rejects resend and reactivate for a tenant admin with 403', async () => {
    const existing = await seedExisting(TenantMemberRole.ADMIN, true);
    for (const action of ['resend-invite', 'reactivate']) {
      await request(app.getHttpServer())
        .post(
          `/api/platform/tenants/${target.tenantId}/members/${existing.id}/${action}`,
        )
        .set(
          'Authorization',
          `Bearer ${createTestAuthToken(authService, target)}`,
        )
        .expect(403);
    }
  });

  it('does not reactivate a member through another tenant', async () => {
    const other = await createTestTenant(prisma, 'platform-invite-other');
    try {
      const foreign = await createTenantAwarePrisma(
        prisma,
        other.tenantId,
      ).tenantMember.findFirstOrThrow({
        where: { user: { email: other.email } },
      });
      await platformPost(`${foreign.id}/reactivate`).expect(400);
    } finally {
      await cleanupE2eTenantGraph(prisma, other.tenantId);
    }
  });

  it('lists the members of the target tenant for a super admin and rejects tenant admins with 403', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/platform/tenants/${target.tenantId}/members`)
      .set('Authorization', `Bearer ${platformToken()}`)
      .expect(200);
    expect(response.body.length).toBeGreaterThan(0);
    expect(
      (response.body as { email: string; role: string }[]).every(
        (member) => typeof member.email === 'string' && member.role,
      ),
    ).toBe(true);

    await request(app.getHttpServer())
      .get(`/api/platform/tenants/${target.tenantId}/members`)
      .set(
        'Authorization',
        `Bearer ${createTestAuthToken(authService, target)}`,
      )
      .expect(403);
  });

  it('rejects a tenant admin who is not a platform super admin with 403', async () => {
    await request(app.getHttpServer())
      .post(`/api/platform/tenants/${target.tenantId}/members/invite`)
      .set(
        'Authorization',
        `Bearer ${createTestAuthToken(authService, target)}`,
      )
      .send({ email: 'nobody@example.com', role: TenantMemberRole.ADMIN })
      .expect(403);
  });

  it('rejects a tenant admin on GET and POST /platform/tenants with 403', async () => {
    const token = createTestAuthToken(authService, target);
    await request(app.getHttpServer())
      .get('/api/platform/tenants')
      .set('Authorization', `Bearer ${token}`)
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/platform/tenants')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Nope', slug: `nope-${Date.now()}` })
      .expect(403);
  });

  it('reports onboarding per tenant from that tenant only', async () => {
    const empty = await prisma.tenant.create({
      data: {
        name: 'Onboarding empty',
        slug: `onboarding-empty-${Date.now()}`,
      },
    });
    try {
      const list = await request(app.getHttpServer())
        .get('/api/platform/tenants')
        .query({
          includeInactive: true,
          limit: 100,
          sortField: 'createdAt',
          sortDirection: 'desc',
        })
        .set('Authorization', `Bearer ${platformToken()}`)
        .expect(200);
      type Row = {
        id: string;
        onboarding: {
          steps: Record<string, boolean>;
          doneCount: number;
          totalCount: number;
        };
      };
      const rows = list.body.data as Row[];
      const seeded = rows.find((row) => row.id === target.tenantId);
      const bare = rows.find((row) => row.id === empty.id);
      expect(seeded?.onboarding.steps).toMatchObject({
        adminInvited: true,
        legalEntity: true,
        site: true,
        firstData: false,
      });
      expect(bare?.onboarding).toMatchObject({ doneCount: 0, totalCount: 5 });
    } finally {
      await cleanupE2eTenantGraph(prisma, empty.id);
    }
  });

  it('rejects roles other than OWNER and ADMIN with 400', async () => {
    await request(app.getHttpServer())
      .post(`/api/platform/tenants/${target.tenantId}/members/invite`)
      .set('Authorization', `Bearer ${platformToken()}`)
      .send({ email: 'nobody@example.com', role: TenantMemberRole.TECH })
      .expect(400);
  });

  it('answers PLATFORM_TENANT_NOT_FOUND for an unknown tenant', async () => {
    const response = await request(app.getHttpServer())
      .post(
        '/api/platform/tenants/00000000-0000-4000-8000-000000000000/members/invite',
      )
      .set('Authorization', `Bearer ${platformToken()}`)
      .send({ email: 'nobody@example.com', role: TenantMemberRole.ADMIN })
      .expect(404);
    expect(response.body.code).toBe('PLATFORM_TENANT_NOT_FOUND');
  });

  it('PATCH answers 404 for an invalid tenant id (AUT-2621)', async () => {
    await request(app.getHttpServer())
      .patch('/api/platform/tenants/kein-uuid')
      .set('Authorization', `Bearer ${platformToken()}`)
      .send({ name: 'x' })
      .expect(404);
  });

  it('PATCH answers PLATFORM_TENANT_NOT_FOUND for an unknown tenant', async () => {
    const response = await request(app.getHttpServer())
      .patch('/api/platform/tenants/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${platformToken()}`)
      .send({ name: 'x' })
      .expect(404);
    expect(response.body.code).toBe('PLATFORM_TENANT_NOT_FOUND');
    expect(JSON.stringify(response.body)).not.toContain('PRISMA_');
  });

  function resendPath(tenantId: string, memberId: string) {
    return `/api/platform/tenants/${tenantId}/members/${memberId}/resend-invite`;
  }

  async function inviteNewAdmin() {
    const email = `platform-resend-${Date.now()}@example.com`;
    stubNewFirebaseUser(email);
    const response = await request(app.getHttpServer())
      .post(`/api/platform/tenants/${target.tenantId}/members/invite`)
      .set('Authorization', `Bearer ${platformToken()}`)
      .send({ email, role: TenantMemberRole.ADMIN })
      .expect(201);
    invitedUserIds.push(response.body.userId as string);
    jest
      .spyOn(getFirebaseAdminAuth(), 'getUser')
      .mockResolvedValue({
        email,
        metadata: {},
        customClaims: {},
      } as UserRecord);
    return response.body as { id: string; emailSent: boolean };
  }

  it('resends an open invitation without changing the role (AUT-3223)', async () => {
    const member = await inviteNewAdmin();

    const response = await request(app.getHttpServer())
      .post(resendPath(target.tenantId, member.id))
      .set('Authorization', `Bearer ${platformToken()}`)
      .expect(201);

    expect(response.body).toMatchObject({
      id: member.id,
      role: TenantMemberRole.ADMIN,
      emailSent: false,
    });
    const stored = await createTenantAwarePrisma(
      prisma,
      target.tenantId,
    ).tenantMember.findFirstOrThrow({ where: { id: member.id } });
    expect(stored.role).toBe(TenantMemberRole.ADMIN);
  });

  it('refuses a platform resend to a tenant admin with 403 and across tenants', async () => {
    const member = await inviteNewAdmin();
    const other = await createTestTenant(prisma, 'platform-resend-other');
    try {
      await request(app.getHttpServer())
        .post(resendPath(target.tenantId, member.id))
        .set(
          'Authorization',
          `Bearer ${createTestAuthToken(authService, target)}`,
        )
        .expect(403);
      await request(app.getHttpServer())
        .post(resendPath(other.tenantId, member.id))
        .set('Authorization', `Bearer ${platformToken()}`)
        .expect(400);
    } finally {
      await cleanupE2eTenantGraph(prisma, other.tenantId);
    }
  });

  it('answers PLATFORM_TENANT_INACTIVE for an inactive tenant', async () => {
    await prisma.tenant.update({
      where: { id: target.tenantId },
      data: { is_active: false },
    });
    const response = await request(app.getHttpServer())
      .post(`/api/platform/tenants/${target.tenantId}/members/invite`)
      .set('Authorization', `Bearer ${platformToken()}`)
      .send({ email: 'nobody@example.com', role: TenantMemberRole.ADMIN })
      .expect(409);
    expect(response.body.code).toBe('PLATFORM_TENANT_INACTIVE');
  });
});

describe('invites with the ui-audit in-memory Firebase stub (AUT-2385)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let target: TestTenantResult;
  let platformAdmin: Awaited<ReturnType<typeof createTestPlatformAdmin>>;
  const invitedUserIds: string[] = [];

  beforeAll(async () => {
    process.env.FIREBASE_ADMIN_STUB = 'true';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  beforeEach(async () => {
    target = await createTestTenant(prisma, 'stub-invite');
    platformAdmin = await createTestPlatformAdmin(prisma);
  });

  afterEach(async () => {
    await cleanupTestUsers(prisma, [platformAdmin.userId]);
    await cleanupE2eTenantGraph(prisma, target.tenantId);
    await prisma.user.deleteMany({
      where: { id: { in: invitedUserIds.splice(0) } },
    });
  });

  afterAll(async () => {
    delete process.env.FIREBASE_ADMIN_STUB;
    await teardownTestApp(app, prisma);
  });

  it.each([
    {
      name: 'platform',
      invitePath: () =>
        `/api/platform/tenants/${target.tenantId}/members/invite`,
      listPath: () => `/api/platform/tenants/${target.tenantId}/members`,
      token: () =>
        authService.createTestToken({
          sub: platformAdmin.firebaseUid,
          email: platformAdmin.email,
          platformRole: 'SUPER_ADMIN',
        }),
      listed: (body: unknown) => body as { email: string }[],
      role: TenantMemberRole.ADMIN,
      expectedStatus: undefined,
    },
    {
      name: 'team',
      invitePath: () => '/api/tenant-members/invite',
      listPath: () => '/api/tenant-members',
      token: () => createTestAuthToken(authService, target),
      listed: (body: unknown) => (body as { data: { email: string }[] }).data,
      role: TenantMemberRole.SALES,
      expectedStatus: 'INVITED',
    },
  ])(
    'returns 201 for a $name invite without credentials and lists the new member',
    async ({ invitePath, listPath, token, listed, role, expectedStatus }) => {
      const email = `stub-invite-${Date.now()}@example.com`;

      const response = await request(app.getHttpServer())
        .post(invitePath())
        .set('Authorization', `Bearer ${token()}`)
        .send({ email, role })
        .expect(201);
      invitedUserIds.push(response.body.userId as string);

      const list = await request(app.getHttpServer())
        .get(listPath())
        .set('Authorization', `Bearer ${token()}`)
        .expect(200);
      const member = listed(list.body).find((row) => row.email === email);
      expect(member).toEqual(
        expect.objectContaining(
          expectedStatus
            ? { email, invitationStatus: expectedStatus }
            : { email },
        ),
      );
    },
  );
});
