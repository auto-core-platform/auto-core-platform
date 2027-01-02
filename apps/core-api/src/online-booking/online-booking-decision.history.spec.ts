import { describe, expect, it, vi } from 'vitest';
import { OnlineBookingDecisionService } from './online-booking-decision.service.js';

const NOW = new Date('2026-12-10T10:00:00Z'); // a Thursday

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'r-1',
    status: 'REJECTED',
    customer_name: 'Lena Huber-Schmid',
    email: 'lena@example.com',
    plate: 'W 777 LH',
    vehicle_label: null,
    scheduled_start_at: new Date('2026-12-14T08:00:00Z'),
    reason: 'NO_CAPACITY',
    decided_at: new Date('2026-12-09T08:00:00Z'),
    hold_expires_at: null,
    updatedAt: new Date('2026-12-09T08:00:00Z'),
    appointment_type: { name: 'Service' },
    order: null,
    decided_by: { firstName: 'Anna', lastName: 'Berger', email: 'a@x.at' },
    ...overrides,
  };
}

function setup(rows: unknown[], expired = 0) {
  const findMany = vi.fn().mockResolvedValue(rows);
  const count = vi.fn().mockResolvedValue(expired);
  const service = new OnlineBookingDecisionService(
    { workshopBookingRequest: { findMany, count } } as never,
    { getTenantId: () => Promise.resolve('t-1') } as never,
    { getSiteId: () => Promise.resolve('s-1') } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, findMany, count };
}

describe('OnlineBookingDecisionService.history (AUT-1891)', () => {
  it('maps rejected, accepted and lapsed rows and scopes by tenant and site', async () => {
    const { service, findMany } = setup(
      [
        row(),
        row({
          id: 'r-2',
          status: 'ACCEPTED',
          reason: null,
          order: { id: 'o-1', order_number: 'WO-1' },
        }),
        row({
          id: 'r-3',
          status: 'HELD',
          reason: null,
          decided_at: null,
          hold_expires_at: new Date('2026-12-10T06:00:00Z'),
        }),
      ],
      2,
    );

    const result = await service.history({}, NOW);

    expect(
      result.items.map((i) => [i.status, i.reason, i.orderNumber]),
    ).toEqual([
      ['REJECTED', 'NO_CAPACITY', null],
      ['ACCEPTED', null, 'WO-1'],
      ['EXPIRED', 'EXPIRED', null],
    ]);
    expect(result.items[2]?.decidedAt).toBe('2026-12-10T06:00:00.000Z');
    expect(result.items.map((i) => i.decidedByName)).toEqual([
      'Anna Berger',
      'Anna Berger',
      'Anna Berger',
    ]);
    expect(result.expiredThisWeek).toBe(2);
    expect(result.nextCursor).toBeNull();
    const where = (findMany.mock.calls[0] as [{ where: object }])[0].where;
    expect(where).toMatchObject({ tenant_id: 't-1', site_id: 's-1' });
  });

  it('names the decider by email without a name and null without a user (AUT-1892)', async () => {
    const { service } = setup([
      row({ decided_by: { firstName: null, lastName: null, email: 'b@x.at' } }),
      row({ id: 'r-9', decided_by: null }),
    ]);

    const result = await service.history({}, NOW);

    expect(result.items.map((i) => i.decidedByName)).toEqual(['b@x.at', null]);
  });

  it('pages with a cursor and filters by name, email and plate', async () => {
    const { service, findMany } = setup([row({ id: 'a' }), row({ id: 'b' })]);

    const page = await service.history({ limit: 1, q: ' w 7-77 ' }, NOW);

    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBe('2026-12-09T08:00:00.000Z|a');
    const args = (
      findMany.mock.calls[0] as [{ take: number; where: object }]
    )[0];
    expect(args.take).toBe(2);
    expect(JSON.stringify(args.where)).toContain(
      '"plate_normalized":{"contains":"W777"}',
    );
    expect(JSON.stringify(args.where)).toContain(
      '"email_normalized":{"contains":"w 7-77"}',
    );

    await service.history({ cursor: page.nextCursor ?? '' }, NOW);
    expect(JSON.stringify(findMany.mock.calls[1])).toContain('"id":{"lt":"a"}');
    await service.history({ cursor: 'garbage' }, NOW);
    expect(JSON.stringify(findMany.mock.calls[2])).not.toContain(
      '"lt":"garbage"',
    );
  });
});
