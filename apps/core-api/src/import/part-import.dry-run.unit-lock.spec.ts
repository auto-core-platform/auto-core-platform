import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ImportJobOptions } from './import.types.js';
import { planPartDryRun } from './part-import.dry-run.js';

const HEADERS = ['external_id', 'sku', 'name', 'unit', 'retail_price'];

function setup(count: number, lockedIds: string[] = []) {
  const items = Array.from({ length: count }, (_, index) => ({
    id: `item-${index}`,
    sku: `S-${index}`,
    name: 'Teil',
    unit: 'pcs',
    cost_price: null,
    retail_price: 1,
    ean: null,
    brand_id: null,
    revenue_group_id: null,
    source_system: 'test',
    external_article_id: null,
    superseded_by_id: null,
    specs: null,
  }));
  const lockTable = () => ({
    findFirst: vi.fn(),
    groupBy: vi.fn().mockResolvedValue([]),
  });
  const tables = {
    inventoryStock: lockTable(),
    inventoryTransaction: lockTable(),
    stockTransferLine: lockTable(),
    purchaseOrderItem: lockTable(),
    workshopTaskLineItem: lockTable(),
  };
  tables.inventoryTransaction.groupBy.mockResolvedValue(
    lockedIds.map((item_id) => ({ item_id })),
  );
  const prisma = {
    externalIdMapping: { findMany: async () => [] },
    catalogItem: { findMany: async () => items },
    brand: { findMany: async () => [] },
    revenueGroup: { findMany: async () => [] },
    ...tables,
  } as unknown as PrismaService;
  const plan = (options: ImportJobOptions) =>
    planPartDryRun(
      prisma,
      {
        tenantId: 'tenant-1',
        sourceSystem: 'test',
        mapping: Object.fromEntries(HEADERS.map((header) => [header, header])),
        options,
      },
      {
        headers: HEADERS,
        rows: items.map((item, index) => [
          `e-${index}`,
          item.sku,
          'Teil',
          'l',
          '2',
        ]),
        delimiter: ';',
        sha256: 'part-dry-run-unit-lock-fixture',
      },
    );
  return { plan, tables };
}

describe('planPartDryRun unit lock (AUT-3487)', () => {
  it.each([
    [3, 1],
    [1_001, 2],
  ])(
    'looks up %i changed units in %i queries per table',
    async (count, queries) => {
      const { plan, tables } = setup(count, ['item-1']);

      const rows = await plan({ update_existing: true });

      expect(rows.map((row) => row.action).slice(0, 3)).toEqual([
        'UPDATE',
        'ERROR',
        'UPDATE',
      ]);
      for (const table of Object.values(tables)) {
        expect(table.groupBy).toHaveBeenCalledTimes(queries);
        expect(table.findFirst).not.toHaveBeenCalled();
      }
    },
  );

  it('asks for no lock when fill_empty_only keeps the stored unit', async () => {
    const { plan, tables } = setup(2, ['item-1']);

    const rows = await plan({ update_existing: true, fill_empty_only: true });

    expect(rows.flatMap((row) => row.errors)).toEqual([]);
    expect(tables.inventoryTransaction.groupBy).not.toHaveBeenCalled();
  });
});
