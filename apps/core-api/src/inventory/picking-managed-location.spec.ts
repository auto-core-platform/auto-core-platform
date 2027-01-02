import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LocationType } from '@prisma/client';
import { assertManualBookingLocation } from './picking-managed-location.js';

describe('assertManualBookingLocation (AUT-3136)', () => {
  const findFirst = vi.fn();
  const check = () =>
    assertManualBookingLocation(
      { storageLocation: { findFirst } } as never,
      't-1',
      'loc-1',
      ['site-1'],
    );

  beforeEach(() => vi.clearAllMocks());

  it('looks the location up in the tenant and the authorized sites only', async () => {
    findFirst.mockResolvedValue({ type: LocationType.bin });

    await check();

    expect(findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 't-1', id: 'loc-1', site_id: { in: ['site-1'] } },
      select: { type: true },
    });
  });

  it.each([LocationType.staging_tote, LocationType.in_transit])(
    'WHEN the location is a %s THEN answers 422 STOCK_LOCATION_PICKING_MANAGED',
    async (type) => {
      findFirst.mockResolvedValue({ type });

      await expect(check()).rejects.toMatchObject({
        status: 422,
        response: { code: 'STOCK_LOCATION_PICKING_MANAGED' },
      });
    },
  );

  it('leaves an unknown or foreign location to the caller', async () => {
    findFirst.mockResolvedValue(null);

    await expect(check()).resolves.toBeUndefined();
  });
});
