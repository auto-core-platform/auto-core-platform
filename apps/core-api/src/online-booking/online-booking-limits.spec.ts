import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import {
  assertWithinOnlineLimits,
  type CapacityContext,
} from './online-booking-limits.js';

describe('assertWithinOnlineLimits (AUT-3781)', () => {
  it('WHEN the bookings of a day are read THEN holds and online orders are scoped to tenant and site', async () => {
    const findHolds = vi.fn().mockResolvedValue([]);
    const findOrders = vi.fn().mockResolvedValue([]);
    const slotStart = new Date('2030-03-04T09:00:00Z');
    const ctx: CapacityContext = {
      tx: {
        workshopBookingRequest: {
          count: vi.fn().mockResolvedValue(0),
          findMany: findHolds,
        },
        workshopOrder: { findMany: findOrders },
      } as unknown as Prisma.TransactionClient,
      site: {
        tenantId: 'tenant-1',
        siteId: 'site-1',
        dailyOnlineCap: 4,
        maxOpenHolds: 20,
        onlineSharePercent: 100,
        holdTtlHours: 24,
        minLeadHours: 24,
        maxDaysAhead: 42,
      },
      now: new Date('2030-03-01T09:00:00Z'),
      slotStart,
      durationMinutes: 60,
      timeZone: 'Europe/Vienna',
      holidays: [],
      openingHours: [
        {
          weekday: 1,
          open_time: '08:00',
          close_time: '17:00',
          is_closed: false,
        },
      ] as CapacityContext['openingHours'],
      activeBayCount: 1,
      emailNormalized: 'a@example.com',
      plateNormalized: 'W1AA',
    };

    await assertWithinOnlineLimits(ctx);

    const day = {
      gte: new Date('2030-03-03T23:00:00Z'),
      lt: new Date('2030-03-04T23:00:00Z'),
    };
    for (const findMany of [findHolds, findOrders]) {
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            site_id: 'site-1',
            scheduled_start_at: day,
          }),
        }),
      );
    }
    expect(findOrders).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          online_booking_request_id: { not: null },
          status: { not: 'CANCELLED' },
        }),
      }),
    );
  });

  it.each([
    { sharePercent: 94, full: false },
    { sharePercent: 93, full: true },
  ])(
    'WHEN a booking runs over the break THEN the online share counts its work only (share $sharePercent, AUT-3440)',
    async ({ sharePercent, full }) => {
      // 08:00-17:00 minus 12:00-13:00 is 480 bookable minutes. Booked 08:00-14:00 Vienna is 300 minutes of work, so
      // another 150 need 93.75 percent.
      const booked = {
        scheduled_start_at: new Date('2030-03-04T07:00:00Z'),
        scheduled_end_at: new Date('2030-03-04T13:00:00Z'),
      };
      const check = assertWithinOnlineLimits({
        tx: {
          workshopBookingRequest: {
            count: vi.fn().mockResolvedValue(0),
            findMany: vi.fn().mockResolvedValue([booked]),
          },
          workshopOrder: { findMany: vi.fn().mockResolvedValue([]) },
        } as unknown as Prisma.TransactionClient,
        site: {
          tenantId: 'tenant-1',
          siteId: 'site-1',
          dailyOnlineCap: 4,
          maxOpenHolds: 20,
          onlineSharePercent: sharePercent,
          holdTtlHours: 24,
          minLeadHours: 24,
          maxDaysAhead: 42,
        },
        now: new Date('2030-03-01T09:00:00Z'),
        slotStart: new Date('2030-03-04T13:00:00Z'),
        durationMinutes: 150,
        timeZone: 'Europe/Vienna',
        holidays: [],
        openingHours: [
          {
            weekday: 1,
            open_time: '08:00',
            close_time: '17:00',
            break_start: '12:00',
            break_end: '13:00',
            is_closed: false,
          },
        ] as CapacityContext['openingHours'],
        activeBayCount: 1,
        emailNormalized: 'a@example.com',
        plateNormalized: 'W1AA',
      });

      if (full) {
        await expect(check).rejects.toMatchObject({ status: 409 });
      } else {
        await expect(check).resolves.toBeUndefined();
      }
    },
  );
});
