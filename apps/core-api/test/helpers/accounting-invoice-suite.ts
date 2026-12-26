import { INestApplication } from '@nestjs/common';
import type { TestingModuleBuilder } from '@nestjs/testing';
import { TenantMemberRole } from '@prisma/client';
import { AuthService } from '../../src/auth/auth.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from '../invoice-snapshot-v2-test-utils.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from '../tenant-test-utils.js';
import { createE2eApp } from './e2e-suite.js';
import { createRoleBearer } from './role-session.js';
import { createWorkshopInvoiceViaApi } from './workshop-invoice-factory.js';

/** App, tenant, owner and ACCOUNTING tokens, site, customer and vehicle for invoice/payment e2e suites. */
export async function setupAccountingInvoiceSuite(
  label: string,
  // DE for suites that run the DATEV export, which only takes German entities.
  countryIso: 'AT' | 'DE' = 'AT',
  configureModule?: (builder: TestingModuleBuilder) => TestingModuleBuilder,
) {
  const app: INestApplication = await createE2eApp(configureModule, {
    productionErrorFilter: true,
  });
  const prisma = app.get<PrismaService>(PrismaService);
  const authService = app.get<AuthService>(AuthService);
  const tenant = await createTestTenant(prisma, label);
  const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
  const authToken = createTestAuthToken(authService, tenant);
  const siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
  if (countryIso === 'DE') {
    await tenantPrisma.legalEntity.updateMany({
      where: { tenant_id: tenant.tenantId },
      data: { country_iso: 'DE' },
    });
  }
  await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId, {
    countryIso,
    // AUT-4368: new workshop lines of a German company are billed at 19 %.
    taxRate: countryIso === 'DE' ? '19.00' : undefined,
  });
  const accountingToken = await createRoleBearer(
    app,
    prisma,
    tenant,
    siteId,
    TenantMemberRole.ACCOUNTING,
  );
  const customer = await seedInvoiceReadyCustomer(prisma, tenant.tenantId);
  const vehicle = await tenantPrisma.vehicle.create({
    data: {
      tenant_id: tenant.tenantId,
      customer_id: customer.id,
      make: 'VW',
      model: 'Golf',
      year: 2022,
      vin: `WVWZZZ1KZ6W${Date.now().toString().slice(-6)}`,
    },
  });
  const createInvoice = (issue = true, unitPrice?: number) =>
    createWorkshopInvoiceViaApi(app, authToken, {
      customerId: customer.id,
      vehicleId: vehicle.id,
      issue,
      unitPrice,
    });
  return {
    createInvoice,
    app,
    prisma,
    tenant,
    tenantPrisma,
    authToken,
    accountingToken,
    siteId,
    customerId: customer.id,
    vehicleId: vehicle.id,
  };
}

export type AccountingInvoiceSuite = Awaited<
  ReturnType<typeof setupAccountingInvoiceSuite>
>;
