import { describe, expect, it, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  assertScheduledTextsUnchanged,
  expectedTextsWhere,
  assertNoLiveOrderOnDays,
  liveOrderSharesDay,
  resolveScheduledOrderTarget,
} from './workshop-intake-scheduled.helpers.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function txWith(orders: unknown[], live: unknown = null) {
  return {
    site: {
      findFirst: vi.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
    },
    workshopOrder: {
      findMany: vi.fn().mockResolvedValue(orders),
      findFirst: vi.fn().mockResolvedValue(live),
    },
  } as any;
}

const order = (id: string, startOffsetMs: number | null) => ({
  id,
  order_number: `WO-${id}`,
  scheduled_start_at:
    startOffsetMs === null ? null : new Date(Date.now() + startOffsetMs),
});

describe('resolveScheduledOrderTarget', () => {
  it('takes over an appointment of today without a decision', async () => {
    const tx = txWith([order('a', 0)]);
    const target = await resolveScheduledOrderTarget(tx, 't', 's', {
      vehicleId: 'v',
    });
    expect(target?.id).toBe('a');
    expect(tx.workshopOrder.findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 't',
      site_id: 's',
      vehicle_id: 'v',
    });
  });

  it('takes over an appointment without a start', async () => {
    const target = await resolveScheduledOrderTarget(
      txWith([order('a', null)]),
      't',
      's',
      { vehicleId: 'v' },
    );
    expect(target?.id).toBe('a');
  });

  it.each([
    ['tomorrow', 2 * DAY_MS],
    ['yesterday', -2 * DAY_MS],
  ])(
    'never takes over an appointment of %s silently (409 with order and start)',
    async (_label, offset) => {
      const error = await resolveScheduledOrderTarget(
        txWith([order('a', offset)]),
        't',
        's',
        { vehicleId: 'v' },
      ).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'SCHEDULED_ORDER_DECISION_REQUIRED',
        orderId: 'a',
        orderNumber: 'WO-a',
        scheduledStartAt: expect.any(String),
      });
    },
  );

  it('takes over the order named by scheduledOrderId, also on another day', async () => {
    const target = await resolveScheduledOrderTarget(
      txWith([order('a', 0), order('b', 2 * DAY_MS)]),
      't',
      's',
      { vehicleId: 'v', scheduledOrderId: 'b' },
    );
    expect(target?.id).toBe('b');
  });

  it('rejects a scheduledOrderId that is not scheduled for this vehicle', async () => {
    await expect(
      resolveScheduledOrderTarget(txWith([order('a', 0)]), 't', 's', {
        vehicleId: 'v',
        scheduledOrderId: 'other',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('answers VEHICLE_HAS_ACTIVE_ORDER when a concurrent request already took the order', async () => {
    const error = await resolveScheduledOrderTarget(
      txWith([], { id: 'a', order_number: 'WO-a' }),
      't',
      's',
      { vehicleId: 'v', scheduledOrderId: 'a' },
    ).catch((caught: unknown) => caught);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'VEHICLE_HAS_ACTIVE_ORDER',
      orderId: 'a',
    });
  });

  it('createSeparate leaves every appointment untouched', async () => {
    const tx = txWith([order('a', 2 * DAY_MS)]);
    const target = await resolveScheduledOrderTarget(tx, 't', 's', {
      vehicleId: 'v',
      createSeparate: true,
    });
    expect(target).toBeNull();
    expect(tx.workshopOrder.findMany).not.toHaveBeenCalled();
  });

  it('returns null without scheduled orders', async () => {
    expect(
      await resolveScheduledOrderTarget(txWith([]), 't', 's', {
        vehicleId: 'v',
      }),
    ).toBeNull();
  });
});

describe('appointment text guard (AUT-3906)', () => {
  const where = { id: 'a', tenantId: 't', siteId: 's' };
  const tx = (found: { id: string } | null) =>
    ({
      workshopOrder: { findFirst: vi.fn().mockResolvedValue(found) },
    }) as never;

  it('adds no condition when the client sends no expected text', () => {
    expect(expectedTextsWhere({})).toEqual({});
  });

  it('matches the expected texts, and an empty one as null or empty', () => {
    expect(
      expectedTextsWhere({
        expectedReportedIssue: 'Klappern',
        expectedNotes: '',
      }),
    ).toEqual({
      AND: [
        { reported_issue: 'Klappern' },
        { OR: [{ notes: null }, { notes: '' }] },
      ],
    });
  });

  it('refuses with SCHEDULED_ORDER_TEXT_CHANGED while the order is still scheduled', async () => {
    const error = await assertScheduledTextsUnchanged(tx({ id: 'a' }), where, {
      expectedNotes: 'alt',
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'SCHEDULED_ORDER_TEXT_CHANGED',
    });
  });

  it('stays silent when the order is gone or nothing was expected', async () => {
    await expect(
      assertScheduledTextsUnchanged(tx(null), where, { expectedNotes: 'alt' }),
    ).resolves.toBeUndefined();
    await expect(
      assertScheduledTextsUnchanged(tx({ id: 'a' }), where, {}),
    ).resolves.toBeUndefined();
  });
});

describe('a second appointment next to a live order (AUT-3776)', () => {
  const now = new Date('2026-12-22T09:00:00Z');
  const at = (iso: string) => new Date(iso);
  const window = (start: string, end: string) => ({
    start: at(start),
    end: at(end),
  });
  const order = (
    status: 'SCHEDULED' | 'INTAKE' | 'IN_PROGRESS',
    start: string | null,
    end: string | null = null,
  ) => ({
    status,
    scheduled_start_at: start ? at(start) : null,
    scheduled_end_at: end ? at(end) : null,
  });
  const shares = (live: ReturnType<typeof order>, start: string, end: string) =>
    liveOrderSharesDay(live, window(start, end), 'Europe/Vienna', now);

  it('keeps a running order and a later day apart', () => {
    expect(
      shares(order('INTAKE', null), '2027-01-12T08:00Z', '2027-01-12T09:00Z'),
    ).toBe(false);
  });

  it('a running order takes up today, and the days up to its planned end', () => {
    const running = order(
      'IN_PROGRESS',
      '2026-12-20T08:00Z',
      '2026-12-24T12:00Z',
    );
    expect(shares(running, '2026-12-22T14:00Z', '2026-12-22T15:00Z')).toBe(
      true,
    );
    expect(shares(running, '2026-12-24T14:00Z', '2026-12-24T15:00Z')).toBe(
      true,
    );
    expect(shares(running, '2026-12-25T08:00Z', '2026-12-25T09:00Z')).toBe(
      false,
    );
  });

  it('an overdue running order still takes up today', () => {
    const overdue = order('INTAKE', '2026-12-10T08:00Z', '2026-12-10T12:00Z');
    expect(shares(overdue, '2026-12-22T14:00Z', '2026-12-22T15:00Z')).toBe(
      true,
    );
    expect(shares(overdue, '2026-12-23T08:00Z', '2026-12-23T09:00Z')).toBe(
      false,
    );
  });

  it('a planned order blocks its own days only, in the site time zone', () => {
    // 23:30 UTC on 11.01. is already 12.01. in Vienna.
    const planned = order(
      'SCHEDULED',
      '2027-01-11T23:30Z',
      '2027-01-12T00:30Z',
    );
    expect(shares(planned, '2027-01-12T08:00Z', '2027-01-12T09:00Z')).toBe(
      true,
    );
    expect(shares(planned, '2027-01-11T08:00Z', '2027-01-11T09:00Z')).toBe(
      false,
    );
  });

  it('an end at midnight does not reach into the next day', () => {
    const planned = order(
      'SCHEDULED',
      '2027-01-11T20:00Z',
      '2027-01-11T23:00Z',
    );
    expect(shares(planned, '2027-01-12T08:00Z', '2027-01-12T09:00Z')).toBe(
      false,
    );
  });

  it('a planned order without a start counts as today', () => {
    const open = order('SCHEDULED', null);
    expect(shares(open, '2026-12-22T14:00Z', '2026-12-22T15:00Z')).toBe(true);
    expect(shares(open, '2027-01-12T08:00Z', '2027-01-12T09:00Z')).toBe(false);
  });

  it('asks only the live orders of this tenant, site and vehicle', async () => {
    const findMany = vi.fn().mockResolvedValue([] as never);
    const tx = { workshopOrder: { findMany } } as never;

    await assertNoLiveOrderOnDays(tx, 'tenant-1', 'site-1', {
      vehicleId: 'veh-1',
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          vehicle_id: 'veh-1',
          status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
        },
      }),
    );
  });

  it('blocks every live order when the new order has no window', async () => {
    const tx = {
      workshopOrder: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: 'o-1', order_number: 'WO-1' }] as never),
      },
    } as never;

    await expect(
      assertNoLiveOrderOnDays(tx, 'tenant-1', 'site-1', { vehicleId: 'veh-1' }),
    ).rejects.toMatchObject({
      response: { code: 'VEHICLE_HAS_ACTIVE_ORDER', orderId: 'o-1' },
    });
  });
});

