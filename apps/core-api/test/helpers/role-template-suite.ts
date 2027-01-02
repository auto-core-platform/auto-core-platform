/**
 * AUT-4919: a member who holds only a copy of a ready-made role, made the way a dealer does it: the admin copies
 * the template through the API and replaces the member's role with the copy. Start the app once with
 * `createE2eApp(undefined, { productionErrorFilter: true })` and set the tenant up in `beforeAll`.
 */
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../../src/auth/auth.service.js';
import { syncActivatedMemberShadow } from '../../src/permissions/shadow-roles.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { TenantMemberService } from '../../src/tenant-member/tenant-member.service.js';
import type { RoleTemplateKey } from '../../src/tenant-role/role-templates.js';
import { dropMemberRoleMirror } from '../support/e2e-member-role-mirror.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  withoutTenantContext,
} from '../tenant-test-utils.js';
import { createE2eTenant } from './e2e-suite.js';

export type TemplateMember = {
  memberId: string;
  userId: string;
  uid: string;
  bearer: string;
  roleId: string;
};

export async function setupRoleTemplateTenant(app: INestApplication) {
  const basePrisma = app.get<PrismaService>(PrismaService);
  const tenant = await createE2eTenant(app, basePrisma, 'aut4919');
  const { tenantId, prisma } = tenant;
  const admin = `Bearer ${tenant.authToken}`;
  // The mirror trigger would re-add a system role when the API writes the display column.
  await dropMemberRoleMirror();
  const site = await prisma.site.findFirstOrThrow();

  // No Firebase in tests: claim sync and token revocation of the member writers.
  const members = app.get<{ getFirebaseAuth: () => unknown }>(
    TenantMemberService,
  );
  jest.spyOn(members, 'getFirebaseAuth').mockReturnValue({
    getUser: () => Promise.resolve({ customClaims: {} }),
    setCustomUserClaims: () => Promise.resolve(),
    revokeRefreshTokens: () => Promise.resolve(),
  });

  const api = () => request(app.getHttpServer());

  /** A member at the tenant's first site whose only role is a fresh copy of the template. */
  async function templateMember(
    templateKey: RoleTemplateKey,
    siteIds: readonly string[] = [site.id],
  ): Promise<TemplateMember> {
    const uid = `aut4919-${randomUUID()}`;
    const email = `${uid}@example.com`;
    const user = await withoutTenantContext(basePrisma).user.create({
      data: {
        firebaseUid: uid,
        email,
        firstName: templateKey,
        lastName: 'Tester',
        active_tenant_id: tenantId,
        active_site_id: siteIds[0],
        memberships: { create: { tenant_id: tenantId, role: 'SALES' } },
      },
      select: { id: true, memberships: { select: { id: true } } },
    });
    const memberId = user.memberships[0].id;
    await createTenantAwarePrisma(basePrisma, tenantId).$transaction((tx) =>
      syncActivatedMemberShadow(tx, tenantId, user.id),
    );
    for (const siteId of siteIds) {
      await prisma.siteMembership.create({
        data: { tenant_id: tenantId, user_id: user.id, site_id: siteId },
      });
    }

    const templates = await api()
      .get('/api/tenant-roles/templates')
      .set('Authorization', admin)
      .expect(200);
    const template = (
      templates.body as { data: { key: string; permissionIds: string[] }[] }
    ).data.find((entry) => entry.key === templateKey)!;
    const role = await api()
      .post('/api/tenant-roles')
      .set('Authorization', admin)
      .send({
        name: `${templateKey} ${randomUUID()}`,
        permissionIds: template.permissionIds,
        templateKey,
      })
      .expect(201);
    const { id: roleId, version } = role.body as {
      id: string;
      version: number;
    };
    const row = await prisma.tenantMember.findFirstOrThrow({
      where: { id: memberId },
    });
    await api()
      .put(`/api/tenant-members/${memberId}/roles`)
      .set('Authorization', admin)
      .send({
        expectedMemberVersion: row.authorization_version,
        assignments: [{ roleId, expectedRoleVersion: version }],
      })
      .expect(200);

    const token = createTestAuthToken(app.get(AuthService), {
      tenantId,
      firebaseUid: uid,
      email,
      role: 'TECH',
    });
    return {
      memberId,
      userId: user.id,
      uid,
      bearer: `Bearer ${token}`,
      roleId,
    };
  }

  /** The request as that member (or as the admin, with `admin`). */
  const as = (bearer: string, req: request.Test) =>
    req.set('Authorization', bearer);

  return {
    app,
    basePrisma,
    prisma,
    tenantId,
    admin,
    adminToken: tenant.authToken,
    siteId: site.id,
    api,
    as,
    templateMember,
  };
}

export type RoleTemplateTenant = Awaited<
  ReturnType<typeof setupRoleTemplateTenant>
>;

/** `[status, body]` so a refusal shows its code in the failure output. */
export async function expectOk(
  req: request.Test,
): Promise<request.Response> {
  const response = await req;
  if (response.status >= 300) {
    throw new Error(
      `${response.req.method} ${response.req.path} -> ${response.status} ${JSON.stringify(response.body)}`,
    );
  }
  return response;
}
