import { Prisma } from '@prisma/client';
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
const SCHEDULE = {
  assertBayFreeForOrder: jest.fn().mockResolvedValue({ nextBookedAt: null }),
};
const SETTINGS = {
  getSettingsForSite: jest.fn().mockResolvedValue({
    timezone: 'Europe/Vienna',
    openingHours: OPENING_HOURS,
  }),
};

import { WORKSHOP_TASK_ORDER } from './workshop-line-item-order.js';
describe('WorkshopBoardService.getBoardActive', () => {
  const start = new Date('2026-12-07T07:00:00.000Z');
  const end = new Date('2026-12-07T09:00:00.000Z');

  function build(
    findMany: jest.Mock,
    laborFindMany: jest.Mock = jest.fn().mockResolvedValue([]),
    auditFindMany: jest.Mock = jest.fn().mockResolvedValue([]),
    outboxFindMany: jest.Mock = jest.fn().mockResolvedValue([]),
    eventFindMany: jest.Mock = jest.fn().mockResolvedValue([]),
  ) {
    const prisma = {
      workshopOrder: { findMany },
      auditLog: { findMany: auditFindMany },
      notificationOutbox: { findMany: outboxFindMany },
      domainEvent: { findMany: eventFindMany },
      workshopHoliday: { findMany: jest.fn().mockResolvedValue([]) },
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
      { appendInTx: jest.fn() },
      SETTINGS as never,
      SCHEDULE as never,
      {} as never,
    );
    return { service, findMany, laborFindMany, auditFindMany, outboxFindMany };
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
    invoices: [],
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

  it('offers the next status step from the order and task states (AUT-3757)', async () => {
    const { service } = build(
      jest
        .fn()
        .mockResolvedValueOnce([
          {
            ...baseOrder,
            tasks: [{ id: 't1', status: 'NOT_STARTED', line_items: [] }],
          },
        ])
        .mockResolvedValue([]),
    );

    const result = await service.getBoardActive();

    expect(result.data[0].nextStep).toEqual({
      kind: 'FINISH',
      taskId: 't1',
      blockedReason: null,
      openTaskCount: 1,
    });
  });

  it('returns concern, purpose and warranty mark within the tenant/site scope (AUT-3741)', async () => {
    const { service, findMany } = build(
      jest.fn().mockResolvedValue([
        {
          ...baseOrder,
          purpose: 'STOCK_PREP',
          reported_issue: 'Geräusch vorne links',
          tasks: [
            {
              id: 't1',
              title: 'Ölservice',
              status: 'NOT_STARTED',
              cost_bearer: 'WARRANTY',
              line_items: [],
            },
          ],
        },
      ]),
    );

    const result = await service.getBoardActive();

    expect(result.data[0]).toMatchObject({
      purpose: 'STOCK_PREP',
      reportedIssue: 'Geräusch vorne links',
      isWarranty: true,
    });
    expect(findMany.mock.calls[0][0]).toMatchObject({
      where: { tenant_id: 'tenant-1', site_id: 'site-1' },
      include: { tasks: { orderBy: WORKSHOP_TASK_ORDER } },
    });
  });

  it('adds the KVA state of the newest estimate version in the same query', async () => {
    const { service, findMany } = build(
      jest
        .fn()
        .mockResolvedValueOnce([
          {
            ...baseOrder,
            scheduled_start_at: null,
            scheduled_end_at: null,
            estimates: [
              {
                versions: [
                  {
                    status: 'APPROVED',
                    valid_until: null,
                    overruns: [{ is_open: false }],
                  },
                ],
              },
            ],
          },
          {
            ...baseOrder,
            id: 'o2',
            scheduled_start_at: null,
            scheduled_end_at: null,
          },
        ])
        .mockResolvedValue([]),
    );

    const result = await service.getBoardActive();

    expect(result.data.map((order) => order.estimateState)).toEqual([
      'APPROVED',
      null,
    ]);
    // The completed-orders query is a second, separate read; the estimate state adds none.
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(
      findMany.mock.calls[0][0].include.estimates.select.versions,
    ).toMatchObject({
      take: 1,
      orderBy: { version: 'desc' },
    });
  });

  it('returns finished, not handed over orders separately with tenant/site scope (AUT-1861)', async () => {
    const done = new Date('2026-12-07T14:30:00.000Z');
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'o9',
          order_number: 'WO-2026-0005',
          status: 'COMPLETED',
          invoices: [{ status: 'DRAFT' }],
          updatedAt: done,
          pickup_promised_at: done,
          customer: null,
          vehicle: {
            id: 'v9',
            make: 'Skoda',
            model: 'Fabia',
            year: 2019,
            plate: 'MD-818UA',
          },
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
        vehicle: {
          id: 'v9',
          make: 'Skoda',
          model: 'Fabia',
          year: 2019,
          plate: 'MD-818UA',
        },
        status: 'COMPLETED',
        invoiceState: 'DRAFT',
        completedAt: done,
        pickupPromisedAt: done,
        informedAt: null,
      },
    ]);
    const where = findMany.mock.calls[1][0].where;
    expect(where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      vehicle_handed_over_at: null,
    });
    // AUT-3738: the invoice does not decide whether the car is still here.
    expect(where.invoices).toBeUndefined();
    // AUT-4049: without the credit mark a credited invoice would still read as open.
    // AUT-4237: without the balance a written-off invoice would still read as open.
    expect(findMany.mock.calls[1][0].select.invoices.select).toMatchObject({
      status: true,
      fully_credited_at: true,
      total_gross: true,
      write_offs: { where: { tenant_id: 'tenant-1', reversed_on: null } },
    });
  });

  it('returns the promised pickup of an open order, null when none was promised (AUT-3739)', async () => {
    const promised = new Date('2026-12-07T15:00:00.000Z');
    const { service } = build(
      jest.fn().mockResolvedValue([
        { ...baseOrder, pickup_promised_at: promised },
        { ...baseOrder, id: 'o2', pickup_promised_at: null },
      ]),
    );

    const result = await service.getBoardActive();

    expect(result.data.map((o) => o.pickupPromisedAt)).toEqual([
      promised,
      null,
    ]);
  });

  it('returns when the customer of a finished car was last informed (AUT-3756)', async () => {
    const called = new Date('2026-12-07T12:00:00.000Z');
    const mailed = new Date('2026-12-07T13:00:00.000Z');
    const order = (id: string) => ({
      ...baseOrder,
      id,
      status: 'COMPLETED',
      pickup_promised_at: null,
    });
    const { service, auditFindMany, outboxFindMany } = build(
      jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([order('a'), order('b'), order('c')]),
      undefined,
      jest.fn().mockResolvedValue([
        { entity_id: 'a', occurred_at: called },
        { entity_id: 'b', occurred_at: called },
      ]),
      jest
        .fn()
        .mockResolvedValue([{ workshop_order_id: 'b', createdAt: mailed }]),
    );

    const result = await service.getBoardActive();

    expect(result.completed.map((o) => o.informedAt)).toEqual([
      called,
      mailed,
      null,
    ]);
    expect(auditFindMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
      source: 'workshop-order-ready-phone',
    });
    // A failed or suppressed mail told nobody.
    expect(outboxFindMany.mock.calls[0][0].where.status).toEqual({
      in: ['PENDING', 'SENDING', 'ACCEPTED'],
    });
  });

  it.each([
    ['reopened and finished again', 'IN_PROGRESS', 'COMPLETED', null],
    ['back from invoiced to completed', 'INVOICED', 'COMPLETED', 'kept'],
    ['reopened and not finished again', 'COMPLETED', 'IN_PROGRESS', 'kept'],
  ])(
    'counts a contact only for the latest completion: %s (AUT-3756)',
    async (_label, from_status, to_status, expected) => {
      const called = new Date('2026-12-07T10:00:00.000Z');
      const eventFindMany = jest.fn().mockResolvedValue([
        {
          entity_id: 'a',
          occurred_at: new Date('2026-12-07T15:00:00.000Z'),
          payload: { from_status, to_status },
        },
      ]);
      const { service } = build(
        jest
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              ...baseOrder,
              id: 'a',
              status: 'COMPLETED',
              pickup_promised_at: null,
            },
          ]),
        undefined,
        jest.fn().mockResolvedValue([{ entity_id: 'a', occurred_at: called }]),
        undefined,
        eventFindMany,
      );

      const result = await service.getBoardActive();

      expect(result.completed[0]?.informedAt).toEqual(
        expected === null ? null : called,
      );
      expect(eventFindMany.mock.calls[0][0].where).toMatchObject({
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        entity_id: { in: ['a'] },
        occurred_at: { gt: called },
      });
    },
  );

  it('returns the order priority within the tenant and site scope (AUT-3740)', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { ...baseOrder, priority: 'URGENT' },
      { ...baseOrder, id: 'o2', priority: null },
    ]);
    const { service } = build(findMany);

    const result = await service.getBoardActive();

    expect(result.data.map((o) => o.priority)).toEqual(['URGENT', null]);
    expect(findMany.mock.calls[0][0].where).toMatchObject({
      tenant_id: 'tenant-1',
      site_id: 'site-1',
    });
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
          pause_reason: 'OTHER',
          pause_note: 'Bühne belegt',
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
      pauseReason: 'OTHER',
      pauseNote: 'Bühne belegt',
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
      auditLog: { findMany: jest.fn().mockResolvedValue([]) },
      notificationOutbox: { findMany: jest.fn().mockResolvedValue([]) },
      workshopHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      inventoryStock: { findMany: jest.fn().mockResolvedValue([]) },
      catalogItem: { findMany: jest.fn().mockResolvedValue([]) },
    };
    return new WorkshopBoardService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
      } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      { appendInTx: jest.fn() },
      SETTINGS as never,
      SCHEDULE as never,
      {} as never,
    );
  }

  it('adds INVOICED and COMPLETED-with-live-invoice orders of the board day (not the pickup set), still scoped to tenant and site', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    await build(findMany).getBoardActive('2026-12-07', true);

    const where = findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ tenant_id: 'tenant-1', site_id: 'site-1' });
    expect(where.OR).toHaveLength(2);
    // INVOICED, or COMPLETED with a live (non-cancelled) invoice, minus the pickup-section set.
    expect(where.OR[1].NOT).toMatchObject({ vehicle_handed_over_at: null });
    expect(where.OR[1].OR).toEqual([
      { status: 'INVOICED' },
      {
        status: 'COMPLETED',
        invoices: { some: { status: { not: 'CANCELLED' } } },
      },
    ]);
    expect(where.OR[1].status).toBeUndefined();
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
    'asks only for active plannable rows of the tenant, never %s staff by default',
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
        employeeProductivity: { findMany: jest.fn().mockResolvedValue([]) },
        leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const service = new WorkshopBoardService(
        prisma as never,
        {
          getTenantId: jest.fn().mockResolvedValue('tenant-1'),
          getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
        } as never,
        { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
        { appendInTx: jest.fn() },
        SETTINGS as never,
        SCHEDULE as never,
        {} as never,
      );

      const result = await service.getBoardResources();

      expect(findMany.mock.calls[0][0].where).toEqual({
        tenant_id: 'tenant-1',
        is_active: true,
        OR: [{ plannable: true }, { plannable: null, role: 'MECHANIC' }],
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
      employeeProductivity: { findMany: jest.fn().mockResolvedValue([]) },
      leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new WorkshopBoardService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
      } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      { appendInTx: jest.fn() },
      SETTINGS as never,
      SCHEDULE as never,
      {} as never,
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
        employeeProductivity: { findMany: jest.fn().mockResolvedValue([]) },
        leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const service = new WorkshopBoardService(
        prisma as never,
        {
          getTenantId: jest.fn().mockResolvedValue('tenant-1'),
          getAuthenticatedUser: jest.fn().mockReturnValue({ role }),
        } as never,
        { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
        { appendInTx: jest.fn() },
        SETTINGS as never,
        SCHEDULE as never,
        {} as never,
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

describe('WorkshopBoardService workload hours (AUT-1867)', () => {
  const service = (prisma: object) =>
    new WorkshopBoardService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
      } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      { appendInTx: jest.fn() },
      SETTINGS as never,
      SCHEDULE as never,
      {} as never,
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
      laborEntry: { findMany: jest.fn().mockResolvedValue([]) },
      auditLog: { findMany: jest.fn().mockResolvedValue([]) },
      notificationOutbox: { findMany: jest.fn().mockResolvedValue([]) },
      workshopOrder: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'o1',
            order_number: 'WO-1',
            status: 'INTAKE',
            customer: null,
            vehicle: {
              id: 'v',
              make: 'a',
              model: 'b',
              year: 2020,
              plate: null,
            },
            mechanic_id: 'm1',
            bay_id: null,
            staging_location_id: null,
            invoices: [],
            scheduled_start_at: null,
            scheduled_end_at: null,
            tasks: [
              {
                id: 't1',
                title: 'A',
                status: 'OPEN',
                mechanic_id: null,
                line_items: [labor(1.5), part],
              },
              {
                id: 't2',
                title: 'B',
                status: 'OPEN',
                mechanic_id: null,
                line_items: [labor(2)],
              },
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
        findMany: jest
          .fn()
          .mockResolvedValue([
            row('works', [{ site_id: null, days: [day(true)] }]),
            row('off', [{ site_id: null, days: [day(false)] }]),
            row('none', []),
          ]),
      },
      site: {
        findFirst: jest.fn().mockResolvedValue({ timezone: 'UTC' }),
      },
      bay: { findMany: jest.fn().mockResolvedValue([]) },
      attendanceEvent: { findMany: jest.fn().mockResolvedValue([]) },
      employeeProductivity: { findMany: jest.fn().mockResolvedValue([]) },
      leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const result = await service(prisma).getBoardResources();

    expect(result.mechanics.map((m) => [m.id, m.targetHoursOnDay])).toEqual([
      ['works', 7.7],
      ['off', 0],
      ['none', null],
    ]);
    const select =
      prisma.employee.findMany.mock.calls[0][0].select.workSchedules;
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

describe('WorkshopBoardService plannedLaborHoursOnDay (AUT-1867, capacity day rule)', () => {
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
    invoices: [],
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
    [
      'planned for a future day counts 0 today',
      {
        start: '2026-12-11T07:00:00.000Z',
        end: '2026-12-11T11:00:00.000Z',
        hours: 8,
        status: 'SCHEDULED',
      },
      0,
      8,
      undefined,
    ],
    [
      'single-day order today counts fully',
      {
        start: '2026-12-09T07:00:00.000Z',
        end: '2026-12-09T11:00:00.000Z',
        hours: 4,
      },
      4,
      4,
      undefined,
    ],
    [
      'multi-day order counts only its share of today',
      {
        start: '2026-12-09T07:00:00.000Z',
        end: '2026-12-11T15:00:00.000Z',
        hours: 15,
      },
      5,
      15,
      undefined,
    ],
    [
      'overdue active order is carried over to today',
      {
        start: '2026-12-07T07:00:00.000Z',
        end: '2026-12-07T11:00:00.000Z',
        hours: 3,
      },
      3,
      3,
      undefined,
    ],
    [
      'a finished order never loads the day',
      {
        start: '2026-12-09T07:00:00.000Z',
        end: '2026-12-09T11:00:00.000Z',
        hours: 4,
        status: 'COMPLETED',
      },
      0,
      4,
      undefined,
    ],
    [
      'SCHEDULED order without a start counts nothing',
      { start: null, hours: 6, status: 'SCHEDULED' },
      0,
      6,
      undefined,
    ],
    [
      'order on the floor without a start counts today',
      { start: null, hours: 2, status: 'INTAKE' },
      2,
      2,
      undefined,
    ],
    [
      'a later board day gets only its share of a multi-day order',
      {
        start: '2026-12-09T07:00:00.000Z',
        end: '2026-12-11T15:00:00.000Z',
        hours: 15,
      },
      5,
      15,
      '2026-12-11',
    ],
    [
      'an overdue order is not carried over to a later board day',
      {
        start: '2026-12-07T07:00:00.000Z',
        end: '2026-12-07T11:00:00.000Z',
        hours: 3,
      },
      0,
      3,
      '2026-12-11',
    ],
  ])('%s', async (_name, over, today, total, date) => {
    const prisma = {
      auditLog: { findMany: jest.fn().mockResolvedValue([]) },
      notificationOutbox: { findMany: jest.fn().mockResolvedValue([]) },
      workshopOrder: {
        findMany: jest.fn().mockResolvedValue([order('o1', over)]),
      },
      workshopHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      laborEntry: { findMany: jest.fn().mockResolvedValue([]) },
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
      { appendInTx: jest.fn() },
      SETTINGS as never,
      SCHEDULE as never,
      {} as never,
    );

    const result = await service.getBoardActive(date);

    expect(result.data[0]).toMatchObject({
      plannedLaborHoursOnDay: today,
      plannedLaborHours: total,
    });
    expect(prisma.workshopHoliday.findMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', site_id: 'site-1' },
    });
  });
});

describe('WorkshopBoardService.getBoardResources board day (AUT-1867)', () => {
  it('takes the target hours from the weekday of the requested board day', async () => {
    // 2026-12-12 is a Saturday (ISO weekday 6), 2026-12-11 a Friday (5).
    const days = [
      {
        weekday: 5,
        is_working: true,
        start_time: '07:00',
        end_time: '15:00',
        break_minutes: 30,
      },
      {
        weekday: 6,
        is_working: false,
        start_time: null,
        end_time: null,
        break_minutes: 0,
      },
    ];
    const prisma = {
      employee: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'm1',
            name: 'm1',
            role: 'MECHANIC',
            is_active: true,
            sort_order: 0,
            workSchedules: [{ site_id: null, days }],
          },
        ]),
      },
      site: {
        findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
      },
      bay: { findMany: jest.fn().mockResolvedValue([]) },
      attendanceEvent: { findMany: jest.fn().mockResolvedValue([]) },
      employeeProductivity: { findMany: jest.fn().mockResolvedValue([]) },
      leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new WorkshopBoardService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
      } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      { appendInTx: jest.fn() },
      SETTINGS as never,
      SCHEDULE as never,
      {} as never,
    );

    const friday = await service.getBoardResources('2026-12-11');
    const saturday = await service.getBoardResources('2026-12-12');

    expect(friday.mechanics[0].targetHoursOnDay).toBe(7.5);
    expect(saturday.mechanics[0].targetHoursOnDay).toBe(0);
    await expect(service.getBoardResources('2026-13-40')).rejects.toThrow(
      'date must be a valid',
    );
  });

  it('reports no clock events for another board day, only the leave of that day', async () => {
    const prisma = {
      employee: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'm1',
            name: 'm1',
            role: 'MECHANIC',
            is_active: true,
            sort_order: 0,
            workSchedules: [{ site_id: 'site-1', days: [] }],
          },
          {
            id: 'm2',
            name: 'm2',
            role: 'MECHANIC',
            is_active: true,
            sort_order: 1,
            workSchedules: [{ site_id: 'site-1', days: [] }],
          },
        ]),
      },
      site: {
        findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
      },
      bay: { findMany: jest.fn().mockResolvedValue([]) },
      attendanceEvent: { findMany: jest.fn().mockResolvedValue([]) },
      employeeProductivity: { findMany: jest.fn().mockResolvedValue([]) },
      leaveRequest: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { employee_id: 'm2', end_on: new Date('2999-01-03T00:00:00Z') },
          ]),
      },
    };
    const service = new WorkshopBoardService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
      } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      { appendInTx: jest.fn() },
      SETTINGS as never,
      SCHEDULE as never,
      {} as never,
    );

    const result = await service.getBoardResources('2999-01-02');

    expect(prisma.attendanceEvent.findMany).not.toHaveBeenCalled();
    expect(result.mechanics.map((m) => m.presenceStatus)).toEqual([
      'UNKNOWN',
      'ON_LEAVE',
    ]);
  });
});

