import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { loadMechanicDayOverview } from './mechanic-day-overview.js';

// A fixed clock: Friday 2026-03-06 10:00 Vienna. The next working day is Monday.
const NOW = new Date('2026-03-06T09:00:00.000Z');
const vehicle = {
  id: 'v1',
  make: 'VW',
  model: 'Golf',
  year: 2020,
  plate: 'W-1',
};

const task = (over: Record<string, unknown> = {}) => ({
  id: 'task-1',
  title: 'Service',
  status: 'NOT_STARTED',
  mechanic_id: null,
  bay: null,
  ...over,
});

const order = (over: Record<string, unknown> = {}) => ({
  id: 'order-1',
  order_number: 'WO-1',
  status: 'SCHEDULED',
  site_id: 'site-1',
  site: { timezone: 'Europe/Vienna' },
  mechanic_id: 'me',
  scheduled_start_at: new Date('2026-03-09T07:00:00.000Z'),
  vehicle,
  bay: { id: 'bay-1', name: 'Bühne 1' },
  tasks: [task()],
  ...over,
});

function build(orders: unknown[], done: unknown[] = []) {
  const openingHours = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    site_id: 'site-1',
    weekday,
    is_closed: weekday >= 6,
  }));
  const prisma = {
    workshopOpeningHour: {
      findMany: vi.fn().mockResolvedValue(openingHours),
    },
    workshopHoliday: { findMany: vi.fn().mockResolvedValue([]) },
    workshopOrder: { findMany: vi.fn().mockResolvedValue(orders) },
    workshopTask: { findMany: vi.fn().mockResolvedValue(done) },
  };
  const run = () =>
    loadMechanicDayOverview(prisma as unknown as PrismaService, {
      tenantId: 'tenant-1',
      mechanicId: 'me',
      memberSiteIds: ['site-1'],
      queueTaskIds: new Set(['in-queue']),
      now: NOW,
    });
  return { prisma, run };
}

describe('loadMechanicDayOverview (AUT-3205)', () => {
  it('lists a SCHEDULED order of the next working day as planned, car not there', async () => {
    const { run } = build([order()]);

    const { planned } = await run();

    expect(planned).toEqual([
      {
        orderId: 'order-1',
        orderNumber: 'WO-1',
        vehicle,
        bay: { id: 'bay-1', name: 'Bühne 1' },
        day: '2026-03-09',
        isToday: false,
        startAt: '2026-03-09T07:00:00.000Z',
        carArrived: false,
        taskTitles: ['Service'],
      },
    ]);
  });

  it('skips other days, foreign, done and already queued tasks', async () => {
    const { run } = build([
      order({ scheduled_start_at: new Date('2026-03-10T07:00:00.000Z') }),
      order({ tasks: [task({ mechanic_id: 'other' })] }),
      order({ tasks: [task({ status: 'DONE' })] }),
      order({ tasks: [task({ id: 'in-queue' })] }),
    ]);

    expect((await run()).planned).toEqual([]);
  });

  it('keeps an own appointment without tasks and marks an arrived car', async () => {
    const { run } = build([
      order({ tasks: [], status: 'INTAKE', scheduled_start_at: NOW }),
    ]);

    expect((await run()).planned).toMatchObject([
      { day: '2026-03-06', isToday: true, carArrived: true, taskTitles: [] },
    ]);
  });

  it('lists tasks completed today with the booked time, not yesterday’s', async () => {
    const done = (id: string, changedAt: string) => ({
      id,
      title: 'Brakes',
      status_changed_at: new Date(changedAt),
      workshop_order: { order_number: 'WO-2', vehicle },
      labor_entries: [
        {
          started_at: new Date('2026-03-06T06:00:00.000Z'),
          ended_at: new Date('2026-03-06T07:15:00.000Z'),
        },
      ],
    });
    const { run } = build(
      [],
      [
        done('today', '2026-03-06T07:15:00.000Z'),
        done('yesterday', '2026-03-05T15:00:00.000Z'),
      ],
    );

    expect((await run()).doneToday).toEqual([
      {
        taskId: 'today',
        taskTitle: 'Brakes',
        orderNumber: 'WO-2',
        vehicle,
        bookedMinutes: 75,
      },
    ]);
  });

  it('scopes both queries to tenant, member sites and the own assignment, without customer data', async () => {
    const { prisma, run } = build([]);

    await run();

    const planned = prisma.workshopOrder.findMany.mock.calls[0][0];
    const done = prisma.workshopTask.findMany.mock.calls[0][0];
    expect(planned.where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: { in: ['site-1'] },
    });
    expect(done.where).toMatchObject({
      tenant_id: 'tenant-1',
      workshop_order: { site_id: { in: ['site-1'] } },
      OR: [
        { mechanic_id: 'me' },
        { mechanic_id: null, workshop_order: { mechanic_id: 'me' } },
      ],
    });
    expect(JSON.stringify([planned.select, done.select])).not.toMatch(
      /customer|price/i,
    );
  });
});
