import { INestApplication } from '@nestjs/common';
import { AuthService } from '../../src/auth/auth.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from '../tenant-test-utils.js';
import { createE2eApp } from './e2e-suite.js';
import { activateTestSite } from './role-session.js';

/** An app with a fresh tenant, a warehouse with one bin and a parts supplier. */
export async function setupPartsVendorTenant(options: {
  slug: string;
  warehouseCode: string;
  binCode: string;
  vendorName: string;
  accountNumber: string;
}) {
  const app: INestApplication = await createE2eApp();
  const prisma = app.get(PrismaService);
  const tenant = await createTestTenant(prisma, options.slug);
  const token = createTestAuthToken(app.get(AuthService), tenant);
  const siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
  await activateTestSite(prisma, tenant, siteId);
  const db = createTenantAwarePrisma(prisma, tenant.tenantId);
  const location = { tenant_id: tenant.tenantId, site_id: siteId };
  const warehouse = await db.storageLocation.create({
    data: {
      ...location,
      code: options.warehouseCode,
      name: 'Warehouse',
      type: 'warehouse',
    },
  });
  await db.storageLocation.create({
    data: {
      ...location,
      code: options.binCode,
      name: 'Bin',
      type: 'bin',
      parent_id: warehouse.id,
    },
  });
  const vendor = await db.vendor.create({
    data: {
      tenant_id: tenant.tenantId,
      name: options.vendorName,
      email: 'parts@vendor.test',
      account_number: options.accountNumber,
    },
  });
  return { app, prisma, tenant, token, siteId, vendorId: vendor.id };
}
