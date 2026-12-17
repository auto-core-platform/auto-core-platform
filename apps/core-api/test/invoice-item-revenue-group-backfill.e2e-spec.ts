import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  REVENUE_GROUP_BACKFILL_COUNT_SQL,
  REVENUE_GROUP_BACKFILL_SQL,
} from '../scripts/invoice-item-revenue-group-backfill.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';

type LineRow = { id: string; revenue_group_id: number | null };

describe('AUT-2595 invoice item revenue group backfill (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await teardownTestApp(app, prisma);
  });

  it('WHEN the backfill runs THEN lines get the id of the same-named group of their tenant, the rest stay NULL and are counted', async () => {
    const { rows, counts } = await prisma.$transaction(async (tx) => {
      // Temp tables shadow the real ones for this transaction only, so shared e2e data is untouched.
      for (const table of ['invoice_items', 'revenue_groups']) {
        await tx.$executeRawUnsafe(
          `CREATE TEMP TABLE "${table}" (LIKE public."${table}" INCLUDING DEFAULTS) ON COMMIT DROP`,
        );
        await tx.$executeRawUnsafe(`
          DO $$ DECLARE a record; BEGIN
            FOR a IN SELECT attname FROM pg_attribute
              WHERE attrelid = 'pg_temp."${table}"'::regclass AND attnum > 0 AND NOT attisdropped AND attnotnull
            LOOP EXECUTE format('ALTER TABLE pg_temp."${table}" ALTER COLUMN %I DROP NOT NULL', a.attname); END LOOP;
          END $$`);
      }
      await tx.$executeRawUnsafe(`
        INSERT INTO pg_temp."revenue_groups" ("id", "tenant_id", "name")
        VALUES
          (1, 'tenant-a', 'Services / Labor 20%'),
          (2, 'tenant-a', 'Parts / Goods 20%'),
          (3, 'tenant-b', 'Foreign Group 20%')`);
      await tx.$executeRawUnsafe(`
        INSERT INTO pg_temp."invoice_items" ("id", "tenant_id", "revenue_group_name", "revenue_group_id")
        VALUES
          ('match-labor', 'tenant-a', 'Services / Labor 20%', NULL),
          ('match-parts', 'tenant-a', 'Parts / Goods 20%', NULL),
          ('english-fixed-name', 'tenant-a', 'Vehicle used (margin)', NULL),
          ('other-tenant-name', 'tenant-a', 'Foreign Group 20%', NULL),
          ('no-name', 'tenant-a', NULL, NULL),
          ('already-set', 'tenant-a', 'Services / Labor 20%', 2),
          ('same-name-other-tenant', 'tenant-b', 'Services / Labor 20%', NULL)`);
      const [counts] = await tx.$queryRawUnsafe<
        Array<{ matched: number; unmatched: number }>
      >(REVENUE_GROUP_BACKFILL_COUNT_SQL, null);
      await tx.$executeRawUnsafe(REVENUE_GROUP_BACKFILL_SQL, null);
      const rows = await tx.$queryRawUnsafe<LineRow[]>(
        `SELECT "id", "revenue_group_id" FROM pg_temp."invoice_items" ORDER BY "id"`,
      );
      return { rows, counts };
    });

    const idOf = (id: string) =>
      rows.find((row) => row.id === id)?.revenue_group_id ?? null;
    expect(idOf('match-labor')).toBe(1);
    expect(idOf('match-parts')).toBe(2);
    expect(idOf('english-fixed-name')).toBeNull();
    expect(idOf('other-tenant-name')).toBeNull();
    expect(idOf('no-name')).toBeNull();
    expect(idOf('already-set')).toBe(2);
    expect(idOf('same-name-other-tenant')).toBeNull();
    // matched: match-labor, match-parts; unmatched named lines: english, other-tenant, same-name-other-tenant.
    expect(counts).toEqual({ matched: 2, unmatched: 3 });
  });
});
