import { describe, expect, it, vi } from 'vitest';
import { loadIntakeDay } from './workshop-intake-day.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const range = {
  from: new Date('2026-03-02T00:00:00Z'),
  to: new Date('2026-03-03T00:00:00Z'),
};

function order(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    order_number: id,
    status: 'INTAKE',
    createdAt: new Date('2026-03-02T07:00:00Z'),
    reported_issue: null,
    customer: null,
    vehicle: { id: 'v', make: 'VW', model: 'Golf', year: 2020, plate: null },
    check_in: null,
    loaner_bookings: [],
    visits: [],
    ...extra,
  };
}

describe('loadIntakeDay (AUT-3923)', () => {
  it('takes the appointment acceptance over the creation time and keeps tenant and site', async () => {
    const acceptedAt = new Date('2026-03-02T09:00:00Z');
    const findEvents = vi
      .fn()
      .mockResolvedValue([{ entity_id: 'booked', occurred_at: acceptedAt }]);
    const findOrders = vi.fn().mockResolvedValue([
      order('booked', {
        createdAt: new Date('2026-02-20T07:00:00Z'),
        check_in: { status: 'COMPLETED' },
      }),
      order('walk-in', {
        status: 'COMPLETED',
        loaner_bookings: [{ id: 'l' }],
      }),
    ]);
    const prisma = {
      domainEvent: { findMany: findEvents },
      workshopOrder: { findMany: findOrders },
    } as unknown as PrismaService;

    const rows = await loadIntakeDay(
      prisma,
      { tenantId: 't', siteId: 's' },
      range,
    );

    expect(rows).toEqual([
      expect.objectContaining({
        orderId: 'walk-in',
        checkInOpen: false,
        loanerCar: true,
      }),
      expect.objectContaining({
        orderId: 'booked',
        acceptedAt: acceptedAt.toISOString(),
        checkInOpen: false,
      }),
    ]);
    for (const [args] of [...findEvents.mock.calls, ...findOrders.mock.calls]) {
      expect(args.where).toMatchObject({ tenant_id: 't', site_id: 's' });
    }
  });

  it('lists a second-visit arrival by its own time and asks for customer orders only', async () => {
    const returnedAt = new Date('2026-03-02T11:00:00Z');
    const findOrders = vi.fn().mockResolvedValue([
      order('back', {
        createdAt: new Date('2026-02-20T07:00:00Z'),
        status: 'IN_PROGRESS',
        visits: [{ returned_at: returnedAt }],
      }),
    ]);
    const prisma = {
      domainEvent: { findMany: vi.fn().mockResolvedValue([]) },
      workshopOrder: { findMany: findOrders },
    } as unknown as PrismaService;

    const rows = await loadIntakeDay(
      prisma,
      { tenantId: 't', siteId: 's' },
      range,
    );

    expect(rows).toEqual([
      expect.objectContaining({
        orderId: 'back',
        acceptedAt: returnedAt.toISOString(),
      }),
    ]);
    const [[args]] = findOrders.mock.calls;
    expect(args.where.purpose).toBe('CUSTOMER_REPAIR');
    expect(args.where.OR).toContainEqual({
      visits: {
        some: {
          tenant_id: 't',
          returned_at: { gte: range.from, lt: range.to },
        },
      },
    });
  });
});
