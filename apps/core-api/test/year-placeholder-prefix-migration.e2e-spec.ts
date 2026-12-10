import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';

const MIGRATION_SQL = readFileSync(
  resolve(
    process.cwd(),
    'prisma/migrations/20261209110000_aut1631_year_placeholder_number_prefixes/migration.sql',
  ),
  'utf8',
);
const UPDATE_STATEMENTS = MIGRATION_SQL.split(';')
  .map((statement) => statement.trim())
  .filter((statement) => statement.startsWith('UPDATE "finance_settings"'));

interface Row {
  tenant_id: string;
  sales_order_prefix: string;
  next_sales_order_number: number;
  vehicle_purchase_prefix: string;
  vehicle_sale_prefix: string;
  stock_transfer_prefix: string;
  next_stock_transfer_number: number;
}

describe('AUT-1631 year placeholder prefix migration (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await teardownTestApp(app, prisma);
  });

  it('WHEN the migration runs on existing tenants THEN legacy year prefixes become {YYYY}, custom prefixes and counters stay, tenants stay isolated', async () => {
    expect(UPDATE_STATEMENTS).toHaveLength(4);

    const rows = await prisma.$transaction(async (tx) => {
      // A temp table shadows finance_settings inside this transaction only,
      // so the real rows of other suites are never touched.
      await tx.$executeRawUnsafe(`
        CREATE TEMP TABLE finance_settings (
          tenant_id text PRIMARY KEY,
          sales_order_prefix text NOT NULL,
          next_sales_order_number int NOT NULL,
          vehicle_purchase_prefix text NOT NULL,
          vehicle_sale_prefix text NOT NULL,
          stock_transfer_prefix text NOT NULL,
          next_stock_transfer_number int NOT NULL
        ) ON COMMIT DROP`);
      await tx.$executeRawUnsafe(`
        INSERT INTO finance_settings VALUES
          ('t-legacy-a', 'SO-2026-', 1042, 'VP-2026-', 'VS-2026-', 'TR-2025-', 17),
          ('t-legacy-b', 'SO-2025-', 1500, 'VP-2025-', 'VS-2025-', 'TR-2026-', 9),
          ('t-custom', 'ORD-VIE-', 77, 'EK-', 'VK-', 'MOVE-VIE-', 5)`);
      for (const statement of UPDATE_STATEMENTS) {
        await tx.$executeRawUnsafe(statement);
      }
      return tx.$queryRawUnsafe<Row[]>(
        `SELECT * FROM finance_settings ORDER BY tenant_id`,
      );
    });

    const byTenant = Object.fromEntries(rows.map((r) => [r.tenant_id, r]));
    expect(byTenant['t-legacy-a']).toEqual({
      tenant_id: 't-legacy-a',
      sales_order_prefix: 'SO-{YYYY}-',
      next_sales_order_number: 1042,
      vehicle_purchase_prefix: 'VP-{YYYY}-',
      vehicle_sale_prefix: 'VS-{YYYY}-',
      stock_transfer_prefix: 'TR-{YYYY}-',
      next_stock_transfer_number: 17,
    });
    expect(byTenant['t-legacy-b']).toEqual({
      tenant_id: 't-legacy-b',
      sales_order_prefix: 'SO-{YYYY}-',
      next_sales_order_number: 1500,
      vehicle_purchase_prefix: 'VP-{YYYY}-',
      vehicle_sale_prefix: 'VS-{YYYY}-',
      stock_transfer_prefix: 'TR-{YYYY}-',
      next_stock_transfer_number: 9,
    });
    expect(byTenant['t-custom']).toEqual({
      tenant_id: 't-custom',
      sales_order_prefix: 'ORD-VIE-',
      next_sales_order_number: 77,
      vehicle_purchase_prefix: 'EK-',
      vehicle_sale_prefix: 'VK-',
      stock_transfer_prefix: 'MOVE-VIE-',
      next_stock_transfer_number: 5,
    });
  });
});
