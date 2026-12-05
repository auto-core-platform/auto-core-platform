import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { formatTyreSetNumber } from '../src/tyre-storage/tyre-set-number.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';

const MIGRATION_SQL = readFileSync(
  resolve(
    process.cwd(),
    'prisma/migrations/20261205140000_aut1199_tyre_set_number_scanner_damages/migration.sql',
  ),
  'utf8',
);

function statementStartingWith(prefix: RegExp): string {
  const match = MIGRATION_SQL.match(new RegExp(`${prefix.source}[\\s\\S]+?;\\n`));
  if (!match) throw new Error(`Statement ${prefix} not found in migration.sql`);
  return match[0].trim();
}

const BACKFILL = statementStartingWith(/UPDATE\s+"tyre_sets"/);
const SEED_SEQUENCES = statementStartingWith(
  /INSERT\s+INTO\s+"tyre_set_sequences"/,
);

type NumberRow = { tenant_id: string; id: string; number: string };

describe('AUT-1199 tyre set number backfill (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await teardownTestApp(app, prisma);
  });

  it('WHEN the migration runs on existing data THEN every set has a unique number per tenant in creation order and the counter equals the set count', async () => {
    // Temp tables shadow the real ones for this transaction only, so shared e2e data is untouched.
    const { rows, sequences } = await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        `CREATE TEMP TABLE "tyre_sets" (LIKE public."tyre_sets" INCLUDING DEFAULTS) ON COMMIT DROP`,
      );
      await tx.$executeRawUnsafe(
        `CREATE TEMP TABLE "tyre_set_sequences" (LIKE public."tyre_set_sequences" INCLUDING DEFAULTS) ON COMMIT DROP`,
      );
      await tx.$executeRawUnsafe(
        `ALTER TABLE pg_temp."tyre_sets" ALTER COLUMN "number" DROP NOT NULL`,
      );
      // Inserted newest-first so insertion order differs from creation order.
      await tx.$executeRawUnsafe(`
        INSERT INTO pg_temp."tyre_sets" ("id", "tenant_id", "customer_id", "site_id", "label", "season", "createdAt", "updatedAt")
        VALUES
          ('c3', 'tenant-a', 'c', 's', 'third', 'WINTER', NOW() - INTERVAL '3 days', NOW()),
          ('a1', 'tenant-a', 'c', 's', 'first', 'WINTER', NOW() - INTERVAL '5 days', NOW()),
          ('b1', 'tenant-b', 'c', 's', 'only', 'SUMMER', NOW() - INTERVAL '2 days', NOW()),
          ('b2', 'tenant-b', 'c', 's', 'later', 'SUMMER', NOW() - INTERVAL '1 day', NOW()),
          ('b0', 'tenant-b', 'c', 's', 'earlier', 'SUMMER', NOW() - INTERVAL '4 days', NOW()),
          ('a2', 'tenant-a', 'c', 's', 'second', 'WINTER', NOW() - INTERVAL '4 days 12 hours', NOW())
      `);
      await tx.$executeRawUnsafe(BACKFILL);
      await tx.$executeRawUnsafe(SEED_SEQUENCES);
      return {
        rows: await tx.$queryRawUnsafe<NumberRow[]>(
          `SELECT "tenant_id", "id", "number" FROM pg_temp."tyre_sets" ORDER BY "tenant_id", "createdAt"`,
        ),
        sequences: await tx.$queryRawUnsafe<
          { tenant_id: string; current: number }[]
        >(
          `SELECT "tenant_id", "current" FROM pg_temp."tyre_set_sequences" ORDER BY "tenant_id"`,
        ),
      };
    });

    expect(rows.map((row) => [row.tenant_id, row.id, row.number])).toEqual([
      ['tenant-a', 'a1', 'TS-000001'],
      ['tenant-a', 'a2', 'TS-000002'],
      ['tenant-a', 'c3', 'TS-000003'],
      ['tenant-b', 'b0', 'TS-000001'],
      ['tenant-b', 'b1', 'TS-000002'],
      ['tenant-b', 'b2', 'TS-000003'],
    ]);
    const pairs = rows.map((row) => `${row.tenant_id}/${row.number}`);
    expect(new Set(pairs).size).toBe(pairs.length);
    expect(sequences).toEqual([
      { tenant_id: 'tenant-a', current: 3 },
      { tenant_id: 'tenant-b', current: 3 },
    ]);
    // The next service-created set continues after the backfilled ones.
    expect(formatTyreSetNumber(sequences[0].current + 1)).toBe('TS-000004');
  });
});
