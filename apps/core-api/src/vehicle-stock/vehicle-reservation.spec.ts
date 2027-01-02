import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  assertReservationUntilNotPast,
  mapReservationHistory,
  saleReservationDeposit,
} from './vehicle-reservation.js';

describe('mapReservationHistory (AUT-2669)', () => {
  const row = {
    id: 'a1',
    occurred_at: new Date('2026-12-01T09:00:00Z'),
    actor_user_id: 'u1',
    before: null,
    after: { customer_name: 'Pilot Kunde', reserved_until: null, note: null },
    diff: { event: 'RESERVED' },
  };

  it('names the actor from the id resolved at read time, not from the row', () => {
    const [line] = mapReservationHistory(
      [row],
      new Map(),
      new Map([['u1', 'Anna Huber']]),
    );
    expect(line.actor_name).toBe('Anna Huber');
    expect(line).not.toHaveProperty('actor_email');
  });

  it('has no actor name for an unknown id or a row without actor', () => {
    const lines = mapReservationHistory([
      row,
      { ...row, id: 'a2', actor_user_id: null },
    ]);
    expect(lines.map((l) => l.actor_name)).toEqual([null, null]);
  });
});

describe('saleReservationDeposit (AUT-4600)', () => {
  const sale = {
    status: 'DRAFT' as const,
    customer_id: 'company',
    reservation_deposit_snapshot: null,
    vehicle: {
      reserved_for_customer_id: 'driver',
      reservation_deposit: new Prisma.Decimal(300),
    },
  };

  it('is the deposit of the driver on a leasing sale', () => {
    const leased = { ...sale, financing: { driver_customer_id: 'driver' } };
    expect(saleReservationDeposit(leased)?.toNumber()).toBe(300);
    expect(saleReservationDeposit(sale)).toBeNull();
  });
});

describe('assertReservationUntilNotPast (AUT-3596)', () => {
  // 23:30 UTC on 9 June is already 10 June in Vienna.
  const now = new Date('2026-06-09T23:30:00.000Z');

  it('refuses a day before today in Vienna', () => {
    expect(() =>
      assertReservationUntilNotPast('cust-1', '2026-06-09', now),
    ).toThrow('The reservation cannot end in the past.');
  });

  it.each([
    ['today', 'cust-1', '2026-06-10'],
    ['no validity day', 'cust-1', null],
    ['a release', null, '2020-01-01'],
  ])('accepts %s', (_case, customerId, until) => {
    expect(() =>
      assertReservationUntilNotPast(customerId, until, now),
    ).not.toThrow();
  });
});
