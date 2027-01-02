import { describe, expect, it, vi } from 'vitest';
import {
  applyDraftListFilters,
  applyVehicleListFilters,
} from './vehicle-stock-list-filters.js';

const scope = { tenant_id: 't1', site_id: 's1' };
const draftScope = { tenantId: 't1', siteId: 's1' };
const stored = [{ make: 'Škoda' }, { make: 'Citroën' }, { make: 'Audi' }];

function reader() {
  const findMany = vi.fn().mockResolvedValue(stored);
  return {
    findMany,
    db: { vehicle: { findMany }, vehiclePurchase: { findMany } },
  };
}

const contains = (value: string) => ({
  make: { contains: value, mode: 'insensitive' },
});

describe('make filter of the stock list (AUT-3603)', () => {
  it.each([
    ['skoda', 'Škoda'],
    ['Citroen', 'Citroën'],
  ])('matches %s against the stored %s', async (term, make) => {
    const { db, findMany } = reader();

    const where = await applyVehicleListFilters(db, scope, { make: term });

    expect(where).toEqual({
      ...scope,
      AND: [{ OR: [contains(term), { make: { in: [make] } }] }],
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: scope }),
    );
  });

  it.each(['%', '_'])('takes %s literally', async (term) => {
    const { db } = reader();

    const where = await applyVehicleListFilters(db, scope, { make: term });

    expect(where.AND).toEqual([{ OR: [contains(`\\${term}`)] }]);
  });

  it('keeps an existing AND condition and applies the same match to drafts', async () => {
    const { db, findMany } = reader();
    const existing = { ...scope, AND: [{ year: 2020 }] };

    const where = await applyDraftListFilters(
      db,
      existing,
      { make: 'skoda' },
      draftScope,
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining(scope) }),
    );

    expect(where.AND).toEqual([
      { year: 2020 },
      { OR: [contains('skoda'), { make: { in: ['Škoda'] } }] },
    ]);
  });

  it('reads nothing without a make', async () => {
    const { db, findMany } = reader();

    await applyVehicleListFilters(db, scope, {});
    await applyDraftListFilters(db, scope, {}, draftScope);

    expect(findMany).not.toHaveBeenCalled();
  });
});
