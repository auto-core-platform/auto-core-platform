import { describe, expect, it, vi } from 'vitest';
import { loadTyreSetIdsByCondition } from './tyre-set-condition.js';

const scope = { tenantId: 't1', siteId: 's1' };
const asOf = new Date('2026-06-01T00:00:00Z');

function recorded(id: string, tread: number, dot: string) {
  return {
    id,
    site_id: 's1',
    season: 'SUMMER',
    dot_codes: [dot],
    positions_json: null,
    tread_depth_mm_json: { FL: tread },
  };
}

function prismaWith(
  sets: ReturnType<typeof recorded>[],
  measured: Array<{ tyre_set_id: string; reasonCodes: string[] }> = [],
) {
  const measuredAt = new Date('2026-05-01T00:00:00Z');
  return {
    tyreSet: { findMany: vi.fn(async () => sets) },
    tyreMeasurement: {
      groupBy: vi.fn(async () =>
        measured.map((row) => ({
          tyre_set_id: row.tyre_set_id,
          _max: { measured_at: measuredAt },
        })),
      ),
      findMany: vi.fn(async () =>
        measured.map((row) => ({
          tyre_set_id: row.tyre_set_id,
          wheels: [{ evaluation: { reasonCodes: row.reasonCodes } }],
        })),
      ),
    },
    legalEntity: { findFirst: vi.fn(async () => ({ country_iso: 'AT' })) },
    tyreStorageSettings: { findFirst: vi.fn(async () => null) },
  };
}

describe('loadTyreSetIdsByCondition (AUT-4196)', () => {
  const sets = [
    recorded('worn', 1.5, '1025'),
    recorded('old', 7, '1015'),
    recorded('good', 7, '1025'),
  ];

  it.each([
    ['LOW_TREAD', ['worn']],
    ['TOO_OLD', ['old']],
  ] as const)('matches %s from the recorded depths', async (kind, ids) => {
    const prisma = prismaWith(sets);
    await expect(
      loadTyreSetIdsByCondition(prisma as never, scope, kind, asOf),
    ).resolves.toEqual(ids);
    expect(prisma.tyreSet.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 't1',
          site_id: 's1',
          status: { not: 'DISPOSED' },
        },
      }),
    );
  });

  it('judges a measured set by its latest measurement, not the recorded depths', async () => {
    const prisma = prismaWith(sets, [
      { tyre_set_id: 'worn', reasonCodes: [] },
      { tyre_set_id: 'good', reasonCodes: ['AT_WINTER_TREAD_INSUFFICIENT'] },
    ]);
    await expect(
      loadTyreSetIdsByCondition(prisma as never, scope, 'LOW_TREAD', asOf),
    ).resolves.toEqual(['good']);
  });

  it('restricts nothing and reads nothing without a condition', async () => {
    const prisma = prismaWith(sets);
    await expect(
      loadTyreSetIdsByCondition(prisma as never, scope, undefined, asOf),
    ).resolves.toBeNull();
    expect(prisma.tyreSet.findMany).not.toHaveBeenCalled();
  });
});
