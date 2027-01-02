import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('AUT-1717 vehicle sale role snapshot migration', () => {
  const sql = readFileSync(
    join(
      process.cwd(),
      'prisma',
      'migrations',
      '20261209130000_aut1717_vehicle_sale_inventory_role_snapshot',
      'migration.sql',
    ),
    'utf8',
  );

  it('adds a nullable role column', () => {
    expect(sql).toMatch(
      /ADD COLUMN "inventory_role_snapshot" "VehicleInventoryRole";/,
    );
  });

  it('backfills only invoiced sales that have no snapshot with USED', () => {
    expect(sql).toContain(
      `UPDATE "vehicle_sales" SET "inventory_role_snapshot" = 'USED' WHERE "status" = 'INVOICED' AND "inventory_role_snapshot" IS NULL;`,
    );
  });
});
