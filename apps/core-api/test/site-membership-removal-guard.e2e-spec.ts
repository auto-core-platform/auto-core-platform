import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { cleanupE2eTenantGraph, teardownTestApp } from './test-lifecycle.js';

/** AUT-3393: owners lose sites only through owners, and nobody removes their own last site, on either route. */
describe('site membership removal guard (AUT-3393)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(prisma, 'site-removal');
  });

  afterEach(async () => {
    await cleanupE2eTenantGraph(prisma, tenant.tenantId);
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const db = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const adminToken = () => createTestAuthToken(authService, tenant);

  const mainSite = () =>
    db().site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, code: 'MAIN' },
    });

  async function memberByEmail(email: string) {
    return db().tenantMember.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, user: { email } },
      select: { id: true, user_id: true },
    });
  }

  async function siteIdsOf(userId: string) {
    const rows = await db().siteMembership.findMany({
      where: { tenant_id: tenant.tenantId, user_id: userId },
      select: { site_id: true },
    });
    return rows.map((row) => row.site_id);
  }

  /** A further member holding the MAIN site. */
  async function colleague(role: TenantMemberRole) {
    const firebaseUid = `e2e-${role}-${randomUUID()}`;
    const email = `${firebaseUid}@example.com`;
    const user = await db().user.create({
      data: { firebaseUid, email, active_tenant_id: tenant.tenantId },
    });
    const member = await db().tenantMember.create({
      data: { tenant_id: tenant.tenantId, user_id: user.id, role },
    });
    const site = await mainSite();
    await db().siteMembership.create({
      data: { tenant_id: tenant.tenantId, user_id: user.id, site_id: site.id },
    });
    const token = createTestAuthToken(authService, {
      ...tenant,
      firebaseUid,
      email,
      role,
    });
    return { userId: user.id, memberId: member.id, token };
  }

  const removeViaSite = (token: string, siteId: string, userId: string) =>
    request(app.getHttpServer())
      .delete(`/api/sites/${siteId}/memberships/${userId}`)
      .set('Authorization', `Bearer ${token}`);

  const setViaMember = (token: string, memberId: string, siteIds: string[]) =>
    request(app.getHttpServer())
      .put(`/api/tenant-members/${memberId}/sites`)
      .set('Authorization', `Bearer ${token}`)
      .send({ siteIds });

  it('rejects removing the own last site on both routes and keeps it', async () => {
    const own = await memberByEmail(tenant.email);
    const site = await mainSite();

    const viaSite = await removeViaSite(
      adminToken(),
      site.id,
      own.user_id,
    ).expect(409);
    const viaMember = await setViaMember(adminToken(), own.id, []).expect(409);

    expect(viaSite.body.code).toBe('SITE_MEMBERSHIP_OWN_LAST_SITE');
    expect(viaMember.body.code).toBe('SITE_MEMBERSHIP_OWN_LAST_SITE');
    expect(await siteIdsOf(own.user_id)).toEqual([site.id]);
  });

  it('lets a member remove an own site while another remains', async () => {
    const own = await memberByEmail(tenant.email);
    const main = await mainSite();
    const second = await db().site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: main.legal_entity_id,
        code: 'SECOND',
        name: 'Second',
      },
    });
    await db().siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: own.user_id,
        site_id: second.id,
      },
    });

    await removeViaSite(adminToken(), main.id, own.user_id).expect(200);

    expect(await siteIdsOf(own.user_id)).toEqual([second.id]);
  });

  it('rejects an admin taking a site from an owner on both routes', async () => {
    const owner = await colleague('OWNER');
    const site = await mainSite();

    const viaSite = await removeViaSite(
      adminToken(),
      site.id,
      owner.userId,
    ).expect(403);
    const viaMember = await setViaMember(
      adminToken(),
      owner.memberId,
      [],
    ).expect(403);

    expect(viaSite.body.code).toBe('SITE_MEMBERSHIP_OWNER_ONLY');
    expect(viaMember.body.code).toBe('SITE_MEMBERSHIP_OWNER_ONLY');
    expect(await siteIdsOf(owner.userId)).toEqual([site.id]);
  });

  it('lets an owner take a site from another owner', async () => {
    const caller = await colleague('OWNER');
    const other = await colleague('OWNER');

    await setViaMember(caller.token, other.memberId, []).expect(200);

    expect(await siteIdsOf(other.userId)).toEqual([]);
  });

  it.each<TenantMemberRole>(['TECH', 'SALES', 'ACCOUNTING'])(
    'answers 403 on both routes for %s',
    async (role) => {
      const caller = await colleague(role);
      const own = await memberByEmail(tenant.email);
      const site = await mainSite();

      await removeViaSite(caller.token, site.id, own.user_id).expect(403);
      await setViaMember(caller.token, own.id, []).expect(403);

      expect(await siteIdsOf(own.user_id)).toEqual([site.id]);
    },
  );
});
