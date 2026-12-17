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

function isFractionalWholeUnitRow(row: StockRow): boolean {
  return (
    isWholeNumberUnit(row.catalog_item.unit) &&
    !new Prisma.Decimal(row.quantity_on_hand).isInteger()
  );
}

export async function reportFractionalWholeUnitStock(
  store: FractionalStockStore,
): Promise<FractionalStockReport> {
  const tenants = new Map<string, { stockRows: number; parts: Set<string> }>();
  let cursor: string | undefined;
  let batch: StockRow[];

  do {
    batch = await store.inventoryStock.findMany({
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
    for (const row of batch.filter(isFractionalWholeUnitRow)) {
      const entry = tenants.get(row.tenant_id) ?? {
        stockRows: 0,
        parts: new Set<string>(),
      };
      entry.stockRows += 1;
      entry.parts.add(row.catalog_item_id);
      tenants.set(row.tenant_id, entry);
    }
    cursor = batch.at(-1)?.id;
  } while (batch.length === BATCH_SIZE);

  const byTenant: FractionalStockReport['byTenant'] = {};
  for (const [tenantId, entry] of tenants) {
    byTenant[tenantId] = {
      stockRows: entry.stockRows,
      parts: entry.parts.size,
    };
  }
  const totals = Object.values(byTenant);
  return {
    stockRows: totals.reduce((sum, t) => sum + t.stockRows, 0),
    parts: totals.reduce((sum, t) => sum + t.parts, 0),
    byTenant,
  };
}

async function runCli(): Promise<FractionalStockReport> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is not set.');
  }
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  return reportFractionalWholeUnitStock(prisma).finally(() =>
    prisma.$disconnect(),
  );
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
