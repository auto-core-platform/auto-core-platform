import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';

const MIGRATION_SQL = readFileSync(
  resolve(
    process.cwd(),
    'prisma/migrations/20261211120000_aut2148_vehicle_make_brand_backfill/migration.sql',
  ),
  'utf8',
);
const BACKFILL = MIGRATION_SQL.match(/UPDATE\s+"vehicles"[\s\S]+?;\n/)?.[0];

type LinkRow = { id: string; make_brand_id: number | null };

describe('AUT-2148 vehicle make brand backfill (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await teardownTestApp(app, prisma);
  });

  it('WHEN the migration runs THEN vehicles are linked by name or alias within their tenant and everything else is untouched', async () => {
    expect(BACKFILL).toBeDefined();
    const rows = await prisma.$transaction(async (tx) => {
      // Temp tables shadow the real ones for this transaction only, so shared e2e data is untouched.
      for (const table of ['vehicles', 'brands', 'vehicle_make_aliases']) {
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
        INSERT INTO pg_temp."brands" ("id", "tenant_id", "name", "normalized_name", "is_vehicle_make")
        VALUES
          (1, 'tenant-a', 'Skoda', 'SKODA', true),
          (2, 'tenant-a', 'Cupra', 'CUPRA', true),
          (3, 'tenant-b', 'Foreign', 'FOREIGN', true),
          (4, 'tenant-a', 'Zubehoer', 'ZUBEHOER', false),
          (5, 'tenant-a', 'Seat', 'SEAT', true),
          (6, 'tenant-a', 'Alias Winner', 'ALIASWINNER', true)`);
      await tx.$executeRawUnsafe(`
        INSERT INTO pg_temp."vehicle_make_aliases" ("id", "tenant_id", "alias_normalized", "brand_id")
        VALUES
          ('al1', 'tenant-a', 'CUPRAOFFICIAL', 2),
          ('al2', 'tenant-a', 'SEAT', 6)`);
      await tx.$executeRawUnsafe(`
        INSERT INTO pg_temp."vehicles" ("id", "tenant_id", "make", "make_brand_id")
        VALUES
          ('by-name-accent', 'tenant-a', 'Škoda', NULL),
          ('by-name-plain', 'tenant-a', 'skoda', NULL),
          ('by-alias', 'tenant-a', 'Cupra-Official', NULL),
          ('other-tenant-brand', 'tenant-a', 'Foreign', NULL),
          ('unknown', 'tenant-a', 'Unbekannt', NULL),
          ('already-linked', 'tenant-a', 'Skoda', 2),
          ('not-a-make', 'tenant-a', 'Zubehoer', NULL),
          ('alias-beats-name', 'tenant-a', 'Seat', NULL),
          ('brand-only-in-other-tenant', 'tenant-b', 'Skoda', NULL)`);
      await tx.$executeRawUnsafe(BACKFILL!);
      return tx.$queryRawUnsafe<LinkRow[]>(
        `SELECT "id", "make_brand_id" FROM pg_temp."vehicles" ORDER BY "id"`,
      );
    });

    const linkOf = (id: string) =>
      rows.find((row) => row.id === id)?.make_brand_id ?? null;
    expect(linkOf('by-name-accent')).toBe(1);
    expect(linkOf('by-name-plain')).toBe(1);
    expect(linkOf('by-alias')).toBe(2);
    expect(linkOf('other-tenant-brand')).toBeNull();
    expect(linkOf('unknown')).toBeNull();
    expect(linkOf('already-linked')).toBe(2);
    expect(linkOf('not-a-make')).toBeNull();
    expect(linkOf('alias-beats-name')).toBe(6);
    expect(linkOf('brand-only-in-other-tenant')).toBeNull();
  });
});
