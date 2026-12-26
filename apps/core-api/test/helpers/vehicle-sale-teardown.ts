import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
} from '../tenant-test-utils.js';
import { teardownTestApp } from '../test-lifecycle.js';

/** Removes the data of a vehicle sale suite with invoices and closes the app. */
export async function teardownVehicleSaleSuite(
  app: INestApplication,
  prisma: PrismaService,
  tenantId: string | undefined,
  otherTenantId: string | undefined,
): Promise<void> {
  if (tenantId) {
    await prisma.$executeRawUnsafe(
      'DELETE FROM "invoice_brand_asset_references" WHERE "tenant_id" = $1',
      tenantId,
    );
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    await tenantPrisma.documentBrandProfile.deleteMany();
    await tenantPrisma.documentBrandAsset.deleteMany();
    await cleanupTestTenantGraph(prisma, tenantId);
  }
  if (otherTenantId) {
    await cleanupTestTenantGraph(prisma, otherTenantId);
  }
  await teardownTestApp(app, prisma);
}
