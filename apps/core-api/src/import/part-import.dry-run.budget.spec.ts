import { describe, expect, it } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ParsedCsv } from './csv-parse.util.js';
import { planPartDryRun } from './part-import.dry-run.js';

describe('planPartDryRun planBudget', () => {
  const prisma = {
    externalIdMapping: { findMany: async () => [] },
    catalogItem: { findMany: async () => [] },
    brand: { findMany: async () => [] },
    revenueGroup: { findMany: async () => [] },
  } as unknown as PrismaService;

  it('numbers a partial slice from the budget offset', async () => {
    let now = 0;
    const parsed: ParsedCsv = {
      headers: ['external_id', 'sku', 'name', 'unit', 'retail_price'],
      rows: [
        ['p1', 's1', 'A', 'pcs', '1'],
        ['p2', 's2', 'B', 'pcs', '1'],
        ['p3', 's3', 'C', 'pcs', '1'],
      ],
      delimiter: ',',
      sha256: 'part-dry-run-budget-fixture',
    };
    const rows = await planPartDryRun(
      prisma,
      {
        tenantId: 'tenant-1',
        sourceSystem: 'test',
        mapping: {
          external_id: 'external_id',
          sku: 'sku',
          name: 'name',
          unit: 'unit',
          retail_price: 'retail_price',
        },
        options: {},
        planBudget: {
          deadlineMs: 75,
          rowNoOffset: 10,
          nowMs: () => now,
          onAfterRowPlanned: () => {
            now += 40;
          },
        },
      },
      parsed,
    );
    expect(rows.map((row) => row.row_no)).toEqual([10, 11]);
  });
});
