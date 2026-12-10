import { WorkshopBoardService } from './workshop-board.service.js';

const OPENING_HOURS = Array.from({ length: 7 }, (_, weekday) => ({
  id: `h-${weekday}`,
  tenant_id: 'tenant-1',
  site_id: 'site-1',
  weekday,
  is_closed: false,
  open_time: '07:00',
  close_time: '17:00',
}));
const SETTINGS = {
  getSettingsForSite: jest
    .fn()
    .mockResolvedValue({ timezone: 'Europe/Vienna', openingHours: OPENING_HOURS }),
};

describe('WorkshopBoardService.getBoardActive', () => {
  const start = new Date('2026-12-07T07:00:00.000Z');
  const end = new Date('2026-12-07T09:00:00.000Z');

  function build(findMany: jest.Mock) {
    const prisma = {
      workshopOrder: { findMany },
      workshopHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      inventoryStock: { findMany: jest.fn().mockResolvedValue([]) },
      catalogItem: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new WorkshopBoardService(
      prisma as never,
      { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      SETTINGS as never,
    );
    return { service, findMany };
  }

  const baseOrder = {
    id: 'o1',
    order_number: 'WO-2026-0003',
    status: 'INTAKE',
    customer: null,
    vehicle: { id: 'v1', make: 'Skoda', model: 'Octavia', year: 2020, plate: null },
    mechanic_id: null,
    bay_id: null,
    staging_location_id: null,
    tasks: [],
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
  };

  it('returns the scheduled window and keeps the tenant/site scope', async () => {
    const { service, findMany } = build(
      jest.fn().mockResolvedValue([
        { ...baseOrder, scheduled_start_at: start, scheduled_end_at: end },
      ]),
    );

    const result = await service.getBoardActive();

    expect(result.data[0]).toMatchObject({
      scheduledStartAt: start,
      scheduledEndAt: end,
    });
    expect(findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
    });
  });

  it('returns null for unplanned orders', async () => {
    const { service } = build(
      jest.fn().mockResolvedValue([
        { ...baseOrder, scheduled_start_at: null, scheduled_end_at: null },
      ]),
    );

    const result = await service.getBoardActive();

    expect(result.data[0]).toMatchObject({
      scheduledStartAt: null,
      scheduledEndAt: null,
    });
  });
});

describe('WorkshopBoardService.getBoardResources (AUT-1405)', () => {
  it.each(['WORKSHOP_MANAGER', 'SALES', 'ACCOUNTING', 'APPRENTICE', 'DETAILER', 'OTHER'])(
    'lists only active MECHANIC rows of the tenant, never %s staff',
    async () => {
      const findMany = jest.fn().mockResolvedValue([
        {
          id: 'm1',
          name: 'Mech',
          role: 'MECHANIC',
          is_active: true,
          sort_order: 0,
          workSchedules: [],
        },
      ]);
      const prisma = {
        employee: { findMany },
        site: {
          findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
        },
        bay: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const service = new WorkshopBoardService(
        prisma as never,
        { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
        { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
        SETTINGS as never,
      );

      const result = await service.getBoardResources();

      expect(findMany.mock.calls[0][0].where).toEqual({
        tenant_id: 'tenant-1',
        role: 'MECHANIC',
        is_active: true,
      });
      expect(result.mechanics.map((m) => m.id)).toEqual(['m1']);
    },
  );
});

describe('WorkshopBoardService.getBoardResources site scope (AUT-1858)', () => {
  const row = (id: string, site: string | null | undefined) => ({
    id,
    name: id,
    role: 'MECHANIC',
    is_active: true,
    sort_order: 0,
    workSchedules: site === undefined ? [] : [{ site_id: site }],
  });

  it('keeps only mechanics whose current schedule version is at the active site', async () => {
    const prisma = {
      employee: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            row('here', 'site-1'),
            row('moved-away', 'site-2'),
            row('all-sites', null),
            row('no-schedule', undefined),
          ]),
      },
      site: {
        findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
      },
      bay: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new WorkshopBoardService(
      prisma as never,
      { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      SETTINGS as never,
    );

    const result = await service.getBoardResources();

    expect(result.mechanics.map((m) => m.id)).toEqual([
      'here',
      'all-sites',
      'no-schedule',
    ]);
    const select = prisma.employee.findMany.mock.calls[0][0].select.workSchedules;
    expect(select.take).toBe(1);
    expect(select.orderBy).toEqual({ effective_from: 'desc' });
  });
});

describe('WorkshopBoardService workload hours (AUT-1867)', () => {
  const service = (prisma: object) =>
    new WorkshopBoardService(
      prisma as never,
      { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      SETTINGS as never,
    );

  const labor = (quantity: number) => ({
    id: `li-${quantity}`,
    type: 'LABOR',
    item_no: 'L',
    description: 'Arbeit',
    quantity,
    unit_price: 90,
    part_execution_status: null,
  });

  it('sums only LABOR quantities of all tasks as plannedLaborHours', async () => {
    const part = { ...labor(9), type: 'PART', item_no: 'P1' };
    const prisma = {
      workshopHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      workshopOrder: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'o1',
            order_number: 'WO-1',
            status: 'INTAKE',
            customer: null,
            vehicle: { id: 'v', make: 'a', model: 'b', year: 2020, plate: null },
            mechanic_id: 'm1',
            bay_id: null,
            staging_location_id: null,
            scheduled_start_at: null,
            scheduled_end_at: null,
            tasks: [
              { id: 't1', title: 'A', status: 'OPEN', mechanic_id: null, line_items: [labor(1.5), part] },
              { id: 't2', title: 'B', status: 'OPEN', mechanic_id: null, line_items: [labor(2)] },
            ],
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ]),
      },
      inventoryStock: { findMany: jest.fn().mockResolvedValue([]) },
      catalogItem: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const result = await service(prisma).getBoardActive();

    expect(result.data[0].plannedLaborHours).toBe(3.5);
  });

  it('returns net target hours of today per mechanic, 0 on a day off, null without schedule', async () => {
    const todayWeekday = (() => {
      const day = new Date().getUTCDay();
      return day === 0 ? 7 : day;
    })();
    const day = (isWorking: boolean) => ({
      weekday: todayWeekday,
      is_working: isWorking,
      start_time: isWorking ? '07:30' : null,
      end_time: isWorking ? '16:30' : null,
      break_minutes: isWorking ? 78 : 0,
    });
    const row = (id: string, workSchedules: object[]) => ({
      id,
      name: id,
      role: 'MECHANIC',
      is_active: true,
      sort_order: 0,
      workSchedules,
    });
    const prisma = {
      employee: {
        findMany: jest.fn().mockResolvedValue([
          row('works', [{ site_id: null, days: [day(true)] }]),
          row('off', [{ site_id: null, days: [day(false)] }]),
          row('none', []),
        ]),
      },
      site: {
        findFirst: jest.fn().mockResolvedValue({ timezone: 'UTC' }),
      },
      bay: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const result = await service(prisma).getBoardResources();

    expect(result.mechanics.map((m) => [m.id, m.targetHoursToday])).toEqual([
      ['works', 7.7],
      ['off', 0],
      ['none', null],
    ]);
    const select = prisma.employee.findMany.mock.calls[0][0].select.workSchedules;
    expect(select.select).toEqual({
      site_id: true,
      days: {
        select: {
          weekday: true,
          is_working: true,
          start_time: true,
          end_time: true,
          break_minutes: true,
        },
      },
    });
  });
});

describe('WorkshopBoardService plannedLaborHoursToday (AUT-1867, capacity day rule)', () => {
  // Wed 2026-12-09 10:00 Vienna; only the clock is faked, promises keep working.
  const NOW = new Date('2026-12-09T09:00:00.000Z');
  beforeEach(() => {
    jest.useFakeTimers({
      now: NOW,
      doNotFake: [
        'nextTick',
        'setImmediate',
        'clearImmediate',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'queueMicrotask',
      ],
    });
  });
  afterEach(() => jest.useRealTimers());

  const order = (
    id: string,
    over: {
      status?: string;
      start: string | null;
      end?: string | null;
      hours: number;
    },
  ) => ({
    id,
    order_number: id,
    status: over.status ?? 'IN_PROGRESS',
    customer: null,
    vehicle: { id: 'v', make: 'a', model: 'b', year: 2020, plate: null },
    mechanic_id: 'm1',
    bay_id: null,
    staging_location_id: null,
    scheduled_start_at: over.start ? new Date(over.start) : null,
    scheduled_end_at: over.end ? new Date(over.end) : null,
    tasks: [
      {
        id: `t-${id}`,
        title: 'T',
        status: 'OPEN',
        mechanic_id: null,
        line_items: [
          {
            id: `li-${id}`,
            type: 'LABOR',
            item_no: 'L',
            description: 'x',
            quantity: over.hours,
            unit_price: 90,
            part_execution_status: null,
          },
        ],
      },
    ],
    createdAt: NOW,
    updatedAt: NOW,
  });

  it.each([
    ['planned for a future day counts 0 today', { start: '2026-12-11T07:00:00.000Z', end: '2026-12-11T11:00:00.000Z', hours: 8, status: 'SCHEDULED' }, 0, 8],
    ['single-day order today counts fully', { start: '2026-12-09T07:00:00.000Z', end: '2026-12-09T11:00:00.000Z', hours: 4 }, 4, 4],
    ['multi-day order counts only its share of today', { start: '2026-12-09T07:00:00.000Z', end: '2026-12-11T15:00:00.000Z', hours: 15 }, 5, 15],
    ['overdue active order is carried over to today', { start: '2026-12-07T07:00:00.000Z', end: '2026-12-07T11:00:00.000Z', hours: 3 }, 3, 3],
    ['SCHEDULED order without a start counts nothing', { start: null, hours: 6, status: 'SCHEDULED' }, 0, 6],
    ['order on the floor without a start counts today', { start: null, hours: 2, status: 'INTAKE' }, 2, 2],
  ])('%s', async (_name, over, today, total) => {
    const prisma = {
      workshopOrder: { findMany: jest.fn().mockResolvedValue([order('o1', over)]) },
      workshopHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      inventoryStock: { findMany: jest.fn().mockResolvedValue([]) },
      catalogItem: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new WorkshopBoardService(
      prisma as never,
      { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      SETTINGS as never,
    );

    const result = await service.getBoardActive();

    expect(result.data[0]).toMatchObject({
      plannedLaborHoursToday: today,
      plannedLaborHours: total,
    });
    expect(prisma.workshopHoliday.findMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', site_id: 'site-1' },
    });
  });
});
