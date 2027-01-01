import { INestApplication } from '@nestjs/common';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { AppModule } from '../../src/app.module.js';
import { AuthService } from '../../src/auth/auth.service.js';
import {
  createGlobalValidationPipe,
  GlobalExceptionFilter,
} from '../../src/common/index.js';
import { configureLoanerProtocolBodyParser } from '../../src/common/http/loaner-protocol-body-parser.js';
import { configurePurchaseInvoiceBodyParser } from '../../src/common/http/purchase-invoice-body-parser.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { installFakeInvoiceArchiveStorage } from '../invoice-branding-archive-test-utils.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from '../tenant-test-utils.js';

export type E2eAppOptions = {
  /**
   * Installs the production exception filter. Without it the raw exception body reaches the client, so a
   * code the filter would drop still looks correct in a spec.
   */
  productionErrorFilter?: boolean;
};

/**
 * Jest keeps every started app in memory until its process ends, so a suite that starts many fills the heap
 * (AUT-4947, AUT-4948). Jest loads this module anew for each suite, so the count is per suite.
 */
const MAX_APP_STARTS_PER_SUITE = 3;
let appStarts = 0;

function countAppStart(): void {
  appStarts += 1;
  if (appStarts > MAX_APP_STARTS_PER_SUITE) {
    throw new Error(
      `This suite starts the app more than ${MAX_APP_STARTS_PER_SUITE} times, which fills the heap in CI. ` +
        'Start it once in beforeAll and create a new tenant per test in beforeEach.',
    );
  }
}

export async function createE2eApp(
  configureModule?: (builder: TestingModuleBuilder) => TestingModuleBuilder,
  options: E2eAppOptions = {},
): Promise<INestApplication> {
  countAppStart();
  const builder = Test.createTestingModule({
    imports: [AppModule],
  });
  const moduleFixture = await (
    configureModule ? configureModule(builder) : builder
  ).compile();

  const app = moduleFixture.createNestApplication();
  app.setGlobalPrefix('api');
  configureLoanerProtocolBodyParser(app);
  configurePurchaseInvoiceBodyParser(app);
  app.useGlobalPipes(createGlobalValidationPipe());
  if (options.productionErrorFilter) {
    app.useGlobalFilters(new GlobalExceptionFilter());
  }
  await app.init();
  return app;
}

/** Installs the archive fake only for suites that read archived invoices back. */
export async function bootstrapE2eApp() {
  const app = await createE2eApp();
  const archiveReadKeys = installFakeInvoiceArchiveStorage(app).readKeys;

  return {
    app,
    archiveReadKeys,
    basePrisma: app.get<PrismaService>(PrismaService),
  };
}

/**
 * Creates a tenant, its owner's auth token, and a Prisma client scoped to that tenant.
 * `prefix` only names the tenant; omit it to use the default prefix.
 */
export async function createE2eTenant(
  app: INestApplication,
  basePrisma: PrismaService,
  prefix?: string,
) {
  const testTenant = await createTestTenant(basePrisma, prefix);

  return {
    tenantId: testTenant.tenantId,
    prisma: createTenantAwarePrisma(basePrisma, testTenant.tenantId),
    authToken: createTestAuthToken(app.get(AuthService), testTenant),
  };
}

/**
 * Removes the document-branding rows that invoicing suites create. Call it before
 * `cleanupTestTenantGraph`.
 */
export async function deleteDocumentBrandRows(
  basePrisma: PrismaService,
  prisma: PrismaService,
  tenantId: string,
) {
  await basePrisma.$executeRawUnsafe(
    'DELETE FROM "invoice_brand_asset_references" WHERE "tenant_id" = $1',
    tenantId,
  );
  await prisma.documentBrandProfile.deleteMany();
  await prisma.documentBrandAsset.deleteMany();
}
