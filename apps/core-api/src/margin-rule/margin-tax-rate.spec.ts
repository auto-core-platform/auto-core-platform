import { describe, expect, it, vi } from 'vitest';
import { loadTaxRateResolver } from './margin-tax-rate.js';

describe('loadTaxRateResolver', () => {
  const db = (groups: unknown[], country: string | null = null) => ({
    revenueGroup: { findMany: vi.fn().mockResolvedValue(groups) },
    legalEntity: {
      findFirst: vi
        .fn()
        .mockResolvedValue(country ? { country_iso: country } : null),
    },
  });
  const resolve = async (mock: ReturnType<typeof db>) =>
    loadTaxRateResolver(mock as never, 'tenant-1');

  it('takes the rate of the group, else of the default group', async () => {
    const mock = db([
      { id: 1, tax_rate: 20, is_default: true },
      { id: 2, tax_rate: 10, is_default: false },
    ]);
    const rateFor = await resolve(mock);
    expect([rateFor(2), rateFor(null), rateFor(99)]).toEqual([10, 20, 20]);
    expect(mock.revenueGroup.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenant_id: 'tenant-1' } }),
    );
  });

  it.each([
    ['DE', 19],
    ['AT', 20],
    [null, 20],
  ])(
    'falls back to the standard rate of the country (%s) without a default group',
    async (country, rate) => {
      const rateFor = await resolve(db([], country));
      expect(rateFor(null)).toBe(rate);
    },
  );
});
