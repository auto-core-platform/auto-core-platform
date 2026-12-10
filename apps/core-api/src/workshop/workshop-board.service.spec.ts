import { WorkshopBoardService } from './workshop-board.service.js';

describe('WorkshopBoardService.getBoardActive', () => {
  const start = new Date('2026-12-07T07:00:00.000Z');
  const end = new Date('2026-12-07T09:00:00.000Z');

  function build(
    findMany: jest.Mock,
    laborFindMany: jest.Mock = jest.fn().mockResolvedValue([]),
  ) {
    const prisma = {
      workshopOrder: { findMany },
      laborEntry: { findMany: laborFindMany },
      inventoryStock: { findMany: jest.fn().mockResolvedValue([]) },
      catalogItem: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new WorkshopBoardService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
      } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
    );
    return { service, findMany, laborFindMany };
  }

  const baseOrder = {
    id: 'o1',
    order_number: 'WO-2026-0003',
    status: 'INTAKE',
    customer: null,
    vehicle: {
      id: 'v1',
      make: 'Skoda',
      model: 'Octavia',
      year: 2020,
      plate: null,
    },
    mechanic_id: null,
    bay_id: null,
    staging_location_id: null,
    tasks: [],
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
  };

  it('returns the scheduled window and keeps the tenant/site scope', async () => {
    const { service, findMany } = build(
      jest
        .fn()
        .mockResolvedValue([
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

  it('returns completed, uninvoiced orders separately with tenant/site scope (AUT-1861)', async () => {
    const done = new Date('2026-12-07T14:30:00.000Z');
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'o9',
          order_number: 'WO-2026-0005',
          updatedAt: done,
          customer: null,
          vehicle: { id: 'v9', make: 'Skoda', model: 'Fabia', year: 2019, plate: 'MD-818UA' },
        },
      ]);
    const { service } = build(findMany);

    const result = await service.getBoardActive();

    expect(result.data).toEqual([]);
    expect(result.completed).toEqual([
      {
        id: 'o9',
        orderNumber: 'WO-2026-0005',
        customer: null,
        vehicle: { id: 'v9', make: 'Skoda', model: 'Fabia', year: 2019, plate: 'MD-818UA' },
        completedAt: done,
      },
    ]);
    const where = findMany.mock.calls[1][0].where;
    expect(where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      status: 'COMPLETED',
    });
    expect(where.invoices).toEqual({ none: { status: { not: 'CANCELLED' } } });
  });

  it('returns an empty completed list when nothing is waiting for pickup', async () => {
    const { service } = build(jest.fn().mockResolvedValue([]));
    const result = await service.getBoardActive();
    expect(result.completed).toEqual([]);
  });

  it('adds the running mechanic, start and pause reason per task (tenant scoped)', async () => {
    const since = new Date('2026-12-07T07:12:00.000Z');
    const task = (id: string, status: string) => ({
      id,
      title: id,
      status,
      mechanic_id: null,
      line_items: [],
    });
    const { service, laborFindMany } = build(
      jest.fn().mockResolvedValue([
        {
          ...baseOrder,
          scheduled_start_at: null,
          scheduled_end_at: null,
          tasks: [
            task('t1', 'IN_PROGRESS'),
            task('t2', 'PAUSED'),
            task('t3', 'NOT_STARTED'),
          ],
        },
      ]),
      jest.fn().mockResolvedValue([
        {
          workshop_task_id: 't1',
          started_at: since,
          ended_at: null,
          pause_reason: null,
          employee: { name: 'Lukas' },
        },
        {
          workshop_task_id: 't2',
          started_at: since,
          ended_at: new Date('2026-12-07T08:00:00.000Z'),
          pause_reason: 'WAITING_PARTS',
          employee: { name: 'Lukas' },
        },
      ]),
    );

    const result = await service.getBoardActive();

    const [t1, t2, t3] = result.data[0].tasks;
    expect(t1).toMatchObject({
      runningSince: since,
      runningMechanicName: 'Lukas',
      pauseReason: null,
    });
    expect(t2).toMatchObject({
      runningSince: null,
      pauseReason: 'WAITING_PARTS',
    });
    expect(t3).toMatchObject({ runningSince: null, pauseReason: null });
    expect(laborFindMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
    });
  });

  it.each([
    ['IN_PROGRESS', 'OTHER', 'OTHER'],
    ['IN_PROGRESS', 'AUTO_SHIFT_CLOSE', 'AUTO_SHIFT_CLOSE'],
    ['WAITING_CUSTOMER', 'WAITING_CUSTOMER', 'WAITING_CUSTOMER'],
    ['DONE', 'OTHER', null],
    ['NOT_STARTED', 'OTHER', null],
  ])(
    'task status %s with closed entry reason %s gives pauseReason %s',
    async (status, reason, expected) => {
      const { service } = build(
        jest.fn().mockResolvedValue([
          {
            ...baseOrder,
            scheduled_start_at: null,
            scheduled_end_at: null,
            tasks: [
              {
                id: 't1',
                title: 't1',
                status,
                mechanic_id: null,
                line_items: [],
              },
            ],
          },
        ]),
        jest.fn().mockResolvedValue([
          {
            workshop_task_id: 't1',
            started_at: start,
            ended_at: end,
            pause_reason: reason,
            employee: { name: 'Lukas' },
          },
        ]),
      );

      const result = await service.getBoardActive();

      expect(result.data[0].tasks[0].pauseReason).toBe(expected);
    },
  );

  it('returns null for unplanned orders', async () => {
    const { service } = build(
      jest
        .fn()
        .mockResolvedValue([
          { ...baseOrder, scheduled_start_at: null, scheduled_end_at: null },
        ]),
    );

    const result = await service.getBoardActive();

    expect(result.data[0]).toMatchObject({
      scheduledStartAt: null,
      scheduledEndAt: null,
    });
  });

  describe('day filter (Europe/Vienna)', () => {
    afterEach(() => jest.useRealTimers());

    it('keeps on-floor, unplanned and overdue orders but drops appointments after the day', async () => {
      const { service, findMany } = build(jest.fn().mockResolvedValue([]));
      await service.getBoardActive('2026-12-06');

      const where = findMany.mock.calls[0][0].where;
      expect(where).toMatchObject({ tenant_id: 'tenant-1', site_id: 'site-1' });
      // 2026-12-07 00:00 Vienna (CET) is 2026-12-06T23:00:00Z.
      expect(where.OR).toEqual([
        { status: { not: 'SCHEDULED' } },
        { scheduled_start_at: null },
        { scheduled_start_at: { lt: new Date('2026-12-06T23:00:00.000Z') } },
      ]);
    });

    it('uses the summer-time offset for the day boundary', async () => {
      const { service, findMany } = build(jest.fn().mockResolvedValue([]));
      await service.getBoardActive('2026-07-10');

      const where = findMany.mock.calls[0][0].where;
      expect(where.OR[2]).toEqual({
        scheduled_start_at: { lt: new Date('2026-07-10T22:00:00.000Z') },
      });
    });

    it('defaults to today in Vienna, not in UTC', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-06T23:30:00.000Z') });
      const { service, findMany } = build(jest.fn().mockResolvedValue([]));
      await service.getBoardActive();

      // 23:30Z on the 6th is already the 7th in Vienna, so the cut-off is the start of the 8th.
      expect(findMany.mock.calls[0][0].where.OR[2]).toEqual({
        scheduled_start_at: { lt: new Date('2026-12-07T23:00:00.000Z') },
      });
    });

    it('rejects a calendar-impossible date', async () => {
      const { service, findMany } = build(jest.fn());
      await expect(service.getBoardActive('2026-02-31')).rejects.toThrow(
        'valid YYYY-MM-DD',
      );
      expect(findMany).not.toHaveBeenCalled();
    });
  });
});