describe('WorkshopBoardService.getBoardActive parts status (AUT-1873)', () => {
  const part = (
    id: string,
    itemNo: string,
    status: string | null = 'PENDING_PICK',
  ) => ({
    id,
    type: 'PART',
    item_no: itemNo,
    description: itemNo,
    quantity: 2,
    unit_price: 10,
    part_execution_status: status,
  });

  async function run(
    stagingLocationId: string | null,
    lines: ReturnType<typeof part>[],
    stock: Array<{
      location_id: string;
      catalog_item_id: string;
      quantity_on_hand: number;
    }> = [],
    shelf = 10,
  ) {
    // What `findPickLineCoverage` reads: the PENDING_PICK catalog lines and the free stock in the bin.
    const prisma = {
      workshopHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      laborEntry: { findMany: jest.fn().mockResolvedValue([]) },
      workshopTaskLineItem: {
        findMany: jest.fn().mockResolvedValue(
          lines
            .filter(
              (line) =>
                line.item_no === 'KAT-1' &&
                line.part_execution_status === 'PENDING_PICK',
            )
            .map((line) => ({
              id: line.id,
              catalog_item_id: 'c1',
              workshop_task: { workshop_order_id: 'o1' },
              quantity: new Prisma.Decimal(line.quantity),
              parts_reservations: [],
            })),
        ),
      },
      auditLog: { findMany: jest.fn().mockResolvedValue([]) },
      notificationOutbox: { findMany: jest.fn().mockResolvedValue([]) },
      workshopOrder: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'o1',
            order_number: 'WO-1',
            status: 'INTAKE',
            customer: null,
            vehicle: {
              id: 'v',
              make: 'a',
              model: 'b',
              year: 2020,
              plate: null,
            },
            mechanic_id: null,
            bay_id: null,
            staging_location_id: stagingLocationId,
            invoices: [],
            scheduled_start_at: null,
            scheduled_end_at: null,
            tasks: [
              {
                id: 't1',
                title: 'A',
                status: 'OPEN',
                mechanic_id: null,
                line_items: lines,
              },
            ],
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ]),
      },
      inventoryStock: {
        findMany: jest
          .fn()
          .mockImplementation((args: { where: { location?: object } }) =>
            Promise.resolve(
              args.where.location
                ? shelf
                  ? [
                      {
                        catalog_item_id: 'c1',
                        quantity_on_hand: new Prisma.Decimal(shelf),
                        quantity_reserved: new Prisma.Decimal(0),
                      },
                    ]
                  : []
                : stock,
            ),
          ),
      },
      catalogItem: {
        findMany: jest.fn().mockResolvedValue([{ id: 'c1', sku: 'KAT-1' }]),
      },
    };
    const service = new WorkshopBoardService(
      prisma as never,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
      } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      { appendInTx: jest.fn() },
      SETTINGS as never,
      SCHEDULE as never,
      {} as never,
    );
    return (await service.getBoardActive()).data[0];
  }

  it('WAITING lists the open part lines, not cancelled ones', async () => {
    const order = await run(null, [
      part('a', 'KAT-1'),
      part('b', 'OEL-5W30'),
      part('c', 'X', 'CANCELLED'),
    ]);
    expect(order.partsStatus).toBe('WAITING');
    expect(order.partsAffectedLineItemIds).toEqual(['a', 'b']);
  });

  it('SHORTAGE lists only catalog lines below stock', async () => {
    const order = await run(
      'loc1',
      [part('a', 'KAT-1', 'STAGED'), part('b', 'OEL-5W30')],
      [{ location_id: 'loc1', catalog_item_id: 'c1', quantity_on_hand: 1 }],
    );
    expect(order.partsStatus).toBe('SHORTAGE');
    expect(order.partsAffectedLineItemIds).toEqual(['a']);
  });

  it('a part on the shelf but not in the tote waits for picking (AUT-4742)', async () => {
    const order = await run('loc1', [part('a', 'KAT-1')]);
    expect(order.partsStatus).toBe('WAITING');
    expect(order.partsAffectedLineItemIds).toEqual(['a']);
  });

  it.each([null, 'loc1'])(
    'a part the free stock cannot cover is a shortage, tote %s (AUT-4742)',
    async (tote) => {
      const order = await run(tote, [part('a', 'KAT-1')], [], 1);
      expect(order.partsStatus).toBe('SHORTAGE');
      expect(order.partsAffectedLineItemIds).toEqual(['a']);
    },
  );

  it('a free line without catalog article is no shortage', async () => {
    const order = await run('loc1', [part('b', 'OEL-5W30')]);
    expect(order.partsStatus).toBe('READY');
    expect(order.partsAffectedLineItemIds).toEqual([]);
  });

  it('an open part request without catalog article keeps the order out of READY', async () => {
    const order = await run('loc1', [
      part('r', 'Bremsscheibe hinten', 'REQUESTED'),
    ]);
    expect(order.partsStatus).toBe('SHORTAGE');
    expect(order.partsAffectedLineItemIds).toEqual(['r']);
  });

  it('an issued order without a tote does not wait for its free-text line (AUT-4436)', async () => {
    const order = await run(null, [
      part('a', 'KAT-1', 'CONSUMED'),
      part('b', 'OEL-5W30', null),
    ]);
    expect(order.partsStatus).toBe('READY');
    expect(order.partsAffectedLineItemIds).toEqual([]);
  });

  it('an issued order without a tote still waits for a line left to pick (AUT-4436)', async () => {
    const order = await run(null, [
      part('a', 'KAT-1', 'CONSUMED'),
      part('b', 'OEL-5W30', null),
      part('c', 'KAT-1', 'PENDING_PICK'),
    ]);
    expect(order.partsStatus).toBe('WAITING');
    expect(order.partsAffectedLineItemIds).toEqual(['c']);
  });

  it('only cancelled or consumed lines leave nothing to show', async () => {
    const order = await run(null, [
      part('a', 'KAT-1', 'CANCELLED'),
      part('b', 'KAT-1', 'CONSUMED'),
    ]);
    expect(order.partsStatus).toBe('NO_PARTS');
    expect(order.partsAffectedLineItemIds).toEqual([]);
  });
});

