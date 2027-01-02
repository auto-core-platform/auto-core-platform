import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assertShopSuppliesRevenueGroup } from './shop-supplies-revenue-group.js';

describe('assertShopSuppliesRevenueGroup (AUT-3400)', () => {
  const findFirst =
    vi.fn<(args: unknown) => Promise<{ id: number } | null>>();
  const db = { revenueGroup: { findFirst } } as never;

  beforeEach(() => {
    findFirst.mockReset();
  });

  it('looks up the trimmed name among the active groups of the tenant', async () => {
    findFirst.mockResolvedValue({ id: 1 });
    await assertShopSuppliesRevenueGroup(db, 'tenant-1', '  Kleinmaterial ');
    expect(findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', name: 'Kleinmaterial', is_active: true },
      select: { id: true },
    });
  });

  it('rejects an unknown or inactive group with an error code', async () => {
    findFirst.mockResolvedValue(null);
    await expect(
      assertShopSuppliesRevenueGroup(db, 'tenant-1', 'Kleinmatrial'),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'SHOP_SUPPLIES_REVENUE_GROUP_INVALID' },
    });
  });

  it.each([undefined, null, '  '])('accepts %o without a lookup', async (v) => {
    await assertShopSuppliesRevenueGroup(db, 'tenant-1', v);
    expect(findFirst).not.toHaveBeenCalled();
  });
});
