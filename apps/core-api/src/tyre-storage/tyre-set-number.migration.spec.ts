import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migrationSql = readFileSync(
  resolve(
    import.meta.dirname,
    '../../prisma/migrations/20261205140000_aut1199_tyre_set_number_scanner_damages/migration.sql',
  ),
  'utf8',
);

describe('AUT-1199 tyre set number migration', () => {
  it('backfills TS-NNNNNN per tenant in creation order', () => {
    expect(migrationSql).toMatch(
      /ROW_NUMBER\(\) OVER \(PARTITION BY "tenant_id" ORDER BY "createdAt", "id"\)/,
    );
    expect(migrationSql).toMatch(/'TS-' \|\| LPAD\(r\.rn::text, 6, '0'\)/);
  });

  it('seeds the tenant counter from the backfilled count', () => {
    expect(migrationSql).toMatch(/INSERT INTO "tyre_set_sequences"/);
    expect(migrationSql).toMatch(/COUNT\(\*\)::int/);
    expect(migrationSql).toMatch(/GROUP BY "tenant_id"/);
  });

  it('enforces NOT NULL and a unique number per tenant after the backfill', () => {
    const backfill = migrationSql.indexOf('UPDATE "tyre_sets"');
    const notNull = migrationSql.indexOf(
      'ALTER COLUMN "number" SET NOT NULL',
    );
    expect(backfill).toBeGreaterThan(-1);
    expect(notNull).toBeGreaterThan(backfill);
    expect(migrationSql).toMatch(
      /CREATE UNIQUE INDEX "tyre_sets_tenant_id_number_key" ON "tyre_sets"\("tenant_id", "number"\)/,
    );
  });

  it('adds the SCANNER source and the per-wheel damages column', () => {
    expect(migrationSql).toMatch(
      /ALTER TYPE "TyreMeasurementSource" ADD VALUE IF NOT EXISTS 'SCANNER'/,
    );
    expect(migrationSql).toMatch(
      /ADD COLUMN "damages" TEXT\[\] DEFAULT ARRAY\[\]::TEXT\[\]/,
    );
  });
});
