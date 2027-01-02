import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateNextWorkshopOrderNumber } from './workshop-intake-number.helpers.js';

describe('generateNextWorkshopOrderNumber', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function buildDb(options: {
    nextWorkshopOrderNumber: number;
    prefix?: string;
  }) {
    const prefix = options.prefix ?? 'WO-{YYYY}-';
    return {
      financeSettings: {
        upsert: vi.fn().mockResolvedValue({}),
        findFirst: vi
          .fn()
          .mockResolvedValue({ workshop_order_prefix: prefix }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        update: vi.fn().mockResolvedValue({
          next_workshop_order_number: options.nextWorkshopOrderNumber,
          workshop_order_prefix: prefix,
        }),
      },
    } as any;
  }

  it('seeds new tenants with the {YYYY} prefix, like every other document', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2027-01-05T10:00:00Z'));
    const db = buildDb({ nextWorkshopOrderNumber: 2 });

    await generateNextWorkshopOrderNumber(db, 'tenant-1');

    expect(db.financeSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1' },
        update: {},
        create: expect.objectContaining({
          tenant_id: 'tenant-1',
          next_workshop_order_number: 1,
          workshop_order_prefix: 'WO-{YYYY}-',
          workshop_order_sequence_year: 2027,
        }),
      }),
    );
  });

  it('numbers an order in January 2027 with WO-2027-', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2027-01-05T10:00:00Z'));

    await expect(
      generateNextWorkshopOrderNumber(
        buildDb({ nextWorkshopOrderNumber: 2 }),
        'tenant-1',
      ),
    ).resolves.toBe('WO-2027-0001');
  });

  it('restarts the counter when the stored sequence year differs, scoped to the tenant', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2027-01-05T10:00:00Z'));
    const db = buildDb({ nextWorkshopOrderNumber: 2 });

    await generateNextWorkshopOrderNumber(db, 'tenant-1');

    expect(db.financeSettings.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        workshop_order_sequence_year: { not: 2027 },
      },
      data: {
        next_workshop_order_number: 1,
        workshop_order_sequence_year: 2027,
      },
    });
    expect(
      db.financeSettings.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(db.financeSettings.update.mock.invocationCallOrder[0]);
    expect(db.financeSettings.update).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1' },
      data: { next_workshop_order_number: { increment: 1 } },
      select: {
        next_workshop_order_number: true,
        workshop_order_prefix: true,
      },
    });
  });

  it('uses the Vienna calendar year at the new-year boundary', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-12-31T23:30:00Z'));

    await expect(
      generateNextWorkshopOrderNumber(
        buildDb({ nextWorkshopOrderNumber: 8 }),
        'tenant-1',
      ),
    ).resolves.toBe('WO-2027-0007');
  });

  it.each(['AUF-', 'WA-'])(
    'never resets the counter for the fixed prefix %s',
    async (prefix) => {
      vi.useFakeTimers().setSystemTime(new Date('2027-06-01T10:00:00Z'));
      const db = buildDb({ nextWorkshopOrderNumber: 12, prefix });

      await expect(
        generateNextWorkshopOrderNumber(db, 'tenant-1'),
      ).resolves.toBe(`${prefix}0011`);
      expect(db.financeSettings.updateMany).not.toHaveBeenCalled();
    },
  );

  it('heals the legacy prefix WO-2026- written back by the old revision, keeping the 2026 counter', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2026-12-21T10:00:00Z'));
    const db = buildDb({ nextWorkshopOrderNumber: 101, prefix: 'WO-2026-' });
    db.financeSettings.update.mockResolvedValue({
      next_workshop_order_number: 101,
      workshop_order_prefix: 'WO-{YYYY}-',
    });

    await expect(generateNextWorkshopOrderNumber(db, 'tenant-1')).resolves.toBe(
      'WO-2026-0100',
    );
    expect(db.financeSettings.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', workshop_order_prefix: 'WO-2026-' },
      data: {
        workshop_order_prefix: 'WO-{YYYY}-',
        workshop_order_sequence_year: 2026,
      },
    });
  });

  it('keeps sequences of four or more digits intact', async () => {
    vi.useFakeTimers().setSystemTime(new Date('2027-03-01T10:00:00Z'));

    await expect(
      generateNextWorkshopOrderNumber(
        buildDb({ nextWorkshopOrderNumber: 1011 }),
        'tenant-1',
      ),
    ).resolves.toBe('WO-2027-1010');
  });
});
