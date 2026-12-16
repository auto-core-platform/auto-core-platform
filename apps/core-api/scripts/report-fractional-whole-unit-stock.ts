/**
 * AUT-2553: read-only count of stock rows that hold a fractional on-hand quantity for a
 * part with a whole-number unit (pcs, set, ...). Such rows block ordinary bookings until a
 * whole count repairs them. Nothing is written.
 *
 * Usage (from repository root):
 *   npm run inventory:report-fractional-stock --workspace=core-api
 */
import 'dotenv/config';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { isWholeNumberUnit } from '../src/inventory/stock-quantity-unit.js';
import { isDirectRun } from './is-direct-run.mjs';

const BATCH_SIZE = 5_000;

type StockRow = {
  id: string;
  tenant_id: string;
  catalog_item_id: string;
  quantity_on_hand: Prisma.Decimal;
  catalog_item: { unit: string | null };
};

export type FractionalStockStore = {
  inventoryStock: {
    findMany: (args: {
      where?: { id: { gt: string } };
      orderBy: { id: 'asc' };
      take: number;
      select: {
        id: true;
        tenant_id: true;
        catalog_item_id: true;
        quantity_on_hand: true;
        catalog_item: { select: { unit: true } };
      };
    }) => Promise<StockRow[]>;
  };
};

export type FractionalStockReport = {
  stockRows: number;
  parts: number;
  byTenant: Record<string, { stockRows: number; parts: number }>;
};

export async function reportFractionalWholeUnitStock(
  store: FractionalStockStore,
): Promise<FractionalStockReport> {
  const partsByTenant = new Map<string, Set<string>>();
  const rowsByTenant = new Map<string, number>();
  let cursor: string | undefined;

  for (;;) {
    const rows = await store.inventoryStock.findMany({
      ...(cursor ? { where: { id: { gt: cursor } } } : {}),
      orderBy: { id: 'asc' },
      take: BATCH_SIZE,
      select: {
        id: true,
        tenant_id: true,
        catalog_item_id: true,
        quantity_on_hand: true,
        catalog_item: { select: { unit: true } },
      },
    });
    for (const row of rows) {
      if (
        !isWholeNumberUnit(row.catalog_item.unit) ||
        new Prisma.Decimal(row.quantity_on_hand).isInteger()
      ) {
        continue;
      }
      rowsByTenant.set(
        row.tenant_id,
        (rowsByTenant.get(row.tenant_id) ?? 0) + 1,
      );
      const parts = partsByTenant.get(row.tenant_id) ?? new Set<string>();
      parts.add(row.catalog_item_id);
      partsByTenant.set(row.tenant_id, parts);
    }
    const lastId = rows[rows.length - 1]?.id;
    if (rows.length < BATCH_SIZE || !lastId || lastId === cursor) break;
    cursor = lastId;
  }

  const byTenant: FractionalStockReport['byTenant'] = {};
  for (const [tenantId, count] of rowsByTenant) {
    byTenant[tenantId] = {
      stockRows: count,
      parts: partsByTenant.get(tenantId)?.size ?? 0,
    };
  }
  return {
    stockRows: [...rowsByTenant.values()].reduce((sum, n) => sum + n, 0),
    parts: Object.values(byTenant).reduce((sum, t) => sum + t.parts, 0),
    byTenant,
  };
}

async function runCli(): Promise<FractionalStockReport> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is not set.');
  }
  const pool = new Pool({ connectionString });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    return await reportFractionalWholeUnitStock(prisma);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

if (
  isDirectRun({
    moduleUrl: import.meta.url,
    moduleFilename: import.meta.filename,
    argv1: process.argv[1],
  })
) {
  runCli()
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    });
}