describe('WorkshopBoardService.getBoardActive includeDone (AUT-1863)', () => {
  function build(findMany: jest.Mock) {
    const prisma = {
      workshopOrder: { findMany },
      inventoryStock: { findMany: jest.fn().mockResolvedValue([]) },
      catalogItem: { findMany: jest.fn().mockResolvedValue([]) },
    };
    return new WorkshopBoardService(
      prisma as never,
      { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
    );
  }

  it('adds only orders finished on the board day, still scoped to tenant and site', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await build(findMany).getBoardActive('2026-12-07', true);

    const where = findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ tenant_id: 'tenant-1', site_id: 'site-1' });
    expect(where.OR).toHaveLength(2);
    expect(where.OR[1].status.in).toEqual(['COMPLETED', 'INVOICED']);
    // Vienna is UTC+1 in December: the day runs from 2026-12-06T23:00Z to 2026-12-07T23:00Z.
    expect(where.OR[1].updatedAt).toEqual({
      gte: new Date('2026-12-06T23:00:00.000Z'),
      lt: new Date('2026-12-07T23:00:00.000Z'),
    });
  });

  it('keeps finished orders out by default', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await build(findMany).getBoardActive('2026-12-07');

    const where = findMany.mock.calls[0][0].where;
    expect(where.status.in).toEqual(['SCHEDULED', 'INTAKE', 'IN_PROGRESS']);
  });
});

describe('WorkshopBoardService.getBoardResources (AUT-1405)', () => {
  it.each([
    'WORKSHOP_MANAGER',
    'SALES',
    'ACCOUNTING',
    'APPRENTICE',
    'DETAILER',
    'OTHER',
  ])(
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
        attendanceEvent: { findMany: jest.fn().mockResolvedValue([]) },
        leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const service = new WorkshopBoardService(
        prisma as never,
        {
          getTenantId: jest.fn().mockResolvedValue('tenant-1'),
          getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
        } as never,
        { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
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
      attendanceEvent: { findMany: jest.fn().mockResolvedValue([]) },
      leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new WorkshopBoardService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
      } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
    );

    const result = await service.getBoardResources();

    expect(result.mechanics.map((m) => m.id)).toEqual([
      'here',
      'all-sites',
      'no-schedule',
    ]);
    const select =
      prisma.employee.findMany.mock.calls[0][0].select.workSchedules;
    expect(select.take).toBe(1);
    expect(select.orderBy).toEqual({ effective_from: 'desc' });
  });

  it.each(['SALES', 'DEMO'])(
    'does not expose attendance data to %s (hr.attendance.read is ADMIN-only)',
    async (role) => {
      const prisma = {
        employee: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'm1',
              name: 'm1',
              role: 'MECHANIC',
              is_active: true,
              sort_order: 0,
              workSchedules: [{ site_id: 'site-1' }],
            },
          ]),
        },
        site: {
          findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
        },
        bay: { findMany: jest.fn().mockResolvedValue([]) },
        attendanceEvent: {
          findMany: jest
            .fn()
            .mockResolvedValue([
              { employee_id: 'm1', type: 'CLOCK_IN', occurred_at: new Date() },
            ]),
        },
        leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const service = new WorkshopBoardService(
        prisma as never,
        {
          getTenantId: jest.fn().mockResolvedValue('tenant-1'),
          getAuthenticatedUser: jest.fn().mockReturnValue({ role }),
        } as never,
        { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      );

      const result = await service.getBoardResources();

      expect(prisma.attendanceEvent.findMany).not.toHaveBeenCalled();
      expect(result.mechanics[0]).toMatchObject({
        presenceStatus: 'UNKNOWN',
        presentSince: null,
      });
    },
  );
});
