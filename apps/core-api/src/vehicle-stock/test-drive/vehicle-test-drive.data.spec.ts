import { describe, expect, it, vi } from 'vitest';
import { eraseCustomerTestDrives } from './vehicle-test-drive.data.js';

const drive = (id: string, endsAt: Date) => ({
  id,
  ends_at: endsAt,
  site: {
    legal_entity: {
      country_iso: 'AT' as const,
      loaner_driver_retention_months: null,
    },
  },
});

describe('eraseCustomerTestDrives', () => {
  it('removes the driver data of expired drives at once and only marks younger ones', async () => {
    const now = new Date();
    const old = new Date(now);
    old.setUTCFullYear(old.getUTCFullYear() - 2);
    const findMany = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValue([drive('old', old), drive('young', now)]);
    const updateMany = vi
      .fn<(args: unknown) => Promise<unknown>>()
      .mockResolvedValue({ count: 1 });

    await eraseCustomerTestDrives(
      { vehicleTestDrive: { findMany, updateMany } } as never,
      { tenantId: 't1', customerId: 'c1', now },
    );

    expect(updateMany).toHaveBeenNthCalledWith(1, {
      where: { tenant_id: 't1', id: 'old' },
      data: expect.objectContaining({ driver_name: null, erase_after: null }),
    });
    expect(updateMany).toHaveBeenNthCalledWith(2, {
      where: { tenant_id: 't1', id: 'young' },
      data: {
        erase_after: expect.any(Date),
        driver_phone: null,
        known_damages: null,
      },
    });
  });
});
