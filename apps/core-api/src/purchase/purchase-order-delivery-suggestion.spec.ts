import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  suggestDeliveryDay,
  suggestedDeliveryData,
} from './purchase-order-delivery-suggestion.js';

const timeZone = 'Europe/Vienna';
/** 2027-01-04 is a Monday; Vienna is UTC+1 in January. */
const at = (day: string, viennaTime: string) =>
  new Date(`${day}T${viennaTime}:00+01:00`);
const holiday = (day: string, isClosed = true) => ({
  observed_on: new Date(`${day}T00:00:00.000Z`),
  repeats_annually: false,
  is_closed: isClosed,
});

function suggest(
  now: Date,
  leadDays: number | null,
  cutoff: string | null = '15:00',
  holidays = [] as ReturnType<typeof holiday>[],
) {
  return suggestDeliveryDay({
    now,
    timeZone,
    terms: { delivery_lead_days: leadDays, order_cutoff_time: cutoff },
    holidays,
  });
}

describe('suggestDeliveryDay (AUT-3723)', () => {
  it('WHEN ordered before the cut-off THEN the lead time counts from today', () => {
    expect(suggest(at('2027-01-04', '14:59'), 1)).toBe('2027-01-05');
  });

  it('WHEN ordered at or after the cut-off THEN it counts from tomorrow', () => {
    expect(suggest(at('2027-01-04', '15:00'), 1)).toBe('2027-01-06');
    expect(suggest(at('2027-01-04', '23:59'), 1)).toBe('2027-01-06');
  });

  it('WHEN no cut-off is stored THEN the order counts today', () => {
    expect(suggest(at('2027-01-04', '23:00'), 2, null)).toBe('2027-01-06');
  });

  it('WHEN the lead time crosses a weekend THEN Saturday and Sunday are skipped', () => {
    expect(suggest(at('2027-01-08', '09:00'), 1)).toBe('2027-01-11');
    expect(suggest(at('2027-01-08', '16:00'), 1)).toBe('2027-01-12');
    expect(suggest(at('2027-01-09', '09:00'), 1)).toBe('2027-01-12');
  });

  it('WHEN a closed holiday lies in between THEN it is skipped, a half day is not', () => {
    const now = at('2027-01-04', '09:00');
    expect(suggest(now, 2, '15:00', [holiday('2027-01-06')])).toBe(
      '2027-01-07',
    );
    expect(suggest(now, 2, '15:00', [holiday('2027-01-06', false)])).toBe(
      '2027-01-06',
    );
  });

  it('WHEN the lead time is zero THEN the delivery is on the order day', () => {
    expect(suggest(at('2027-01-04', '09:00'), 0)).toBe('2027-01-04');
    expect(suggest(at('2027-01-04', '16:00'), 0)).toBe('2027-01-05');
  });

  it('WHEN the site day differs from the UTC day THEN the site day counts', () => {
    // 23:30 UTC on Monday is Tuesday 00:30 in Vienna.
    expect(suggest(new Date('2027-01-04T23:30:00.000Z'), 1)).toBe('2027-01-06');
  });

  it('WHEN the supplier has no lead time THEN nothing is suggested', () => {
    expect(suggest(at('2027-01-04', '09:00'), null)).toBeNull();
  });
});

describe('suggestedDeliveryData (AUT-3723)', () => {
  const order = { tenantId: 't-1', siteId: 's-1', vendorId: 'v-1' };
  const db = () => ({
    vendor: { findFirst: vi.fn() },
    site: { findFirst: vi.fn().mockResolvedValue({ timezone: timeZone }) },
    workshopHoliday: { findMany: vi.fn().mockResolvedValue([]) },
  });
  type Db = Parameters<typeof suggestedDeliveryData>[0];

  afterEach(() => vi.useRealTimers());

  it('reads supplier and holidays of the own tenant and returns the day', async () => {
    vi.useFakeTimers().setSystemTime(at('2027-01-04', '09:00'));
    const prisma = db();
    prisma.vendor.findFirst.mockResolvedValue({
      delivery_lead_days: 1,
      order_cutoff_time: null,
    });

    await expect(
      suggestedDeliveryData(prisma as unknown as Db, order),
    ).resolves.toEqual({
      expected_delivery_date: new Date('2027-01-05T00:00:00.000Z'),
    });
    expect(prisma.vendor.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'v-1', tenant_id: 't-1' } }),
    );
    expect(prisma.workshopHoliday.findMany).toHaveBeenCalledWith({
      where: { tenant_id: 't-1', site_id: 's-1' },
    });
  });

  it('WHEN the supplier has no lead time THEN the order data stays empty', async () => {
    const prisma = db();

    await expect(
      suggestedDeliveryData(prisma as unknown as Db, order, {
        delivery_lead_days: null,
      }),
    ).resolves.toEqual({});
    expect(prisma.vendor.findFirst).not.toHaveBeenCalled();
    expect(prisma.workshopHoliday.findMany).not.toHaveBeenCalled();
  });
});
