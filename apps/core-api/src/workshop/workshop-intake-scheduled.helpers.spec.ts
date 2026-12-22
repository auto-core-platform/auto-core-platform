import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  assertScheduledTextsUnchanged,
  expectedTextsWhere,
  resolveScheduledOrderTarget,
} from './workshop-intake-scheduled.helpers.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function txWith(orders: unknown[], live: unknown = null) {
  return {
    site: {
      findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
    },
    workshopOrder: {
      findMany: jest.fn().mockResolvedValue(orders),
      findFirst: jest.fn().mockResolvedValue(live),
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
  const where = { id: 'a', tenant_id: 't', site_id: 's' };
  const tx = (found: { id: string } | null) =>
    ({
      workshopOrder: { findFirst: jest.fn().mockResolvedValue(found) },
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
