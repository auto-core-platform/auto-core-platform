import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { TenantMemberRole } from '@prisma/client';
import { AuthService } from '../../src/auth/auth.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { teardownTestApp } from '../test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  runWithTenantContext,
  type TestTenantResult,
  withoutTenantContext,
} from '../tenant-test-utils.js';

/** Makes the test user's active site the given site, so requests of the suite run in it. */
export async function activateTestSite(
  prisma: PrismaService,
  tenant: TestTenantResult,
  siteId: string,
): Promise<void> {
  const user = await prisma.user.findFirstOrThrow({
    where: { firebaseUid: tenant.firebaseUid },
  });
  await prisma.user.update({
    where: { id: user.id },
    data: { active_site_id: siteId },
  });
}

/** Runs `fn` as the tenant's test user in the given site (service calls outside HTTP). */
export function runInTestSession<T>(
  tenant: TestTenantResult,
  siteId: string,
  fn: () => T,
): T {
  return runWithTenantContext(tenant.tenantId, fn, {
    userId: tenant.firebaseUid,
    email: tenant.email,
    activeSiteId: siteId,
  });
}

/** A bearer token of a new member with the given role, a member of the site. */
export async function createRoleBearer(
  app: INestApplication,
  prisma: PrismaService,
  tenant: TestTenantResult,
  siteId: string,
  role: TenantMemberRole,
): Promise<string> {
  const firebaseUid = `e2e-${role}-${randomUUID()}`;
  const email = `${role.toLowerCase()}-${randomUUID()}@example.com`;
  const user = await withoutTenantContext(prisma).user.create({
    data: {
      firebaseUid,
      email,
      active_tenant_id: tenant.tenantId,
      active_site_id: siteId,
      memberships: {
        create: { tenant_id: tenant.tenantId, role, is_active: true },
      },
    },
  });
  await createTenantAwarePrisma(prisma, tenant.tenantId).siteMembership.create({
    data: {
      tenant_id: tenant.tenantId,
      user_id: user.id,
      site_id: siteId,
      is_active: true,
    },
  });
  return createTestAuthToken(
    app.get(AuthService),
    { ...tenant, firebaseUid, email, role },
    { role },
  );
}

/** Removes the suite's tenant data and closes the app. */
export async function teardownTestSuite(
  app: INestApplication,
  prisma: PrismaService,
  tenant: TestTenantResult,
): Promise<void> {
  await cleanupTestTenantGraph(prisma, tenant.tenantId).catch(() => undefined);
  await teardownTestApp(app, prisma);
}
