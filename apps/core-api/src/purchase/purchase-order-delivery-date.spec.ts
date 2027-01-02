import { describe, expect, it, vi } from 'vitest';
import {
  assertDeliveryDayPlausible,
  assertDeliveryDayPlausibleForOrder,
  DELIVERY_BEFORE_ORDER_DATE_CODE,
  DELIVERY_TOO_FAR_AHEAD_CODE,
} from './purchase-order-delivery-date.js';

describe('delivery day plausibility (AUT-3305)', () => {
  const orderDay = '2026-03-10';
  const today = '2026-03-20';

  it.each(['2026-03-10', '2026-03-19', '2027-03-20'])(
    'WHEN the day is %s THEN it is accepted',
    (day) => {
      expect(() =>
        assertDeliveryDayPlausible(day, orderDay, today),
      ).not.toThrow();
    },
  );

  it.each([
    ['2026-03-09', DELIVERY_BEFORE_ORDER_DATE_CODE],
    ['2020-01-01', DELIVERY_BEFORE_ORDER_DATE_CODE],
    ['2027-03-21', DELIVERY_TOO_FAR_AHEAD_CODE],
  ])('WHEN the day is %s THEN it is refused with %s', (day, code) => {
    expect(() => assertDeliveryDayPlausible(day, orderDay, today)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code,
          field_issues: [{ field: 'expectedDeliveryDate', code }],
        }),
      }),
    );
  });

  it('WHEN the order was created late in the evening THEN the order day is the day at the site, looked up within the tenant', async () => {
    const findFirst = vi
      .fn()
      .mockResolvedValue({ timezone: 'Europe/Vienna' });
    const check = assertDeliveryDayPlausibleForOrder(
      { site: { findFirst } } as unknown as Parameters<
        typeof assertDeliveryDayPlausibleForOrder
      >[0],
      'tenant-1',
      { site_id: 'site-1', createdAt: new Date('2026-03-09T23:30:00.000Z') },
      '2026-03-09',
    );

    await expect(check).rejects.toMatchObject({
      response: { code: DELIVERY_BEFORE_ORDER_DATE_CODE },
    });
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: 'site-1', tenant_id: 'tenant-1' },
      select: { timezone: true },
    });
  });
});
