import { describe, expect, it, jest } from '@jest/globals';
import {
  findAttendedSaleIds,
  gewaehrleistungEntryStatus,
} from './gewaehrleistung-due-stand.js';

const agreedAt = new Date('2026-12-09T14:00:00.000Z');
const before = new Date('2026-12-09T07:00:00.000Z');
const after = new Date('2026-12-09T15:00:00.000Z');

/** One current "Termin vereinbart" entry whose vehicle has the given finished order. */
async function attended(order: {
  scheduled_start_at: Date | null;
  createdAt: Date;
}) {
  const findMany = jest.fn<() => Promise<unknown[]>>().mockResolvedValue([
    {
      vehicle_sale_id: 'sale-1',
      created_at: agreedAt,
      vehicle_sale: { vehicle: { workshop_orders: [order] } },
    },
  ]);
  return findAttendedSaleIds(
    { followUpEntry: { findMany } as never },
    { tenantId: 't-1', siteIds: ['s-1'] },
  );
}

describe('findAttendedSaleIds (AUT-3663)', () => {
  it('ignores a visit that was over before the agreement, also on the same day', async () => {
    expect(
      await attended({ scheduled_start_at: before, createdAt: before }),
    ).toEqual([]);
    expect(
      await attended({ scheduled_start_at: null, createdAt: before }),
    ).toEqual([]);
  });

  it.each([
    ['scheduled after it', { scheduled_start_at: after, createdAt: before }],
    ['created after it', { scheduled_start_at: null, createdAt: after }],
  ])('counts a visit %s', async (_case, order) => {
    expect(await attended(order)).toEqual(['sale-1']);
  });
});

describe('gewaehrleistungEntryStatus (AUT-3663)', () => {
  it('looks for the appointment at the site of the sale, not the active one', async () => {
    const workshopOrder = {
      findFirst: jest
        .fn<(args: object) => Promise<{ id: string } | null>>()
        .mockResolvedValue(null),
    };
    const vehicleSale = {
      findFirst: jest
        .fn<() => Promise<{ site_id: string; vehicle_id: string }>>()
        .mockResolvedValue({ site_id: 's-graz', vehicle_id: 'v-1' }),
    };

    const status = await gewaehrleistungEntryStatus(
      { vehicleSale, workshopOrder } as never,
      { tenantId: 't-1', siteIds: ['s-main', 's-graz'], saleId: 'sale-1' },
      'APPOINTMENT_BOOKED',
      agreedAt,
    );

    expect(status).toBe('IN_PROGRESS');
    expect(workshopOrder.findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { tenant_id: 't-1', site_id: 's-graz', vehicle_id: 'v-1' },
    });
  });
});