describe('the guard reads a window as the booking stores it (AUT-3776)', () => {
  const orderOn = (day: string) => ({
    id: 'o-1',
    order_number: 'WO-1',
    status: 'SCHEDULED',
    scheduled_start_at: new Date(`${day}T09:00:00Z`),
    scheduled_end_at: new Date(`${day}T10:00:00Z`),
  });
  const guard = (day: string, start: string, end: string) => {
    const tx = {
      site: {
        findFirst: vi.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
      },
      workshopOrder: {
        findMany: vi.fn().mockResolvedValue([orderOn(day)] as never),
      },
    } as never;
    return assertNoLiveOrderOnDays(tx, 'tenant-1', 'site-1', {
      vehicleId: 'veh-1',
      scheduledStartAt: start,
      scheduledEndAt: end,
    });
  };

  // [case, day of the live order, requested start, requested end]
  it.each([
    [
      'late evening without offset',
      '2027-01-12',
      '2027-01-12T23:00',
      '2027-01-12T23:45',
    ],
    ['date-only end', '2027-01-12', '2027-01-12', '2027-01-13'],
  ])('%s: the same day blocks', async (_name, day, start, end) => {
    await expect(guard(day, start, end)).rejects.toMatchObject({
      response: { code: 'VEHICLE_HAS_ACTIVE_ORDER' },
    });
  });

  it.each([
    [
      'late evening without offset',
      '2027-01-13',
      '2027-01-12T23:00',
      '2027-01-12T23:45',
    ],
    ['date-only end at midnight', '2027-01-13', '2027-01-12', '2027-01-13'],
    [
      'unparsable value, left to the field error',
      '2027-01-12',
      '2027-W02',
      '2027-01-12T10:00',
    ],
  ])('%s: passes', async (_name, day, start, end) => {
    await expect(guard(day, start, end)).resolves.toBeUndefined();
  });
});
