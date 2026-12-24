import { ImportRowAction } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { planLaborOperationDryRun } from './labor-operation-import.dry-run.js';

const headers = [
  'external_id',
  'make',
  'code',
  'description',
  'standard_aw',
  'hourly_rate',
];
const mapping = Object.fromEntries(headers.map((h) => [h, h]));

function prismaMock() {
  const empty = jest.fn().mockResolvedValue([]);
  return {
    externalIdMapping: { findMany: jest.fn().mockResolvedValue([]) },
    laborOperation: { findMany: jest.fn().mockResolvedValue([]) },
    laborCategory: { findMany: empty },
    brand: { findMany: jest.fn().mockResolvedValue([]) },
    vehicleMakeAlias: { findMany: jest.fn().mockResolvedValue([]) },
    catalogProviderSettings: { findFirst: jest.fn().mockResolvedValue(null) },
    catalogOemConcernMake: { findMany: jest.fn().mockResolvedValue([]) },
  };
}

describe('labor-operation-import make-scoped dry-run', () => {
  it('shows prefixed codes for two makes and scopes every lookup to the tenant', async () => {
    const prisma = prismaMock();
    const rows = await planLaborOperationDryRun(
      prisma as unknown as PrismaService,
      {
        tenantId: 'tenant-a',
        sourceSystem: 'incadea',
        mapping,
        options: { labor_make_prefixes: { 'Sample Motors': 'SM-' } },
      },
      {
        headers,
        delimiter: ',',
        sha256: 'x',
        rows: [
          ['1', 'Example Make', 'A1', 'Oil', '1.00', '80.00'],
          ['2', 'Sample Motors', 'A1', 'Oil', '1.00', '80.00'],
        ],
      },
    );
    expect(rows.map((r) => r.action)).toEqual([
      ImportRowAction.CREATE,
      ImportRowAction.CREATE,
    ]);
    expect(rows.map((r) => r.normalized?.code)).toEqual(['EX-A1', 'SM-A1']);
    for (const model of [
      prisma.externalIdMapping,
      prisma.laborOperation,
      prisma.brand,
      prisma.vehicleMakeAlias,
      prisma.catalogOemConcernMake,
    ]) {
      expect(model.findMany.mock.calls[0][0].where.tenant_id).toBe('tenant-a');
    }
    // Code lookup: only the file's prefixed codes, ignoring case.
    expect(prisma.laborOperation.findMany.mock.calls[0][0].where).toEqual({
      tenant_id: 'tenant-a',
      code: { in: ['EX-A1', 'SM-A1'], mode: 'insensitive' },
    });
  });
});
