import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { createGlobalValidationPipe } from '../../src/common/index.js';
import { AuthService } from '../../src/auth/auth.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestTenantMember,
  type TestTenantResult,
} from '../tenant-test-utils.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from '../invoice-snapshot-v2-test-utils.js';
import {
  confirmDocumentBrandTheme,
  createReadyDocumentBrandLogo,
} from '../invoice-branding-archive-test-utils.js';
import { installInMemoryInvoicePdfStorage } from './in-memory-invoice-pdf-storage.js';
import {
  E2E_FULLSTACK_BIN_NAME,
  E2E_FULLSTACK_BIN_PART_NAME,
  E2E_FULLSTACK_BIN_PART_SKU,
  E2E_FULLSTACK_CATALOG_NAME,
  E2E_FULLSTACK_CATALOG_SKU,
  E2E_FULLSTACK_COMMAND_BAY_NAME,
  E2E_FULLSTACK_COMMAND_CUSTOMER_FIRST,
  E2E_FULLSTACK_COMMAND_CUSTOMER_LAST,
  E2E_FULLSTACK_COMMAND_GOLF_PLATE,
  E2E_FULLSTACK_COMMAND_LOANER_DISPLAY_NAME,
  E2E_FULLSTACK_COMMAND_POLO_PLATE,
  E2E_FULLSTACK_LEGACY_NEW_FIRST,
  E2E_FULLSTACK_LEGACY_NEW_LAST,
  E2E_FULLSTACK_LEGACY_PLATE,
  E2E_FULLSTACK_LEGACY_PREVIOUS_FIRST,
  E2E_FULLSTACK_LEGACY_PREVIOUS_LAST,
  E2E_FULLSTACK_CUSTOMER_LABEL,
  E2E_FULLSTACK_FIXTURE_RELATIVE_PATH,
  E2E_FULLSTACK_JWT_SECRET,
  E2E_FULLSTACK_MECHANIC_NAME,
  E2E_FULLSTACK_VEHICLE_BUYER_FIRST,
  E2E_FULLSTACK_VEHICLE_BUYER_LAST,
  E2E_FULLSTACK_VENDOR_NAME,
  E2E_FULLSTACK_WORKSHOP_ORDER_NUMBER,
  E2E_FULLSTACK_WORKSHOP_TASK_TITLE,
} from './constants.js';
import { seedCustomerDeleteFixtures } from './customer-delete-seed.js';
import { teardownTestApp } from '../test-lifecycle.js';

export type E2eFullstackFixture = {
  authToken: string;
  ownerAuthToken: string;
  tenantId: string;
  customerId: string;
  customerLabel: string;
  catalogSku: string;
  catalogName: string;
  catalogItemId: string;
  vendorId: string;
  vendorName: string;
  vehicleBuyerId: string;
  vehicleBuyerLabel: string;
  mechanicAuthToken: string;
  accountingAuthToken: string;
  mechanicEmployeeId: string;
  mechanicEmployeeName: string;
  workshopOrderId: string;
  workshopOrderNumber: string;
  workshopTaskId: string;
  workshopTaskTitle: string;
  commandCustomerId: string;
  commandCustomerLabel: string;
  commandGolfVehicleId: string;
  commandGolfLabel: string;
  commandPoloVehicleId: string;
  commandPoloLabel: string;
  commandBayName: string;
  commandLoanerName: string;
  commandSentence: string;
  commandConflictSentence: string;
  legacyVehicleId: string;
  legacyPreviousCustomerId: string;
  legacyPreviousCustomerLabel: string;
  legacyNewCustomerLabel: string;
  legacyPlate: string;
  otherTenantId: string;
  otherTenantCustomerId: string;
  otherTenantAuthToken: string;
  deleteOpenCustomerId: string;
  deleteProofCustomerId: string;
};

const repoRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../..',
);

