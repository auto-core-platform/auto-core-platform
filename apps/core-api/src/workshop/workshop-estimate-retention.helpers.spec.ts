import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import {
  endOfDecemberRetention,
  extendEstimateRetentionForInvoicedOrder,
  retainUntilAtSend,
} from './workshop-estimate-retention.helpers.js';

describe('workshop estimate retention', () => {
  it('keeps a never-converted estimate to 31 December of the document year plus three', () => {
    expect(retainUntilAtSend(new Date('2026-06-01T10:00:00.000Z'))).toEqual(
      new Date('2029-12-31T23:59:59.999+01:00'),
    );
  });

  it('uses the Vienna calendar year for the document year at the year boundary', () => {
    // 2026-12-31 23:30 UTC is already 2027-01-01 00:30 in Vienna.
    expect(retainUntilAtSend(new Date('2026-12-31T23:30:00.000Z'))).toEqual(
      new Date('2030-12-31T23:59:59.999+01:00'),
    );
  });

  it('builds the end-of-December cut-off in Vienna time', () => {
    expect(endOfDecemberRetention(2026, 7).toISOString()).toBe(
      '2033-12-31T22:59:59.999Z',
    );
  });

  it.each([
    ['AT', 7],
    ['DE', 8],
  ])(
    'extends sent versions of an invoiced order (%s) by %i years and never shortens them',
    async (country, years) => {
      const updateMany = vi.fn().mockResolvedValue({ count: 2 });
      const tx = {
        workshopEstimate: {
          findFirst: vi.fn().mockResolvedValue({
            id: 'estimate-1',
            site: { legal_entity: { country_iso: country } },
          }),
        },
        workshopEstimateVersion: {
          findMany: vi.fn().mockResolvedValue([
            { id: 'v1', sent_at: new Date('2026-06-01T10:00:00.000Z') },
            { id: 'v2', sent_at: new Date('2026-09-01T10:00:00.000Z') },
          ]),
          updateMany,
        },
      } as unknown as Prisma.TransactionClient;

      const changed = await extendEstimateRetentionForInvoicedOrder(
        tx,
        'tenant-1',
        'order-1',
      );

      expect(changed).toBe(2);
      expect(updateMany).toHaveBeenCalledTimes(1);
      const call = updateMany.mock.calls[0][0];
      expect(call.data).toEqual({
        retain_until: endOfDecemberRetention(2026, years),
      });
      expect(call.where.tenant_id).toBe('tenant-1');
      expect(call.where.estimate_id).toBe('estimate-1');
      expect(call.where.id).toEqual({ in: ['v1', 'v2'] });
      expect(call.where.OR).toEqual([
        { retain_until: null },
        { retain_until: { lt: endOfDecemberRetention(2026, years) } },
      ]);
    },
  );

  it('counts a never sent, frozen version by the day it was frozen (AUT-4737)', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'by-phone',
        sent_at: null,
        valid_from: new Date('2026-06-01T10:00:00.000Z'),
      },
    ]);
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const tx = {
      workshopEstimate: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'estimate-1',
          site: { legal_entity: { country_iso: 'AT' } },
        }),
      },
      workshopEstimateVersion: { findMany, updateMany },
    } as unknown as Prisma.TransactionClient;

    await extendEstimateRetentionForInvoicedOrder(tx, 'tenant-1', 'order-1');

    expect(findMany.mock.calls[0][0].where.OR).toEqual([
      { sent_at: { not: null } },
      { valid_from: { not: null } },
    ]);
    expect(updateMany.mock.calls[0][0].data).toEqual({
      retain_until: endOfDecemberRetention(2026, 7),
    });
  });

  it('does nothing when the order has no estimate', async () => {
    const updateMany = vi.fn();
    const tx = {
      workshopEstimate: { findFirst: vi.fn().mockResolvedValue(null) },
      workshopEstimateVersion: { findMany: vi.fn(), updateMany },
    } as unknown as Prisma.TransactionClient;

    await expect(
      extendEstimateRetentionForInvoicedOrder(tx, 'tenant-1', 'order-1'),
    ).resolves.toBe(0);
    expect(updateMany).not.toHaveBeenCalled();
  });
});
