import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { loadCompletionDays } from './workshop-capacity.finished.js';
import {
  toCapacityOrderRows,
  type CapacitySourceOrder,
  type CapacityWindow,
} from './workshop-capacity.helpers.js';

const week: CapacityWindow = {
  timezone: 'Europe/Vienna',
  today: '2026-10-14',
  dates: [
    '2026-10-12',
    '2026-10-13',
    '2026-10-14',
    '2026-10-15',
    '2026-10-16',
    '2026-10-17',
    '2026-10-18',
  ],
  hoursFor: () => ({ isClosed: false, openTime: '08:00', closeTime: '17:00' }),
};

function order(
  overrides: Partial<CapacitySourceOrder> = {},
): CapacitySourceOrder {
  return {
    id: 'o-1',
    order_number: 'WO-1',
    status: 'COMPLETED',
    bay_id: 'bay-1',
    mechanic_id: null,
    scheduled_start_at: new Date('2026-10-12T06:00:00.000Z'),
    scheduled_end_at: new Date('2026-10-12T10:00:00.000Z'),
    vehicle: { plate: 'W-1' },
    tasks: [{ line_items: [{ quantity: new Prisma.Decimal(4) }] }],
    ...overrides,
  };
}

const daysOf = (source: CapacitySourceOrder) =>
  toCapacityOrderRows(source, week).map((row) => [
    row.localDate,
    row.plannedLaborHours.toNumber(),
    row.carriedOverFrom,
  ]);

const walkIn = { scheduled_start_at: null, scheduled_end_at: null };

describe('finished orders on the capacity grid (AUT-3827)', () => {
  it.each(['COMPLETED', 'INVOICED'])(
    'keeps the full planned hours of a %s order on its past day',
    (status) => {
      expect(daysOf(order({ status }))).toEqual([['2026-10-12', 4, null]]);
    },
  );

  it('keeps an overdue order on today when it is completed today', () => {
    expect(daysOf(order({ completedOn: '2026-10-14' }))).toEqual([
      ['2026-10-14', 4, null],
    ]);
  });

  it('puts it back on its planned day once the completion day is over', () => {
    expect(daysOf(order({ completedOn: '2026-10-13' }))).toEqual([
      ['2026-10-12', 4, null],
    ]);
  });

  it('counts a finished walk-in on its completion day', () => {
    expect(daysOf(order({ ...walkIn, completedOn: '2026-10-13' }))).toEqual([
      ['2026-10-13', 4, null],
    ]);
  });

  it('leaves out a finished walk-in without a known completion day', () => {
    expect(daysOf(order(walkIn))).toEqual([]);
  });
});

describe('loadCompletionDays (AUT-3827)', () => {
  const event = (
    entityId: string,
    from: string,
    to: string,
    occurredAt: string,
  ) => ({
    entity_id: entityId,
    occurred_at: new Date(occurredAt),
    payload: { from_status: from, to_status: to },
  });

  it('maps each finished order to its latest site-local completion day, scoped to tenant and site', async () => {
    const findMany = vi.fn().mockResolvedValue([
      event('a', 'IN_PROGRESS', 'COMPLETED', '2026-10-12T08:00:00Z'),
      // 23:30 UTC is already the next day in Vienna.
      event('a', 'IN_PROGRESS', 'COMPLETED', '2026-10-12T23:30:00Z'),
      // Invoicing a completed order is not a completion.
      event('a', 'COMPLETED', 'INVOICED', '2026-10-15T08:00:00Z'),
      event('b', 'INTAKE', 'INVOICED', '2026-10-14T08:00:00Z'),
      event('c', 'SCHEDULED', 'INTAKE', '2026-10-14T08:00:00Z'),
    ]);
    const from = new Date('2026-10-11T22:00:00Z');
    const to = new Date('2026-10-18T22:00:00Z');

    const days = await loadCompletionDays(
      { domainEvent: { findMany } } as unknown as PrismaService,
      {
        tenantId: 'tenant-1',
        siteId: 'site-1',
        from,
        to,
        timezone: 'Europe/Vienna',
      },
    );

    expect([...days]).toEqual([
      ['a', '2026-10-13'],
      ['b', '2026-10-14'],
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          occurred_at: { gte: from, lt: to },
        }),
      }),
    );
  });
});
