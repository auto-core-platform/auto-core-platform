import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';

const MIGRATION_SQL = readFileSync(
  resolve(
    process.cwd(),
    'prisma/migrations/20261209150000_aut1832_vendor_email_account_optional/migration.sql',
  ),
  'utf8',
);
const UPDATE_STATEMENTS = MIGRATION_SQL.split(';')
  .map((statement) => statement.trim())
  .filter((statement) => /^(--[^\n]*\n)*\s*UPDATE "vendors"/.test(statement));

interface Row {
  tenant_id: string;
  name: string;
  email: string | null;
}

const PLACEHOLDER_A =
  'migration-3f0c1f6b8f0f4c0e9d2b7a5e4c1d8f6a2b9e7c5d3a1f0e8d6c4b2a09f7e5d3c1@example.invalid';
const PLACEHOLDER_B =
  'migration-a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90@example.invalid';

describe('AUT-1832 vendor placeholder email cleanup migration (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await teardownTestApp(app, prisma);
  });

  it('WHEN the migration runs THEN only migration-*@example.invalid emails become NULL in every tenant and real addresses stay', async () => {
    expect(UPDATE_STATEMENTS).toHaveLength(1);

    const rows = await prisma.$transaction(async (tx) => {
      // A temp table shadows vendors inside this transaction only,
      // so real rows of other suites are never touched.
      await tx.$executeRawUnsafe(`
        CREATE TEMP TABLE vendors (
          tenant_id text NOT NULL,
          name text NOT NULL,
          email text
        ) ON COMMIT DROP`);
      await tx.$executeRawUnsafe(`
        INSERT INTO vendors VALUES
          ('t-a', 'placeholder-a', '${PLACEHOLDER_A}'),
          ('t-a', 'real-a', 'orders@autoteile-sued.example'),
          ('t-b', 'placeholder-b', '${PLACEHOLDER_B}'),
          ('t-b', 'real-b', 'info@teile-gmbh.example')`);
      for (const statement of UPDATE_STATEMENTS) {
        await tx.$executeRawUnsafe(statement);
      }
      return tx.$queryRawUnsafe<Row[]>(
        `SELECT tenant_id, name, email FROM vendors ORDER BY name`,
      );
    });

    expect(rows).toEqual([
      { tenant_id: 't-a', name: 'placeholder-a', email: null },
      { tenant_id: 't-b', name: 'placeholder-b', email: null },
      { tenant_id: 't-a', name: 'real-a', email: 'orders@autoteile-sued.example' },
      { tenant_id: 't-b', name: 'real-b', email: 'info@teile-gmbh.example' },
    ]);
  });
});