describe('WorkshopBoardService.assignBoard bay conflicts (AUT-2511)', () => {
  const ORDER_ID = '11111111-1111-4111-8111-111111111111';
  const BAY_ID = '22222222-2222-4222-8222-222222222222';
  const CONFLICT = { code: 'WORKSHOP_BAY_OCCUPIED' };

  function build(bayId: string | null, assertBayFree: jest.Mock) {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = { workshopOrder: { updateMany } };
    const prisma = {
      workshopOrder: {
        findFirst: jest.fn().mockResolvedValue({
          id: ORDER_ID,
          status: 'INTAKE',
          mechanic_id: null,
          bay_id: bayId,
          scheduled_start_at: null,
          scheduled_end_at: null,
        }),
        findFirstOrThrow: jest.fn().mockResolvedValue({
          id: ORDER_ID,
          order_number: 'WO-1',
          status: 'INTAKE',
          mechanic_id: null,
          bay_id: BAY_ID,
          staging_location_id: null,
          invoices: [],
          updatedAt: new Date(),
        }),
      },
      bay: {
        findFirst: jest.fn().mockResolvedValue({ id: BAY_ID, is_active: true }),
      },
      $transaction: jest.fn((fn: (t: unknown) => unknown) => fn(tx)),
    };
    const service = new WorkshopBoardService(
      prisma as never,
      { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
      { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
      { appendInTx: jest.fn() },
      SETTINGS as never,
      { assertBayFreeForOrder: assertBayFree } as never,
      {} as never,
    );
    return { service, updateMany, tx };
  }

  it('saves nothing when the shared bay check rejects the bay', async () => {
    const assertBayFree = jest.fn().mockRejectedValue(CONFLICT);
    const { service, updateMany } = build(null, assertBayFree);

    await expect(
      service.assignBoard({ orderId: ORDER_ID, bayId: BAY_ID }),
    ).rejects.toBe(CONFLICT);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('runs the shared bay check inside the transaction and then saves', async () => {
    const nextBookedAt = new Date('2026-08-21T12:00:00.000Z');
    const assertBayFree = jest.fn().mockResolvedValue({ nextBookedAt });
    const { service, updateMany, tx } = build(null, assertBayFree);

    await expect(
      service.assignBoard({ orderId: ORDER_ID, bayId: BAY_ID }),
    ).resolves.toMatchObject({ bayNextBookedAt: nextBookedAt });

    expect(assertBayFree).toHaveBeenCalledWith({
      tx,
      orderId: ORDER_ID,
      bayId: BAY_ID,
    });
    expect(updateMany).toHaveBeenCalled();
  });

  it.each([
    ['the bay does not change', BAY_ID, BAY_ID],
    ['the bay is unassigned', BAY_ID, null],
  ])('skips the bay check when %s', async (_label, current, requested) => {
    const assertBayFree = jest.fn();
    const { service } = build(current, assertBayFree);

    await service.assignBoard({ orderId: ORDER_ID, bayId: requested });

    expect(assertBayFree).not.toHaveBeenCalled();
  });
});
