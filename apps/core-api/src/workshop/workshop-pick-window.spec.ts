import { describe, expect, it, vi } from 'vitest';
import { WorkshopOrderStatus } from '@prisma/client';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  isPickableNow,
  pickStageOfRow,
  resolvePickWindow,
} from './workshop-pick-window.js';

function makePrisma(holidays: unknown[] = []) {
  return asFake<PrismaService>({
    site: asFake<PrismaService['site']>({
      findFirst: vi.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
    }),
    workshopOpeningHour: asFake<PrismaService['workshopOpeningHour']>({
      findMany: vi.fn().mockResolvedValue(
        [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          is_closed: weekday > 5,
        })),
      ),
    }),
    workshopHoliday: asFake<PrismaService['workshopHoliday']>({
      findMany: vi.fn().mockResolvedValue(holidays),
    }),
  });
}

describe('pick window (AUT-4079)', () => {
  // A fixed clock: Friday 2026-03-13, 23:30 UTC is already Saturday in Vienna.
  const friday = new Date('2026-03-13T12:00:00Z');

  it('reaches from the site midnight to the end of the next working day', async () => {
    const window = await resolvePickWindow(makePrisma(), 't', 's', friday);
    expect(window.todayStart.toISOString()).toBe('2026-03-12T23:00:00.000Z');
    expect(window.tomorrowStart.toISOString()).toBe('2026-03-13T23:00:00.000Z');
    // Monday the 16th ends at local midnight.
    expect(window.end.toISOString()).toBe('2026-03-16T23:00:00.000Z');
  });

  it('skips a closed holiday', async () => {
    const window = await resolvePickWindow(
      makePrisma([
        {
          observed_on: new Date('2026-03-16T00:00:00Z'),
          repeats_annually: false,
          is_closed: true,
        },
      ]),
      't',
      's',
      friday,
    );
    expect(window.end.toISOString()).toBe('2026-03-17T23:00:00.000Z');
  });

  it.each([
    [WorkshopOrderStatus.SCHEDULED, '2026-03-16T08:00:00Z', true, 'PLANNED'],
    [WorkshopOrderStatus.SCHEDULED, '2026-03-17T08:00:00Z', false, 'RETURN'],
    [WorkshopOrderStatus.SCHEDULED, '2026-03-12T08:00:00Z', false, 'RETURN'],
    [WorkshopOrderStatus.SCHEDULED, null, false, 'RETURN'],
    [WorkshopOrderStatus.INTAKE, null, true, null],
    [WorkshopOrderStatus.CANCELLED, '2026-03-16T08:00:00Z', false, 'RETURN'],
    [WorkshopOrderStatus.COMPLETED, null, false, null],
  ])(
    '%s at %s: pickable %s, row flag %s',
    async (status, start, pickable, stage) => {
      const window = await resolvePickWindow(makePrisma(), 't', 's', friday);
      const order = {
        status,
        scheduled_start_at: start ? new Date(start) : null,
      };
      expect(isPickableNow(order, window)).toBe(pickable);
      expect(pickStageOfRow(order, window)).toBe(stage);
    },
  );

  it.each([WorkshopOrderStatus.COMPLETED, WorkshopOrderStatus.INVOICED])(
    'flags the box of a stopped %s order for return (AUT-3202)',
    async (status) => {
      const window = await resolvePickWindow(makePrisma(), 't', 's', friday);
      const order = {
        status,
        scheduled_start_at: null,
        aborted_at: new Date('2026-03-12T08:00:00Z'),
      };
      expect(pickStageOfRow(order, window)).toBe('RETURN');
    },
  );
});
