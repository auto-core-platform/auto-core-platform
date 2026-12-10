import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const MIGRATION_SQL = readFileSync(
  resolve(
    process.cwd(),
    'prisma/migrations/20261209150000_aut1833_vendor_account_number_unique/migration.sql',
  ),
  'utf8',
);
const INDEX = 'vendors_tenant_id_account_number_ci_key';

describe('AUT-1833 vendor account number migration (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;

  async function addVendor(
    tenant: TestTenantResult,
    accountNumber: string,
  ): Promise<string> {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const vendor = await runWithTenantContext(tenant.tenantId, () =>
      tenantPrisma.vendor.create({
        data: {
          tenant_id: tenant.tenantId,
          name: `Vendor ${accountNumber.trim()}`,
          email: 'sales@example.test',
          account_number: accountNumber,
        },
      }),
    );
    return vendor.id;
  }

  async function accountNumbersOf(tenant: TestTenantResult) {
    const rows = await prisma.$queryRawUnsafe<{ account_number: string }[]>(
      `SELECT account_number FROM vendors WHERE tenant_id = $1 ORDER BY account_number`,
      tenant.tenantId,
    );
    return rows.map((row) => row.account_number);
  }

  async function indexCount(): Promise<number> {
    const rows = await prisma.$queryRawUnsafe<{ indexname: string }[]>(
      `SELECT indexname FROM pg_indexes WHERE indexname = $1`,
      INDEX,
    );
    return rows.length;
  }

  async function deleteVendors(): Promise<void> {
    await prisma.$executeRawUnsafe(
      `DELETE FROM vendors WHERE tenant_id IN ($1, $2)`,
      tenantA.tenantId,
      tenantB.tenantId,
    );
  }

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenantA = await createTestTenant(prisma, 'aut1833-mig-a');
    tenantB = await createTestTenant(prisma, 'aut1833-mig-b');
  });

  afterAll(async () => {
    if (!app) return;
    try {
      await deleteVendors();
      await prisma.$executeRawUnsafe(MIGRATION_SQL);
      for (const tenant of [tenantA, tenantB]) {
        if (tenant) await cleanupTestTenantGraph(prisma, tenant.tenantId);
      }
    } finally {
      await teardownTestApp(app, prisma);
    }
  });

  it('reports existing duplicates without aborting, keeps the rows and skips the index', async () => {
    await prisma.$executeRawUnsafe(`DROP INDEX IF EXISTS "${INDEX}"`);
    try {
      await addVendor(tenantA, 'VEND-BOS');
      await addVendor(tenantA, 'vend-bos ');
      await addVendor(tenantB, 'VEND-BOS');
      const beforeA = await accountNumbersOf(tenantA);

      await expect(
        prisma.$executeRawUnsafe(MIGRATION_SQL),
      ).resolves.toBeDefined();

      expect(await indexCount()).toBe(0);
      expect(await accountNumbersOf(tenantA)).toEqual(beforeA);
      expect(await accountNumbersOf(tenantB)).toEqual(['VEND-BOS']);
    } finally {
      await deleteVendors();
    }
  });

  it('on clean data creates the index, which rejects a case or whitespace variant per tenant only', async () => {
    await prisma.$executeRawUnsafe(MIGRATION_SQL);
    expect(await indexCount()).toBe(1);

    await addVendor(tenantA, 'IDX-1');
    await expect(addVendor(tenantA, ' idx-1')).rejects.toThrow();
    await expect(addVendor(tenantB, 'idx-1')).resolves.toEqual(
      expect.any(String),
    );
  });
});
