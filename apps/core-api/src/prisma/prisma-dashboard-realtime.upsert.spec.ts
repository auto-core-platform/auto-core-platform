import { describe, expect, it, vi } from 'vitest';
import { upsertTargetExists } from './prisma-dashboard-realtime.upsert.js';

describe('upsertTargetExists', () => {
  it('asks the camelCase model delegate whether the where clause matches a row', async () => {
    const findFirst = vi.fn().mockResolvedValue({ id: 'cust-1' });
    const where = { tenant_id: 'tenant-1', email: 'ada@example.com' };

    await expect(
      upsertTargetExists({ customer: { findFirst } }, 'Customer', where),
    ).resolves.toBe(true);
    expect(findFirst).toHaveBeenCalledWith({ where, select: { id: true } });
  });

  it('spreads a compound unique selector into its fields, which findFirst accepts', async () => {
    const findFirst = vi.fn().mockResolvedValue({ id: 'seq-1' });
    const where = { tenant_id_year: { tenant_id: 'tenant-1', year: 2026 } };

    await expect(
      upsertTargetExists(
        { numberSequence: { findFirst } },
        'NumberSequence',
        where,
      ),
    ).resolves.toBe(true);
    expect(findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', year: 2026 },
      select: { id: true },
    });
  });

  it('keeps filter objects of a plain field as they are', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const where = { id: 'x', status: { in: ['A', 'B'] } };

    await upsertTargetExists({ customer: { findFirst } }, 'Customer', where);

    expect(findFirst).toHaveBeenCalledWith({
      where,
      select: { id: true },
    });
  });

  it('returns false when no row matches', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);

    await expect(
      upsertTargetExists({ customer: { findFirst } }, 'Customer', {}),
    ).resolves.toBe(false);
  });

  it('prefers the camelCase delegate over a raw model key of the same model', async () => {
    const camelCaseFindFirst = vi.fn().mockResolvedValue(null);
    const rawFindFirst = vi.fn().mockResolvedValue({ id: 'wo-1' });

    await expect(
      upsertTargetExists(
        {
          workshopOrder: { findFirst: camelCaseFindFirst },
          WorkshopOrder: { findFirst: rawFindFirst },
        },
        'WorkshopOrder',
        {},
      ),
    ).resolves.toBe(false);
    expect(camelCaseFindFirst).toHaveBeenCalledTimes(1);
    expect(rawFindFirst).not.toHaveBeenCalled();
  });

  it('falls back to the raw model key when there is no camelCase delegate', async () => {
    const rawFindFirst = vi.fn().mockResolvedValue({ id: 'wo-1' });

    await expect(
      upsertTargetExists(
        { WorkshopOrder: { findFirst: rawFindFirst } },
        'WorkshopOrder',
        {},
      ),
    ).resolves.toBe(true);
  });

  it('returns false without querying when the delegate has no findFirst', async () => {
    await expect(
      upsertTargetExists({ customer: {} }, 'Customer', {}),
    ).resolves.toBe(false);
    await expect(upsertTargetExists({}, 'Customer', {})).resolves.toBe(false);
  });
});
