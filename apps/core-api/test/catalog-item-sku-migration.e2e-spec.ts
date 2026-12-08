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
    'prisma/migrations/20261208140000_aut1461_catalog_item_sku_ci_unique/migration.sql',
  ),
  'utf8',
);
const INDEX = 'catalog_items_tenant_id_sku_ci_key';
const CONFLICT_CHECK = MIGRATION_SQL.slice(
  0,
  MIGRATION_SQL.indexOf('CREATE UNIQUE INDEX'),
);
const CREATE_INDEX = MIGRATION_SQL.slice(
  MIGRATION_SQL.indexOf('CREATE UNIQUE INDEX'),
);

describe('AUT-1461 catalog item SKU migration (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;

  async function addItem(
    tenant: TestTenantResult,
    sku: string,
  ): Promise<string> {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    const item = await runWithTenantContext(tenant.tenantId, () =>
      tenantPrisma.catalogItem.create({
        data: {
          tenant_id: tenant.tenantId,
          sku,
          name: `Item ${sku}`,
          retail_price: 1,
        },
      }),
    );
    return item.id;
  }

  async function skusOf(tenant: TestTenantResult): Promise<string[]> {
    const rows = await prisma.$queryRawUnsafe<{ sku: string }[]>(
      `SELECT sku FROM catalog_items WHERE tenant_id = $1 ORDER BY sku`,
      tenant.tenantId,
    );
    return rows.map((row) => row.sku);
  }

  async function restoreIndex(): Promise<void> {
    await prisma.$executeRawUnsafe(`DROP INDEX IF EXISTS "${INDEX}"`);
    await prisma.$executeRawUnsafe(CREATE_INDEX);
  }

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenantA = await createTestTenant(prisma, 'aut1461-mig-a');
    tenantB = await createTestTenant(prisma, 'aut1461-mig-b');
  });

  afterAll(async () => {
    if (!app) return;
    try {
      await restoreIndex();
      for (const tenant of [tenantA, tenantB]) {
        if (tenant) await cleanupTestTenantGraph(prisma, tenant.tenantId);
      }
    } finally {
      await teardownTestApp(app, prisma);
    }
  });

  it('aborts with the conflicting SKUs of the affected tenant only and leaves the rows unchanged', async () => {
    await prisma.$executeRawUnsafe(`DROP INDEX IF EXISTS "${INDEX}"`);
    try {
      await addItem(tenantA, 'OF-1007-MAH');
      await addItem(tenantA, 'of-1007-mah ');
      await addItem(tenantB, 'OF-1007-MAH');
      const beforeA = await skusOf(tenantA);

      const error: unknown = await prisma
        .$executeRawUnsafe(CONFLICT_CHECK)
        .then(() => null)
        .catch((e: unknown) => e);

      expect(error).not.toBeNull();
      const message = String((error as Error).message);
      expect(message).toContain('AUT-1461');
      expect(message).toContain(tenantA.tenantId);
      expect(message).toContain('OF-1007-MAH');
      expect(message).toContain('of-1007-mah ');
      expect(message).toContain(' | ');
      expect(message).not.toContain(tenantB.tenantId);
      expect(await skusOf(tenantA)).toEqual(beforeA);
      expect(await skusOf(tenantB)).toEqual(['OF-1007-MAH']);
    } finally {
      await prisma.$executeRawUnsafe(
        `DELETE FROM catalog_items WHERE tenant_id IN ($1, $2)`,
        tenantA.tenantId,
        tenantB.tenantId,
      );
      await restoreIndex();
    }
  });

  it('on clean data the check passes and the index rejects a case or whitespace variant per tenant only', async () => {
    await expect(
      prisma.$executeRawUnsafe(CONFLICT_CHECK),
    ).resolves.toBeDefined();
    const indexes = await prisma.$queryRawUnsafe<{ indexname: string }[]>(
      `SELECT indexname FROM pg_indexes WHERE indexname = $1`,
      INDEX,
    );
    expect(indexes).toHaveLength(1);

    await addItem(tenantA, 'IDX-1');
    await expect(addItem(tenantA, ' idx-1')).rejects.toThrow();
    await expect(addItem(tenantB, 'idx-1')).resolves.toEqual(
      expect.any(String),
    );
  });
});