async function truncateTransactionalTables(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "credit_note_items",
      "credit_notes",
      "credit_note_sequences",
      "inventory_transactions",
      "inventory_stocks",
      "storage_locations",
      "invoice_items",
      "invoices",
      "invoice_sequences",
      "sales_order_items",
      "sales_orders",
      "customers",
      "catalog_items"
    CASCADE;
  `);
}

async function seedBaseTenantData(
  app: INestApplication,
  prisma: PrismaService,
): Promise<{
  tenant: TestTenantResult;
  authToken: string;
  ownerAuthToken: string;
  customerId: string;
  catalogItemId: string;
  vendorId: string;
  vehicleBuyerId: string;
  vehicleBuyerLabel: string;
  mechanicAuthToken: string;
  accountingAuthToken: string;
  mechanicEmployeeId: string;
  mechanicEmployeeName: string;
  workshopOrderId: string;
  workshopOrderNumber: string;
  workshopTaskId: string;
  workshopTaskTitle: string;
  commandCustomerId: string;
  commandGolfVehicleId: string;
  commandPoloVehicleId: string;
  legacyVehicleId: string;
  legacyPreviousCustomerId: string;
  otherTenantId: string;
  otherTenantCustomerId: string;
  otherTenantAuthToken: string;
  deleteOpenCustomerId: string;
  deleteProofCustomerId: string;
}> {
  await truncateTransactionalTables(prisma);

  const tenant = await createTestTenant(prisma, 'e2e-fullstack');
  const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
  const authService = app.get(AuthService);
  const authToken = createTestAuthToken(authService, tenant);
  const ownerAuthToken = (
    await createMemberBearer(prisma, authService, tenant, 'OWNER')
  ).replace(/^Bearer\s+/i, '');

  const otherTenant = await createTestTenant(prisma, 'e2e-fullstack-b');
  const otherPrisma = createTenantAwarePrisma(prisma, otherTenant.tenantId);
  const otherTenantCustomer = await otherPrisma.customer.create({
    data: {
      address_street: 'Teststraße 1',
      address_zip: '1010',
      address_city: 'Wien',
      address_country: 'AT',
      tenant_id: otherTenant.tenantId,
      first_name: 'Other',
      last_name: 'Tenant',
      email: 'e2e-fullstack-other-tenant@auto.core.test',
      type: 'PRIVATE',
    },
  });
  const otherTenantAuthToken = createTestAuthToken(authService, otherTenant);

  await seedReadySellerAndAccountingProfile(tenantPrisma, tenant.tenantId, {
    includeVehicleMargin: true,
  });
  const customer = await seedInvoiceReadyCustomer(
    tenantPrisma,
    tenant.tenantId,
  );

  const siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);

  const vendor = await tenantPrisma.vendor.create({
    data: {
      tenant_id: tenant.tenantId,
      name: E2E_FULLSTACK_VENDOR_NAME,
      email: 'e2e-fullstack-vendor@auto.core.test',
      account_number: 'E2E-FS-VND',
    },
  });

  const vehicleBuyer = await tenantPrisma.customer.create({
    data: {
      tenant_id: tenant.tenantId,
      first_name: E2E_FULLSTACK_VEHICLE_BUYER_FIRST,
      last_name: E2E_FULLSTACK_VEHICLE_BUYER_LAST,
      email: 'e2e-fullstack-vehicle-buyer@auto.core.test',
      type: 'PRIVATE',
      address_street: 'Testgasse 2',
      address_zip: '1020',
      address_city: 'Wien',
      address_country: 'AT',
    },
  });

  // AUT-2718: check-in uploads are attributed to the employee linked to the signed-in user.
  const ownerUser = await prisma.user.findUniqueOrThrow({
    where: { firebaseUid: `e2e-owner-${tenant.tenantId}` },
    select: { id: true },
  });
  await tenantPrisma.siteMembership.create({
    data: {
      tenant_id: tenant.tenantId,
      user_id: ownerUser.id,
      site_id: siteId,
      is_active: true,
    },
  });
  await prisma.user.update({
    where: { id: ownerUser.id },
    data: { active_site_id: siteId },
  });
  await tenantPrisma.employee.create({
    data: {
      tenant_id: tenant.tenantId,
      name: 'E2E Service Advisor',
      role: 'SERVICE_ADVISOR',
      is_active: true,
      user_id: ownerUser.id,
    },
  });

  const mechanicFirebaseUid = `e2e-fullstack-mechanic-${tenant.tenantId}`;
  const mechanicUser = await prisma.user.create({
    data: {
      firebaseUid: mechanicFirebaseUid,
      email: `e2e-fullstack-mechanic-${tenant.tenantId}@auto.core.test`,
    },
  });
  await seedTestTenantMember(prisma, {
    tenantId: tenant.tenantId,
    userId: mechanicUser.id,
    role: 'TECH',
  });
  await tenantPrisma.siteMembership.create({
    data: {
      tenant_id: tenant.tenantId,
      user_id: mechanicUser.id,
      site_id: siteId,
      is_active: true,
    },
  });
  await prisma.user.update({
    where: { id: mechanicUser.id },
    data: {
      active_tenant_id: tenant.tenantId,
      active_site_id: siteId,
    },
  });
  const mechanicEmployee = await tenantPrisma.employee.create({
    data: {
      tenant_id: tenant.tenantId,
      name: E2E_FULLSTACK_MECHANIC_NAME,
      role: 'MECHANIC',
      is_active: true,
      user_id: mechanicUser.id,
    },
  });
  const mechanicAuthToken = authService.createTestToken({
    sub: mechanicFirebaseUid,
    email: mechanicUser.email,
    tenantId: tenant.tenantId,
    role: 'TECH',
  });

  const accountingFirebaseUid = `e2e-fullstack-accounting-${tenant.tenantId}`;
  const accountingUser = await prisma.user.create({
    data: {
      firebaseUid: accountingFirebaseUid,
      email: `e2e-fullstack-accounting-${tenant.tenantId}@auto.core.test`,
    },
  });
  await seedTestTenantMember(prisma, {
    tenantId: tenant.tenantId,
    userId: accountingUser.id,
    role: 'ACCOUNTING',
  });
  await tenantPrisma.siteMembership.create({
    data: {
      tenant_id: tenant.tenantId,
      user_id: accountingUser.id,
      site_id: siteId,
      is_active: true,
    },
  });
  await prisma.user.update({
    where: { id: accountingUser.id },
    data: {
      active_tenant_id: tenant.tenantId,
      active_site_id: siteId,
    },
  });
  const accountingAuthToken = authService.createTestToken({
    sub: accountingFirebaseUid,
    email: accountingUser.email,
    tenantId: tenant.tenantId,
    role: 'ACCOUNTING',
  });

  const workshopCustomer = await tenantPrisma.customer.create({
    data: {
      address_street: 'Teststraße 1',
      address_zip: '1010',
      address_city: 'Wien',
      address_country: 'AT',
      tenant_id: tenant.tenantId,
      first_name: 'Werkstatt',
      last_name: 'Kundin E2E',
      email: 'e2e-fullstack-workshop-customer@auto.core.test',
      type: 'PRIVATE',
    },
  });
  const workshopVehicle = await tenantPrisma.vehicle.create({
    data: {
      tenant_id: tenant.tenantId,
      make: 'Skoda',
      model: 'Fabia',
      year: 2019,
      vin: 'WVWE2EFULLSTKW001',
      plate: 'W-E2EFS1',
      plate_normalized: 'WE2EFS1',
      customer_id: workshopCustomer.id,
    },
  });
  const workshopOrder = await tenantPrisma.workshopOrder.create({
    data: {
      tenant_id: tenant.tenantId,
      site_id: siteId,
      order_number: E2E_FULLSTACK_WORKSHOP_ORDER_NUMBER,
      customer_id: workshopCustomer.id,
      vehicle_id: workshopVehicle.id,
      odometer: 95_000,
      fuel_level: 40,
      status: 'INTAKE',
    },
  });
  const workshopTask = await tenantPrisma.workshopTask.create({
    data: {
      tenant_id: tenant.tenantId,
      workshop_order_id: workshopOrder.id,
      title: E2E_FULLSTACK_WORKSHOP_TASK_TITLE,
      sequence: 1,
      status: 'NOT_STARTED',
    },
  });
  // Cmd+K command mode: a synthetic "pilot customer" with two cars, one bay and one available
  // loaner. The interpreter resolves sentences against these rows only.
  const commandCustomer = await tenantPrisma.customer.create({
    data: {
      address_street: 'Teststraße 1',
      address_zip: '1010',
      address_city: 'Wien',
      address_country: 'AT',
      tenant_id: tenant.tenantId,
      first_name: E2E_FULLSTACK_COMMAND_CUSTOMER_FIRST,
      last_name: E2E_FULLSTACK_COMMAND_CUSTOMER_LAST,
      email: 'e2e-fullstack-command-customer@auto.core.test',
      type: 'PRIVATE',
    },
  });
  const commandGolf = await tenantPrisma.vehicle.create({
    data: {
      tenant_id: tenant.tenantId,
      customer_id: commandCustomer.id,
      make: 'Volkswagen',
      model: 'Golf',
      year: 2019,
      vin: 'WVWZZZ3CZWE000515',
      plate: E2E_FULLSTACK_COMMAND_GOLF_PLATE,
    },
  });
  const commandPolo = await tenantPrisma.vehicle.create({
    data: {
      tenant_id: tenant.tenantId,
      customer_id: commandCustomer.id,
      make: 'Volkswagen',
      model: 'Polo',
      year: 2021,
      vin: 'WVWZZZ3CZWE000516',
      plate: E2E_FULLSTACK_COMMAND_POLO_PLATE,
    },
  });
  // AUT-1752: customer_id without an OWNER row (written directly, as old imports did).
  const legacyPrevious = await tenantPrisma.customer.create({
    data: {
      address_street: 'Teststraße 1',
      address_zip: '1010',
      address_city: 'Wien',
      address_country: 'AT',
      tenant_id: tenant.tenantId,
      first_name: E2E_FULLSTACK_LEGACY_PREVIOUS_FIRST,
      last_name: E2E_FULLSTACK_LEGACY_PREVIOUS_LAST,
      email: 'e2e-fullstack-legacy-previous@auto.core.test',
      type: 'PRIVATE',
    },
  });
  await tenantPrisma.customer.create({
    data: {
      address_street: 'Teststraße 1',
      address_zip: '1010',
      address_city: 'Wien',
      address_country: 'AT',
      tenant_id: tenant.tenantId,
      first_name: E2E_FULLSTACK_LEGACY_NEW_FIRST,
      last_name: E2E_FULLSTACK_LEGACY_NEW_LAST,
      email: 'e2e-fullstack-legacy-new@auto.core.test',
      type: 'PRIVATE',
    },
  });
  const legacyVehicle = await tenantPrisma.vehicle.create({
    data: {
      tenant_id: tenant.tenantId,
      customer_id: legacyPrevious.id,
      make: 'Volkswagen',
      model: 'Golf',
      year: 2016,
      vin: 'WVWZZZ3CZWE001752',
      plate: E2E_FULLSTACK_LEGACY_PLATE,
    },
  });
  await tenantPrisma.bay.create({
    data: {
      tenant_id: tenant.tenantId,
      site_id: siteId,
      name: E2E_FULLSTACK_COMMAND_BAY_NAME,
      is_active: true,
      sort_order: 1,
    },
  });
  const loanerFleetVehicle = await tenantPrisma.vehicle.create({
    data: {
      tenant_id: tenant.tenantId,
      customer_id: commandCustomer.id,
      make: 'Seat',
      model: 'Ibiza',
      year: 2022,
      vin: 'WVWZZZ3CZWE000900',
      plate: 'W-CMD 900',
    },
  });
  await tenantPrisma.loanerVehicle.create({
    data: {
      tenant_id: tenant.tenantId,
      site_id: siteId,
      vehicle_id: loanerFleetVehicle.id,
      display_name: E2E_FULLSTACK_COMMAND_LOANER_DISPLAY_NAME,
      status: 'AVAILABLE',
      active: true,
    },
  });

  const commandOperations = await Promise.all([
    tenantPrisma.laborOperation.create({
      data: {
        tenant_id: tenant.tenantId,
        code: 'SVC-MAJOR',
        description: 'Großes Service',
        standard_aw: '90.00',
        hourly_rate: '90.00',
      },
    }),
    tenantPrisma.laborOperation.create({
      data: {
        tenant_id: tenant.tenantId,
        code: 'PICKERL',
        description: 'Pickerl §57a',
        standard_aw: '30.00',
        hourly_rate: '90.00',
      },
    }),
    tenantPrisma.laborOperation.create({
      data: {
        tenant_id: tenant.tenantId,
        code: 'BRAKES-FRONT',
        description: 'Bremsen vorne prüfen',
        standard_aw: '30.00',
        hourly_rate: '90.00',
      },
    }),
  ]);

  await tenantPrisma.workshopCommandPreset.createMany({
    data: [
      {
        tenant_id: tenant.tenantId,
        preset_key: 'service.major',
        kind: 'LABOR',
        labor_operation_id: commandOperations[0].id,
        duration_minutes: 90,
        active: true,
      },
      {
        tenant_id: tenant.tenantId,
        preset_key: 'inspection.pickerl_57a',
        kind: 'LABOR',
        labor_operation_id: commandOperations[1].id,
        duration_minutes: 30,
        active: true,
      },
      {
        tenant_id: tenant.tenantId,
        preset_key: 'inspection.brakes_front',
        kind: 'LABOR',
        labor_operation_id: commandOperations[2].id,
        duration_minutes: 30,
        active: true,
      },
      {
        tenant_id: tenant.tenantId,
        preset_key: 'loaner.reserve',
        kind: 'LOANER_FLAG',
        active: true,
      },
    ],
  });

  const catalogItem = await tenantPrisma.catalogItem.create({
    data: {
      tenant_id: tenant.tenantId,
      sku: E2E_FULLSTACK_CATALOG_SKU,
      name: E2E_FULLSTACK_CATALOG_NAME,
      cost_price: 5,
      retail_price: 12,
      unit: 'pcs',
    },
  });
  const catalogItemId = catalogItem.id;

  const location = await tenantPrisma.storageLocation.create({
    data: {
      tenant_id: tenant.tenantId,
      code: 'E2E-FS-WH',
      name: 'Fullstack warehouse',
      type: 'warehouse',
      site_id: siteId,
    },
  });

  await tenantPrisma.inventoryStock.create({
    data: {
      tenant_id: tenant.tenantId,
      catalog_item_id: catalogItem.id,
      site_id: siteId,
      location_id: location.id,
      quantity_on_hand: 100,
    },
  });

  // Like the demo seed (AUT-1286): part stock sits on the warehouse's default bin, never on the warehouse.
  const binPart = await tenantPrisma.catalogItem.create({
    data: {
      tenant_id: tenant.tenantId,
      sku: E2E_FULLSTACK_BIN_PART_SKU,
      name: E2E_FULLSTACK_BIN_PART_NAME,
      cost_price: 5,
      retail_price: 12,
      unit: 'pcs',
    },
  });
  const defaultBin = await tenantPrisma.storageLocation.create({
    data: {
      tenant_id: tenant.tenantId,
      code: 'E2E-FS-WH-BIN-01',
      name: E2E_FULLSTACK_BIN_NAME,
      type: 'bin',
      site_id: siteId,
      parent_id: location.id,
    },
  });
  await tenantPrisma.inventoryStock.create({
    data: {
      tenant_id: tenant.tenantId,
      catalog_item_id: binPart.id,
      site_id: siteId,
      location_id: defaultBin.id,
      quantity_on_hand: 7,
    },
  });

  const legalEntityId = (
    await tenantPrisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
      select: { id: true },
    })
  ).id;

  const logo = await createReadyDocumentBrandLogo(
    tenantPrisma,
    tenant.tenantId,
    legalEntityId,
    'e2e-fullstack',
  );
  const deleteCustomers = await seedCustomerDeleteFixtures(tenantPrisma, {
    tenantId: tenant.tenantId,
    siteId,
    legalEntityId,
  });
  await confirmDocumentBrandTheme({
    app,
    authToken,
    legalEntityId,
    logoAssetId: logo.id,
    headerText: 'E2E fullstack branding profile',
  });

  // The command mode only proposes while the tenant rule enables the package action.
  await request(app.getHttpServer())
    .put('/api/agent-policy/rules/workshop.booking_package')
    .set('Authorization', `Bearer ${authToken}`)
    .send({ tier: 'PROPOSE', enabled: true })
    .expect(200);

  return {
    tenant,
    authToken,
    ownerAuthToken,
    customerId: customer.id,
    catalogItemId,
    vendorId: vendor.id,
    vehicleBuyerId: vehicleBuyer.id,
    vehicleBuyerLabel: `${E2E_FULLSTACK_VEHICLE_BUYER_FIRST} ${E2E_FULLSTACK_VEHICLE_BUYER_LAST}`,
    mechanicAuthToken,
    accountingAuthToken,
    mechanicEmployeeId: mechanicEmployee.id,
    mechanicEmployeeName: E2E_FULLSTACK_MECHANIC_NAME,
    workshopOrderId: workshopOrder.id,
    workshopOrderNumber: E2E_FULLSTACK_WORKSHOP_ORDER_NUMBER,
    workshopTaskId: workshopTask.id,
    workshopTaskTitle: E2E_FULLSTACK_WORKSHOP_TASK_TITLE,
    commandCustomerId: commandCustomer.id,
    commandGolfVehicleId: commandGolf.id,
    commandPoloVehicleId: commandPolo.id,
    legacyVehicleId: legacyVehicle.id,
    legacyPreviousCustomerId: legacyPrevious.id,
    otherTenantId: otherTenant.tenantId,
    otherTenantCustomerId: otherTenantCustomer.id,
    otherTenantAuthToken,
    deleteOpenCustomerId: deleteCustomers.openCustomerId,
    deleteProofCustomerId: deleteCustomers.proofCustomerId,
  };
}

async function createHarnessApp(): Promise<INestApplication> {
  process.env.NODE_ENV = 'test';
  process.env.TEST_JWT_SECRET = E2E_FULLSTACK_JWT_SECRET;
  process.env.INVOICE_BRANDING_WRITER_ENABLED = 'true';
  process.env.INVOICE_PDF_BUCKET = 'e2e-fullstack-invoice-pdf';

  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleFixture.createNestApplication();
  app.setGlobalPrefix('api');
  app.useGlobalPipes(createGlobalValidationPipe());
  await app.init();
  installInMemoryInvoicePdfStorage(app, { mockRenderer: false });
  return app;
}

export async function seedE2eFullstackFixture(
  fixturePath = resolve(repoRoot, E2E_FULLSTACK_FIXTURE_RELATIVE_PATH),
): Promise<E2eFullstackFixture> {
  const app = await createHarnessApp();
  const prisma = app.get(PrismaService);

  try {
    const seeded = await seedBaseTenantData(app, prisma);

    await request(app.getHttpServer())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${seeded.authToken}`)
      .expect(200);

    const fixture: E2eFullstackFixture = {
      authToken: seeded.authToken,
      ownerAuthToken: seeded.ownerAuthToken,
      tenantId: seeded.tenant.tenantId,
      customerId: seeded.customerId,
      customerLabel: E2E_FULLSTACK_CUSTOMER_LABEL,
      catalogSku: E2E_FULLSTACK_CATALOG_SKU,
      catalogName: E2E_FULLSTACK_CATALOG_NAME,
      catalogItemId: seeded.catalogItemId,
      vendorId: seeded.vendorId,
      vendorName: E2E_FULLSTACK_VENDOR_NAME,
      vehicleBuyerId: seeded.vehicleBuyerId,
      vehicleBuyerLabel: seeded.vehicleBuyerLabel,
      mechanicAuthToken: seeded.mechanicAuthToken,
      accountingAuthToken: seeded.accountingAuthToken,
      mechanicEmployeeId: seeded.mechanicEmployeeId,
      mechanicEmployeeName: seeded.mechanicEmployeeName,
      workshopOrderId: seeded.workshopOrderId,
      workshopOrderNumber: seeded.workshopOrderNumber,
      workshopTaskId: seeded.workshopTaskId,
      workshopTaskTitle: seeded.workshopTaskTitle,
      commandCustomerId: seeded.commandCustomerId,
      commandCustomerLabel: `${E2E_FULLSTACK_COMMAND_CUSTOMER_FIRST} ${E2E_FULLSTACK_COMMAND_CUSTOMER_LAST}`,
      commandGolfVehicleId: seeded.commandGolfVehicleId,
      commandGolfLabel: `Volkswagen Golf — ${E2E_FULLSTACK_COMMAND_GOLF_PLATE}`,
      commandPoloVehicleId: seeded.commandPoloVehicleId,
      commandPoloLabel: `Volkswagen Polo — ${E2E_FULLSTACK_COMMAND_POLO_PLATE}`,
      commandBayName: E2E_FULLSTACK_COMMAND_BAY_NAME,
      commandLoanerName: E2E_FULLSTACK_COMMAND_LOANER_DISPLAY_NAME,
      commandSentence: `${E2E_FULLSTACK_COMMAND_CUSTOMER_LAST} Golf montag 8 Uhr großes Service + Pickerl, Bremsen vorne prüfen, Leihwagen reservieren`,
      commandConflictSentence: `${E2E_FULLSTACK_COMMAND_CUSTOMER_LAST} Polo montag 8 Uhr großes Service`,
      legacyVehicleId: seeded.legacyVehicleId,
      legacyPreviousCustomerId: seeded.legacyPreviousCustomerId,
      legacyPreviousCustomerLabel: `${E2E_FULLSTACK_LEGACY_PREVIOUS_FIRST} ${E2E_FULLSTACK_LEGACY_PREVIOUS_LAST}`,
      legacyNewCustomerLabel: `${E2E_FULLSTACK_LEGACY_NEW_FIRST} ${E2E_FULLSTACK_LEGACY_NEW_LAST}`,
      legacyPlate: E2E_FULLSTACK_LEGACY_PLATE,
      otherTenantId: seeded.otherTenantId,
      otherTenantCustomerId: seeded.otherTenantCustomerId,
      otherTenantAuthToken: seeded.otherTenantAuthToken,
      deleteOpenCustomerId: seeded.deleteOpenCustomerId,
      deleteProofCustomerId: seeded.deleteProofCustomerId,
    };

    await mkdir(dirname(fixturePath), { recursive: true });
    await writeFile(
      fixturePath,
      `${JSON.stringify(fixture, null, 2)}\n`,
      'utf8',
    );
    return fixture;
  } finally {
    await teardownTestApp(app, prisma);
  }
}
