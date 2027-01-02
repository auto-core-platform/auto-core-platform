import { describe, expect, it, vi } from 'vitest';
import { seedFinance } from './finance.fixture.js';

function buildPrisma(existing: Array<Record<string, unknown>>) {
  return {
    revenueGroup: {
      findMany: vi.fn().mockResolvedValue(existing),
      create: vi.fn().mockImplementation(({ data }) => ({
        id: data.account_number === '4000' ? 1 : 2,
        ...data,
      })),
    },
    financeSettings: {
      upsert: vi.fn().mockImplementation(({ create }) => ({
        id: 'fs-1',
        ...create,
      })),
    },
  } as any;
}

describe('finance.fixture', () => {
  it('creates German standard revenue groups and default finance settings for a new tenant', async () => {
    const mockPrisma = buildPrisma([]);

    const result = await seedFinance(mockPrisma, 'tenant-1');

    expect(result.revenueGroups).toHaveLength(3);
    expect(result.defaultRevenueGroup.name).toBe('Teile/Waren 20 %');
    expect(result.financeSettings.tenant_id).toBe('tenant-1');
    expect(mockPrisma.revenueGroup.create).toHaveBeenCalledTimes(3);
    expect(mockPrisma.financeSettings.upsert).toHaveBeenCalledTimes(1);
  });

  it('keeps the revenue groups of a tenant seeded before the German names (no rename, no second default)', async () => {
    const existing = [
      { id: 7, name: 'Parts / Goods 20%', is_default: true },
      { id: 8, name: 'Services / Labor 20%', is_default: false },
      { id: 9, name: 'Tax Free / Margin', is_default: false },
    ];
    const mockPrisma = buildPrisma(existing);

    const result = await seedFinance(mockPrisma, 'tenant-1');

    expect(mockPrisma.revenueGroup.create).not.toHaveBeenCalled();
    expect(result.revenueGroups.map((group) => group.name)).toEqual(existing.map((group) => group.name));
    expect(result.defaultRevenueGroup.name).toBe('Parts / Goods 20%');
  });
});
