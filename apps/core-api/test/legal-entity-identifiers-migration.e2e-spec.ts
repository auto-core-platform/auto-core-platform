import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const MIGRATION_SQL = readFileSync(
  resolve(
    process.cwd(),
    'prisma/migrations/20261212120000_aut1662_normalize_legal_entity_identifiers/migration.sql',
  ),
  'utf8',
);
const STATEMENTS = MIGRATION_SQL.split(';')
  .map((part) =>
    part
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n')
      .trim(),
  )
  .filter((statement) => statement.length > 0);

describe('AUT-1662 legal entity UID/BIC backfill migration (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenantA = await createTestTenant(prisma, 'aut1662-mig-a');
    tenantB = await createTestTenant(prisma, 'aut1662-mig-b');
  });

  afterAll(async () => {
    if (!app) return;
    try {
      if (tenantA) await cleanupTestTenantGraph(prisma, tenantA.tenantId);
      if (tenantB) await cleanupTestTenantGraph(prisma, tenantB.tenantId);
    } finally {
      await teardownTestApp(app, prisma);
    }
  });

  async function entityOf(tenant: TestTenantResult) {
    return createTenantAwarePrisma(prisma, tenant.tenantId).legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  async function seedRaw(
    entityId: string,
    vatId: string | null,
    bic: string | null,
  ) {
    await prisma.$executeRawUnsafe(
      `UPDATE "legal_entities" SET "vat_id" = $1, "bic" = $2 WHERE "id" = $3::uuid`,
      vatId,
      bic,
      entityId,
    );
  }

  it('compacts and uppercases spaced UID/BIC per row, keeps compact rows and tenant_id', async () => {
    const entityA = await entityOf(tenantA);
    const entityB = await entityOf(tenantB);
    await seedRaw(entityA.id, 'atu 1234 5678', 'bkau at 22');
    await seedRaw(entityB.id, 'ATU 8765 4321', '   ');

    expect(STATEMENTS).toHaveLength(2);
    for (const statement of STATEMENTS) {
      await prisma.$executeRawUnsafe(statement);
    }

    const migratedA = await entityOf(tenantA);
    const migratedB = await entityOf(tenantB);
    expect(migratedA.vat_id).toBe('ATU12345678');
    expect(migratedA.bic).toBe('BKAUAT22');
    expect(migratedA.tenant_id).toBe(tenantA.tenantId);
    expect(migratedB.vat_id).toBe('ATU87654321');
    expect(migratedB.bic).toBeNull();
    expect(migratedB.tenant_id).toBe(tenantB.tenantId);
  });

  it('leaves already compact values unchanged', async () => {
    const entity = await entityOf(tenantA);
    await seedRaw(entity.id, 'ATU12345678', 'BKAUAT22');

    for (const statement of STATEMENTS) {
      await prisma.$executeRawUnsafe(statement);
    }

    const after = await entityOf(tenantA);
    expect(after.vat_id).toBe('ATU12345678');
    expect(after.bic).toBe('BKAUAT22');
  });
});
