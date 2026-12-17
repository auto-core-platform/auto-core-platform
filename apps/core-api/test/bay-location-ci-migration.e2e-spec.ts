import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const MIGRATION_SQL = readFileSync(
  resolve(
    process.cwd(),
    'prisma/migrations/20261213110000_aut2152_case_insensitive_bay_name_location_code/migration.sql',
  ),
  'utf8',
);
const BAY_INDEX = 'bays_tenant_id_site_id_name_ci_key';
const LOCATION_INDEX = 'storage_locations_tenant_id_site_id_code_ci_key';
const CONFLICT_CHECK = MIGRATION_SQL.slice(
  0,
  MIGRATION_SQL.indexOf('-- Codes are stored trimmed'),
);
const statements = (sql: string) =>
  sql
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.replace(/--.*$/gm, '').trim() !== '');
const NORMALISE = statements(
  MIGRATION_SQL.slice(
    MIGRATION_SQL.indexOf('-- Codes are stored trimmed'),
    MIGRATION_SQL.indexOf('CREATE UNIQUE INDEX'),
  ),
);
// AUT-2555 replaced the location index by a partial one; the bay index stays as created here.
const LOCATION_ACTIVE_INDEX =
  'storage_locations_tenant_id_site_id_code_active_key';
const CREATE_INDEXES = [
  ...statements(
    MIGRATION_SQL.slice(MIGRATION_SQL.indexOf('CREATE UNIQUE INDEX')),
  ).filter((sql) => !sql.includes(LOCATION_INDEX)),
  `CREATE UNIQUE INDEX "${LOCATION_ACTIVE_INDEX}" ON "storage_locations" ("tenant_id", "site_id", upper("code")) WHERE "deletedAt" IS NULL`,
];

// Drops/recreates global indexes and runs the migration UPDATEs over the shared
// e2e DB: relies on serial execution (jest-e2e maxWorkers: 1).
describe('AUT-2152 bay name / location code migration (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  let siteA: string;
  let siteB: string;

  const dropIndexes = async () => {
    await prisma.$executeRawUnsafe(`DROP INDEX IF EXISTS "${BAY_INDEX}"`);
    await prisma.$executeRawUnsafe(`DROP INDEX IF EXISTS "${LOCATION_INDEX}"`);
    await prisma.$executeRawUnsafe(
      `DROP INDEX IF EXISTS "${LOCATION_ACTIVE_INDEX}"`,
    );
  };

  const restoreIndexes = async () => {
    await dropIndexes();
    for (const sql of CREATE_INDEXES) await prisma.$executeRawUnsafe(sql);
  };

  const clearRows = async () => {
    for (const tenant of [tenantA, tenantB]) {
      await prisma.$executeRawUnsafe(
        `DELETE FROM bays WHERE tenant_id = $1`,
        tenant.tenantId,
      );
      await prisma.$executeRawUnsafe(
        `DELETE FROM storage_locations WHERE tenant_id = $1 AND code ILIKE 'zz-%'`,
        tenant.tenantId,
      );
    }
  };

  const addBay = (tenant: TestTenantResult, siteId: string, name: string) =>
    createTenantAwarePrisma(prisma, tenant.tenantId).bay.create({
      data: { tenant_id: tenant.tenantId, site_id: siteId, name },
    });

  const addLocation = (
    tenant: TestTenantResult,
    siteId: string,
    code: string,
  ) =>
    createTenantAwarePrisma(prisma, tenant.tenantId).storageLocation.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        code,
        name: code,
        type: 'warehouse',
      },
    });

  const runCheck = async (): Promise<Error | null> =>
    prisma
      .$executeRawUnsafe(CONFLICT_CHECK)
      .then(() => null)
      .catch((e: unknown) => e as Error);

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenantA = await createTestTenant(prisma, 'aut2152-mig-a');
    tenantB = await createTestTenant(prisma, 'aut2152-mig-b');
    siteA = await resolveTestMainSiteId(prisma, tenantA.tenantId);
    siteB = await resolveTestMainSiteId(prisma, tenantB.tenantId);
  });

  afterAll(async () => {
    if (!app) return;
    try {
      await clearRows();
      await restoreIndexes();
      for (const tenant of [tenantA, tenantB]) {
        if (tenant) await cleanupTestTenantGraph(prisma, tenant.tenantId);
      }
    } finally {
      await teardownTestApp(app, prisma);
    }
  });

  afterEach(async () => {
    await clearRows();
    await restoreIndexes();
  });

  it('aborts when bay names collide case- and whitespace-insensitively within one site', async () => {
    await dropIndexes();
    await addBay(tenantA, siteA, 'Bühne 3');
    await addBay(tenantA, siteA, 'bühne 3 ');

    const error = await runCheck();

    expect(error).not.toBeNull();
    expect(error?.message).toContain('AUT-2152: duplicate bay names');
    expect(error?.message).toContain(tenantA.tenantId);
  });

  it('aborts when location codes collide case-insensitively within one site', async () => {
    await dropIndexes();
    await addLocation(tenantA, siteA, 'ZZ-1');
    await addLocation(tenantA, siteA, 'zz-1');

    const error = await runCheck();

    expect(error).not.toBeNull();
    expect(error?.message).toContain('AUT-2152: duplicate location codes');
    expect(error?.message).toContain('ZZ-1');
  });

  it('passes when the same values live in different sites or tenants, then upper-cases codes and trims names', async () => {
    await dropIndexes();
    await addBay(tenantA, siteA, 'Bühne 3');
    await addBay(tenantB, siteB, 'bühne 3 ');
    await addLocation(tenantA, siteA, 'ZZ-1');
    await addLocation(tenantB, siteB, 'zz-1');

    expect(await runCheck()).toBeNull();
    for (const sql of NORMALISE) await prisma.$executeRawUnsafe(sql);

    const codes = await prisma.$queryRawUnsafe<{ code: string }[]>(
      `SELECT code FROM storage_locations WHERE code ILIKE 'zz-%' ORDER BY code`,
    );
    expect(codes.map((row) => row.code)).toEqual(['ZZ-1', 'ZZ-1']);
    const bays = await prisma.$queryRawUnsafe<{ name: string }[]>(
      `SELECT name FROM bays WHERE tenant_id = $1`,
      tenantB.tenantId,
    );
    expect(bays.map((row) => row.name)).toEqual(['bühne 3']);
  });

  it('the created indexes reject case variants per site only', async () => {
    await addBay(tenantA, siteA, 'Bühne 3');
    await expect(addBay(tenantA, siteA, ' BÜHNE 3')).rejects.toMatchObject({
      code: 'P2002',
    });
    await expect(addBay(tenantB, siteB, 'bühne 3')).resolves.toMatchObject({
      name: 'bühne 3',
    });

    await addLocation(tenantA, siteA, 'ZZ-1');
    await expect(addLocation(tenantA, siteA, 'zz-1')).rejects.toMatchObject({
      code: 'P2002',
    });
    await expect(addLocation(tenantB, siteB, 'zz-1')).resolves.toMatchObject({
      code: 'zz-1',
    });
  });
});
