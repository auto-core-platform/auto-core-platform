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
    'prisma/migrations/20261205190000_aut1079_dunning_levels/migration.sql',
  ),
  'utf8',
);
const ADD_COLUMN_STATEMENTS = MIGRATION_SQL.split('\n')
  .filter((line) =>
    line.startsWith('ALTER TABLE "finance_settings" ADD COLUMN'),
  )
  .map((line) => line.replace(/;$/, ''));
const NEW_COLUMNS = ['dunning_enabled', 'dunning_b2b_flat_fee_enabled'];
const PROBE = 'finance_settings_aut1079_probe';
const LOCK_DATE = new Date(Date.UTC(new Date().getUTCFullYear() - 1, 0, 31));

describe('AUT-1079 dunning migration (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    tenant = await createTestTenant(prisma, 'aut1079-mig');
  });

  afterAll(async () => {
    if (!app) return;
    try {
      await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS "${PROBE}"`);
      if (tenant) await cleanupTestTenantGraph(prisma, tenant.tenantId);
    } finally {
      await teardownTestApp(app, prisma);
    }
  });

  it('adds the columns without touching existing finance_settings rows: existing tenants end up with the flag off', async () => {
    expect(ADD_COLUMN_STATEMENTS).toHaveLength(NEW_COLUMNS.length);
    const tenantPrisma = createTenantAwarePrisma(prisma, tenant.tenantId);
    await runWithTenantContext(tenant.tenantId, () =>
      tenantPrisma.financeSettings.upsert({
        where: { tenant_id: tenant.tenantId },
        update: {
          invoice_prefix: 'MIG-{YYYY}-',
          bank_reconciliation_enabled: true,
          lock_date: LOCK_DATE,
        },
        create: {
          tenant_id: tenant.tenantId,
          workshop_order_prefix: 'WO-2026-',
          invoice_prefix: 'MIG-{YYYY}-',
          bank_reconciliation_enabled: true,
          lock_date: LOCK_DATE,
        },
      }),
    );

    // Pre-migration state of the existing row: a copy of it without the new columns (isolated from live tables).
    const columns = await prisma.$queryRawUnsafe<{ column_name: string }[]>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'finance_settings' AND column_name <> ALL($1::text[]) ORDER BY ordinal_position`,
      NEW_COLUMNS,
    );
    const list = columns.map((c) => `"${c.column_name}"`).join(', ');
    await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS "${PROBE}"`);
    await prisma.$executeRawUnsafe(
      `CREATE TABLE "${PROBE}" AS SELECT ${list} FROM "finance_settings" WHERE "tenant_id" = '${tenant.tenantId}'`,
    );
    const before = await prisma.$queryRawUnsafe<Record<string, unknown>[]>(
      `SELECT * FROM "${PROBE}"`,
    );
    expect(before).toHaveLength(1);
    expect(before[0]).not.toHaveProperty('dunning_enabled');

    for (const statement of ADD_COLUMN_STATEMENTS) {
      await prisma.$executeRawUnsafe(
        statement.replace('"finance_settings"', `"${PROBE}"`),
      );
    }

    const after = await prisma.$queryRawUnsafe<Record<string, unknown>[]>(
      `SELECT * FROM "${PROBE}"`,
    );
    expect(after).toHaveLength(1);
    expect(after[0].dunning_enabled).toBe(false);
    expect(after[0].dunning_b2b_flat_fee_enabled).toBe(true);
    expect(after[0].invoice_prefix).toBe('MIG-{YYYY}-');
    expect(after[0].bank_reconciliation_enabled).toBe(true);
    expect(after[0].lock_date).toEqual(LOCK_DATE);
    const { dunning_enabled, dunning_b2b_flat_fee_enabled, ...preserved } =
      after[0];
    expect([dunning_enabled, dunning_b2b_flat_fee_enabled]).toEqual([
      false,
      true,
    ]);
    expect(preserved).toEqual(before[0]);
  });

  it('is non-destructive: the migration only adds columns and a table', () => {
    const forbidden = /\b(DROP|DELETE|TRUNCATE|UPDATE)\b/i;
    const statements = MIGRATION_SQL.replace(/^--.*$/gm, '').replace(
      /ON (DELETE|UPDATE) \w+/g,
      '',
    );
    expect(statements).not.toMatch(forbidden);
  });
});
