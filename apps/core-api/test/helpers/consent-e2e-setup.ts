import type { INestApplication } from '@nestjs/common';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import { teardownTestApp } from '../test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  type TestTenantResult,
} from '../tenant-test-utils.js';
import { createE2eApp } from './e2e-suite.js';

/** Setup shared by the consent and privacy declaration suites. */
export function createSecretsE2eApp() {
  process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  return createE2eApp(undefined, { productionErrorFilter: true });
}

export async function firstLegalEntityId(
  prisma: PrismaService,
  tenantId: string,
): Promise<string> {
  const entity = await prisma.legalEntity.findFirstOrThrow({
    where: { tenant_id: tenantId },
    select: { id: true },
  });
  return entity.id;
}

/** Gives the SALES member of `createMemberBearer` a membership of the site; returns the user id. */
export async function addSalesSiteMembership(
  basePrisma: PrismaService,
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
): Promise<string> {
  const user = await basePrisma.user.findFirstOrThrow({
    where: { email: `sales-${tenantId}@example.com` },
    select: { id: true },
  });
  await prisma.siteMembership.create({
    data: {
      tenant_id: tenantId,
      user_id: user.id,
      site_id: siteId,
      is_active: true,
    },
  });
  return user.id;
}

export async function teardownTenants(
  app: INestApplication,
  basePrisma: PrismaService,
  tenants: readonly TestTenantResult[],
): Promise<void> {
  for (const tenant of tenants) {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
  }
  await teardownTestApp(app, basePrisma);
}
