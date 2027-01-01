import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { WorkshopKpiReportsService } from './workshop-kpi-reports.service.js';
import { toMcpWorkshopKpiReport } from '../mcp/mcp-report-read.mapper.js';

const fullWorkWeek = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  is_working: weekday <= 5,
  start_time: weekday <= 5 ? '08:00' : null,
  end_time: weekday <= 5 ? '16:00' : null,
  break_minutes: 0,
}));

function serviceForEmployeeSchedules(
  employees: Array<{
    id: string;
    name: string;
    is_active: boolean;
    role?: string;
  }>,
  schedules: Array<{
    employee_id: string;
    site_id: string | null;
    effective_from: Date;
    days: typeof fullWorkWeek;
  }>,
  role = 'ADMIN',
) {
  const prisma = {
    // Per-person evaluation turned on (AUT-3975).
    tenant: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ person_report_enabled_at: new Date() }),
    },
    site: {
      findFirst: jest.fn().mockResolvedValue({ id: 'site-1', timezone: 'UTC' }),
    },
    employee: {
      findMany: jest
        .fn()
        .mockImplementation((args: { where?: { is_active?: boolean } }) =>
          Promise.resolve(
            employees.filter(
              (employee) =>
                args.where?.is_active === undefined ||
                employee.is_active === args.where.is_active,
            ),
          ),
        ),
    },
    employeeProductivity: { findMany: jest.fn().mockResolvedValue([]) },
    employeeWorkSchedule: {
      findMany: jest.fn().mockResolvedValue(schedules),
    },
    leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
    workshopHoliday: { findMany: jest.fn().mockResolvedValue([]) },
    laborEntry: { findMany: jest.fn().mockResolvedValue([]) },
    invoice: { findMany: jest.fn().mockResolvedValue([]) },
    creditNote: { findMany: jest.fn().mockResolvedValue([]) },
    attendanceEvent: { findMany: jest.fn().mockResolvedValue([]) },
    inventoryTransaction: { findMany: jest.fn().mockResolvedValue([]) },
    catalogItem: { findMany: jest.fn().mockResolvedValue([]) },
    catalogItemSiteHistory: { findMany: jest.fn().mockResolvedValue([]) },
    catalogItemMonthlyHistory: { groupBy: jest.fn().mockResolvedValue([]) },
    workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const service = new WorkshopKpiReportsService(
    prisma as never,
    {
      getTenantId: jest.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role }),
    } as never,
    { listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']) } as never,
  );
  return { prisma, service };
}

describe('WorkshopKpiReportsService', () => {
  it('leaves out stock values for a sales member (AUT-3137)', async () => {
    const { service, prisma } = serviceForEmployeeSchedules([], [], 'SALES');

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2026-01-01',
        to: '2026-01-31',
        groupBy: 'week',
      },
      { mechanicDetail: false },
    );

    expect(report).not.toHaveProperty('parts_turnover');
    expect(prisma.catalogItem.findMany).not.toHaveBeenCalled();
    expect(JSON.stringify(report)).not.toMatch(/stock_value|issued_cost/);
  });

  describe('parts turnover issues', () => {
    const tx = (
      itemId: string,
      type: string,
      quantity: string,
      createdAt: string,
      seq: bigint,
    ) => ({
      item_id: itemId,
      location_id: 'location-1',
      quantity: new Prisma.Decimal(quantity),
      type,
      cost_basis: new Prisma.Decimal('10.00'),
      createdAt: new Date(createdAt),
      seq,
    });

    it('counts SALE_ISSUE as issue cost split from workshop use and ignores transfers and adjustments', async () => {
      const { service, prisma } = serviceForEmployeeSchedules([], []);
      prisma.inventoryTransaction.findMany.mockResolvedValue([
        tx(
          'wiper',
          'PURCHASE_RECEIPT',
          '10.000',
          '2026-01-01T08:00:00.000Z',
          1n,
        ),
        tx('wiper', 'SALE_ISSUE', '-2.000', '2026-01-10T08:00:00.000Z', 2n),
        tx(
          'filter',
          'PURCHASE_RECEIPT',
          '10.000',
          '2026-01-01T08:00:00.000Z',
          3n,
        ),
        tx(
          'filter',
          'WORKSHOP_CONSUMPTION',
          '-1.000',
          '2026-01-11T08:00:00.000Z',
          4n,
        ),
        tx('filter', 'TRANSFER_OUT', '-3.000', '2026-01-12T08:00:00.000Z', 5n),
        tx('filter', 'ADJUSTMENT', '-1.000', '2026-01-13T08:00:00.000Z', 6n),
      ]);
      prisma.catalogItem.findMany.mockResolvedValue([
        { id: 'wiper', sku: 'WIPER', name: 'Wiper blade' },
        { id: 'filter', sku: 'FILTER', name: 'Oil filter' },
      ]);

      const report = await service.getReport(
        {
          siteId: 'site-1',
          from: '2026-01-01',
          to: '2026-01-31',
          groupBy: 'mechanic',
        },
        { mechanicDetail: true },
      );

      expect(report.parts_turnover).toMatchObject({
        issued_cost: '30.00',
        workshop_issued_cost: '10.00',
        counter_issued_cost: '20.00',
        slow_movers: [],
      });
      expect(prisma.inventoryTransaction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            site_id: 'site-1',
          }),
        }),
      );
    });

    it('takes counter returns before billing out of issue cost and back into stock value (AUT-4534)', async () => {
      const { service, prisma } = serviceForEmployeeSchedules([], []);
      const filter = (
        type: string,
        quantity: string,
        day: string,
        seq: bigint,
        locationId = 'location-1',
      ) => ({
        ...tx('filter', type, quantity, `${day}T08:00:00.000Z`, seq),
        cost_basis: new Prisma.Decimal('4.50'),
        location_id: locationId,
      });
      prisma.inventoryTransaction.findMany.mockResolvedValue([
        filter('PURCHASE_RECEIPT', '10.000', '2026-01-01', 1n),
        filter('SALE_ISSUE', '-4.000', '2026-01-02', 2n),
        filter('SALE_ISSUE', '1.000', '2026-01-03', 3n),
        filter('SALE_ISSUE', '1.000', '2026-01-04', 4n, 'location-2'),
      ]);
      prisma.catalogItem.findMany.mockResolvedValue([
        { id: 'filter', sku: 'FILTER', name: 'Oil filter' },
      ]);

      const report = await service.getReport(
        {
          siteId: 'site-1',
          from: '2026-01-01',
          to: '2026-01-05',
          groupBy: 'mechanic',
        },
        { mechanicDetail: true },
      );

      // Stock value per day: 45, 27, 31.50, 36, 36.
      expect(report.parts_turnover).toMatchObject({
        issued_cost: '9.00',
        workshop_issued_cost: '0.00',
        counter_issued_cost: '9.00',
        average_stock_value: '35.10',
        unvalued_stock_item_count: 0,
      });
    });

    it('keeps a part sold over the counter 90+ days ago a slow mover and a recently sold one out', async () => {
      const { service, prisma } = serviceForEmployeeSchedules([], []);
      prisma.inventoryTransaction.findMany.mockResolvedValue([
        tx('old', 'PURCHASE_RECEIPT', '5.000', '2025-01-01T08:00:00.000Z', 1n),
        tx('old', 'SALE_ISSUE', '-1.000', '2025-02-01T08:00:00.000Z', 2n),
        tx('idle', 'PURCHASE_RECEIPT', '5.000', '2025-01-01T08:00:00.000Z', 3n),
        tx('idle', 'TRANSFER_OUT', '-1.000', '2026-01-20T08:00:00.000Z', 4n),
      ]);
      prisma.catalogItem.findMany.mockResolvedValue([
        { id: 'old', sku: 'OLD', name: 'Old sale' },
        { id: 'idle', sku: 'IDLE', name: 'Transferred only' },
      ]);

      const report = await service.getReport(
        {
          siteId: 'site-1',
          from: '2026-01-01',
          to: '2026-01-31',
          groupBy: 'mechanic',
        },
        { mechanicDetail: true },
      );

      const bySku = new Map(
        report.parts_turnover!.slow_movers.map((row) => [row.sku, row]),
      );
      expect(bySku.get('OLD')?.days_since_last_issue).toBe(364);
      expect(bySku.get('IDLE')?.days_since_last_issue).toBeNull();
    });
  });

  it('rejects report ranges longer than 366 calendar days', async () => {
    const { service } = serviceForEmployeeSchedules([], []);

    await expect(
      service.getReport(
        {
          siteId: 'site-1',
          from: '2025-01-01',
          to: '2026-01-02',
          groupBy: 'mechanic',
        },
        { mechanicDetail: true },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts a report range of exactly 366 calendar days', async () => {
    const { service } = serviceForEmployeeSchedules([], []);

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2025-01-01',
        to: '2026-01-01',
        groupBy: 'mechanic',
      },
      { mechanicDetail: true },
    );

    expect(report.data).toEqual([]);
  });

  it('rejects a requested site outside the caller authorized sites', async () => {
    const prisma = { site: { findFirst: jest.fn() } };
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
    };
    const siteContext = {
      listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
    };
    const service = new WorkshopKpiReportsService(
      prisma as never,
      tenantContext as never,
      siteContext as never,
    );

    await expect(
      service.getReport(
        {
          siteId: 'site-2',
          from: '2026-01-01',
          to: '2026-01-31',
          groupBy: 'mechanic',
        },
        { mechanicDetail: true },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.site.findFirst).not.toHaveBeenCalled();
  });

  it('builds mechanic KPIs from assigned schedules, booked leave, holidays and finalized invoices', async () => {
    const scheduleDays = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday,
      is_working: true,
      start_time: '08:00',
      end_time: '16:00',
      break_minutes: 0,
    }));
    const prisma = {
      tenant: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ person_report_enabled_at: new Date() }),
      },
      site: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'site-1', timezone: 'UTC' }),
      },
      employee: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'employee-1',
            name: 'Alex Mechanic',
            is_active: true,
            role: 'MECHANIC' as const,
          },
        ]),
      },
      employeeProductivity: { findMany: jest.fn().mockResolvedValue([]) },
      employeeWorkSchedule: {
        findMany: jest.fn().mockResolvedValue([
          {
            employee_id: 'employee-1',
            site_id: 'site-1',
            effective_from: new Date('2026-01-01T00:00:00.000Z'),
            days: scheduleDays,
          },
        ]),
      },
      leaveRequest: {
        findMany: jest.fn().mockResolvedValue([
          {
            employee_id: 'employee-1',
            start_on: new Date('2026-01-01T00:00:00.000Z'),
            end_on: new Date('2026-01-01T00:00:00.000Z'),
            minutes_charged: 480,
          },
        ]),
      },
      workshopHoliday: {
        findMany: jest.fn().mockResolvedValue([
          {
            observed_on: new Date('2026-01-02T00:00:00.000Z'),
            repeats_annually: false,
            is_closed: true,
          },
        ]),
      },
      laborEntry: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([
            {
              employee_id: 'employee-1',
              started_at: new Date('2026-01-03T01:00:00.000Z'),
              ended_at: new Date('2026-01-03T07:00:00.000Z'),
            },
          ])
          .mockResolvedValueOnce([
            openEntry('employee-1', '2026-01-03T08:00:00.000Z'),
          ]),
      },
      invoice: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'invoice-1',
            date: new Date('2026-01-03T10:00:00.000Z'),
            total_net: new Prisma.Decimal('110.00'),
            workshop_order: {
              id: 'order-1',
              mechanic_id: 'employee-1',
              tasks: [
                {
                  mechanic_id: null,
                  labor_entries: [],
                  line_items: [
                    {
                      id: 'wl-labor',
                      type: 'LABOR',
                      quantity: new Prisma.Decimal('5.00'),
                    },
                    {
                      id: 'wl-part',
                      type: 'PART',
                      quantity: new Prisma.Decimal('1.00'),
                    },
                  ],
                },
              ],
            },
            items: [
              {
                workshop_task_line_item_id: 'wl-labor',
                quantity: new Prisma.Decimal('3.00'),
                unit_price: new Prisma.Decimal('20.00'),
                line_total: new Prisma.Decimal('60.00'),
              },
              {
                workshop_task_line_item_id: 'wl-part',
                quantity: new Prisma.Decimal('1.00'),
                unit_price: new Prisma.Decimal('50.00'),
                line_total: new Prisma.Decimal('50.00'),
              },
            ],
          },
          {
            id: 'invoice-2',
            date: new Date('2026-01-04T10:00:00.000Z'),
            total_net: new Prisma.Decimal('20.00'),
            workshop_order: {
              id: 'order-2',
              mechanic_id: null,
              tasks: [
                {
                  mechanic_id: null,
                  labor_entries: [],
                  line_items: [
                    {
                      id: 'wl-labor-2',
                      type: 'LABOR',
                      quantity: new Prisma.Decimal('1.00'),
                    },
                  ],
                },
              ],
            },
            items: [
              {
                workshop_task_line_item_id: 'wl-labor-2',
                quantity: new Prisma.Decimal('1.00'),
                unit_price: new Prisma.Decimal('20.00'),
                line_total: new Prisma.Decimal('20.00'),
              },
            ],
          },
        ]),
      },
      creditNote: { findMany: jest.fn().mockResolvedValue([]) },
      attendanceEvent: { findMany: jest.fn().mockResolvedValue([]) },
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
      inventoryTransaction: {
        findMany: jest.fn().mockResolvedValue([
          {
            item_id: 'part-1',
            location_id: 'location-1',
            quantity: new Prisma.Decimal('1.000'),
            type: 'PURCHASE_RECEIPT',
            cost_basis: new Prisma.Decimal('10.00'),
            createdAt: new Date('2025-09-01T08:00:00.000Z'),
            seq: 1n,
          },
          {
            item_id: 'part-1',
            location_id: 'location-1',
            quantity: new Prisma.Decimal('1.000'),
            type: 'PURCHASE_RECEIPT',
            cost_basis: new Prisma.Decimal('20.00'),
            createdAt: new Date('2025-09-02T09:00:00.000Z'),
            seq: 2n,
          },
        ]),
      },
      catalogItem: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'part-1', sku: 'PART-1', name: 'Mixed cost part' },
          ]),
      },
      catalogItemSiteHistory: { findMany: jest.fn().mockResolvedValue([]) },
      catalogItemMonthlyHistory: { groupBy: jest.fn().mockResolvedValue([]) },
    };
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
    };
    const siteContext = {
      listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
    };
    const service = new WorkshopKpiReportsService(
      prisma as never,
      tenantContext as never,
      siteContext as never,
    );

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2026-01-01',
        to: '2026-01-03',
        groupBy: 'mechanic',
      },
      { mechanicDetail: true },
    );

    expect(report.data[0]).toMatchObject({
      available_hours: '8.00',
      clocked_hours: '6.00',
      sold_hours: '3.00',
      labor_net_revenue: '60.00',
      parts_net_revenue: '50.00',
      fees_net_revenue: '0.00',
      utilisation_percent: '75.00',
      productivity_percent: '50.00',
      closed_orders: 1,
      average_net_revenue_per_order: '110.00',
      effective_hourly_rate: '20.00',
      revenue_per_clocked_hour: '10.00',
      open_labor_entry_count: 1,
    });
    expect(report.parts_turnover).toMatchObject({
      issued_cost: '0.00',
      workshop_issued_cost: '0.00',
      counter_issued_cost: '0.00',
      average_stock_value: '30.00',
      turnover: '0.00',
      slow_movers: [
        {
          catalog_item_id: 'part-1',
          sku: 'PART-1',
          name: 'Mixed cost part',
          quantity_on_hand: '2.000',
          stock_value: '30.00',
          days_since_last_issue: null,
          last_issue_unknown: false,
          last_receipt_date: '2025-09-02',
        },
      ],
    });
    expect(prisma.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workshop_order: {
            is: { tenant_id: 'tenant-1', site_id: 'site-1' },
          },
        }),
      }),
    );
    expect(report.totals).toMatchObject({
      sold_hours: '4.00',
      productivity_percent: '66.67',
    });
  });

  it('WHEN groupBy=mechanic and period=week THEN rows are mechanic x week and their sums match the total', async () => {
    const invoiceFor = (
      id: string,
      date: string,
      mechanicId: string | null,
    ) => {
      const labor = line('LABOR', id, '2.00');
      return {
        id,
        date: new Date(date),
        total_net: new Prisma.Decimal('40.00'),
        workshop_order: {
          id: `order-${id}`,
          order_number: `A-${id}`,
          mechanic_id: mechanicId,
          tasks: [
            { mechanic_id: null, labor_entries: [], line_items: [labor] },
          ],
        },
        items: [invoiceItem('2.00', '20.00', '40.00', labor.id)],
      };
    };
    const { prisma, service } = reportService({
      employees: [
        {
          id: 'employee-1',
          name: 'Alex Mechanic',
          is_active: true,
          role: 'MECHANIC' as const,
        },
      ],
      schedules: [
        {
          employee_id: 'employee-1',
          site_id: 'site-1',
          effective_from: new Date('2026-01-01T00:00:00.000Z'),
          days: fullWorkWeek,
        },
      ],
      closedEntries: [
        {
          employee_id: 'employee-1',
          started_at: new Date('2026-01-03T08:00:00.000Z'),
          ended_at: new Date('2026-01-03T12:00:00.000Z'),
        },
        {
          employee_id: 'employee-1',
          started_at: new Date('2026-01-13T08:00:00.000Z'),
          ended_at: new Date('2026-01-13T10:00:00.000Z'),
        },
      ],
      invoices: [
        invoiceFor('1', '2026-01-03T10:00:00.000Z', 'employee-1'),
        invoiceFor('2', '2026-01-13T10:00:00.000Z', 'employee-1'),
        invoiceFor('3', '2026-01-13T11:00:00.000Z', null),
      ],
    });

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2026-01-01',
        to: '2026-01-14',
        groupBy: 'mechanic',
        period: 'week',
      },
      { mechanicDetail: true },
    );
    const mechanicRows = report.data.filter(
      (row) => row.mechanic_id === 'employee-1',
    );
    const unassignedRows = report.data.filter(
      (row) => row.mechanic_id === null,
    );

    expect(report.meta).toMatchObject({ groupBy: 'mechanic', period: 'week' });
    expect(mechanicRows.length).toBeGreaterThanOrEqual(3);
    expect(new Set(mechanicRows.map((row) => row.period)).size).toBe(
      mechanicRows.length,
    );
    expect(
      mechanicRows.every((row) => row.key === `employee-1:${row.period}`),
    ).toBe(true);
    expect(
      mechanicRows.filter((row) => row.sold_hours === '2.00'),
    ).toHaveLength(2);
    expect(
      mechanicRows.filter((row) => row.clocked_hours === '4.00'),
    ).toHaveLength(1);
    expect(unassignedRows).toHaveLength(1);
    expect(unassignedRows[0]).toMatchObject({
      key: expect.stringMatching(/^unassigned:/),
      sold_hours: '2.00',
    });
    const sum = (field: 'sold_hours' | 'clocked_hours' | 'available_hours') =>
      report.data
        .reduce((total, row) => total + Number(row[field]), 0)
        .toFixed(2);
    expect(sum('sold_hours')).toBe(report.totals.sold_hours);
    expect(sum('clocked_hours')).toBe(report.totals.clocked_hours);
    expect(sum('available_hours')).toBe(report.totals.available_hours);
    expect(prisma.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workshop_order: { is: { tenant_id: 'tenant-1', site_id: 'site-1' } },
        }),
      }),
    );
  });

  const formerSchedule = {
    employee_id: 'former-mechanic',
    site_id: 'site-1',
    effective_from: new Date('2026-01-01T00:00:00.000Z'),
    days: fullWorkWeek,
  };
  const activeSchedule = { ...formerSchedule, employee_id: 'active-mechanic' };
  const employees = [
    {
      id: 'active-mechanic',
      name: 'Active mechanic',
      is_active: true,
      role: 'MECHANIC' as const,
    },
    {
      id: 'former-mechanic',
      name: 'Former mechanic',
      is_active: false,
      role: 'MECHANIC' as const,
    },
  ];

  it('omits inactive mechanics without bookings or revenue and keeps them out of total availability', async () => {
    const { service, prisma } = serviceForEmployeeSchedules(employees, [
      activeSchedule,
      formerSchedule,
    ]);

    for (const groupBy of ['mechanic', 'week', 'month'] as const) {
      const report = await service.getReport(
        {
          siteId: 'site-1',
          from: '2026-01-05',
          to: '2026-01-05',
          groupBy,
        },
        { mechanicDetail: true },
      );
      if (groupBy === 'mechanic') {
        expect(report.data.map((row) => row.mechanic_name)).toEqual([
          'Active mechanic',
        ]);
        expect(report.data[0].mechanic_inactive).toBe(false);
      }
      expect(report.totals.available_hours).toBe('8.00');
    }
    expect(prisma.employee.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-1' }),
      }),
    );
  });

  it('shows an inactive mechanic with bookings flagged inactive with target hours up to the last clocked day', async () => {
    const { service, prisma } = serviceForEmployeeSchedules(employees, [
      activeSchedule,
      formerSchedule,
    ]);
    prisma.laborEntry.findMany
      .mockResolvedValueOnce([
        {
          employee_id: 'former-mechanic',
          started_at: new Date('2026-01-05T08:00:00.000Z'),
          ended_at: new Date('2026-01-05T10:00:00.000Z'),
        },
      ])
      .mockResolvedValueOnce([]);

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2026-01-05',
        to: '2026-01-05',
        groupBy: 'mechanic',
      },
      { mechanicDetail: true },
    );

    expect(report.data).toHaveLength(2);
    expect(report.data[1]).toMatchObject({
      mechanic_name: 'Former mechanic',
      mechanic_inactive: true,
      available_hours: '8.00',
      clocked_hours: '2.00',
    });
    expect(report.totals.available_hours).toBe('16.00');
  });

  it('counts target hours of a mechanic who left mid-period only until the last clocked day', async () => {
    const { service, prisma } = serviceForEmployeeSchedules(employees, [
      activeSchedule,
      formerSchedule,
    ]);

    for (const groupBy of ['mechanic', 'week', 'month'] as const) {
      prisma.laborEntry.findMany
        .mockResolvedValueOnce([
          {
            employee_id: 'former-mechanic',
            started_at: new Date('2026-01-06T08:00:00.000Z'),
            ended_at: new Date('2026-01-06T12:00:00.000Z'),
          },
        ])
        .mockResolvedValueOnce([]);
      const report = await service.getReport(
        {
          siteId: 'site-1',
          from: '2026-01-05',
          to: '2026-01-08',
          groupBy,
        },
        { mechanicDetail: true },
      );
      // active: 4 days x 8h = 32h; former: Mon+Tue = 16h; booked 4h
      expect(report.totals.available_hours).toBe('48.00');
      expect(report.totals.clocked_hours).toBe('4.00');
      expect(Number(report.totals.utilisation_percent)).toBeLessThan(100);
      if (groupBy === 'mechanic') {
        expect(report.data[1]).toMatchObject({
          mechanic_inactive: true,
          available_hours: '16.00',
          clocked_hours: '4.00',
        });
      }
    }
  });

  it('omits mechanics assigned only to another site', async () => {
    const { service } = serviceForEmployeeSchedules(
      [
        {
          id: 'other-site-mechanic',
          name: 'Other site mechanic',
          is_active: true,
        },
      ],
      [
        {
          employee_id: 'other-site-mechanic',
          site_id: 'site-2',
          effective_from: new Date('2026-01-01T00:00:00.000Z'),
          days: fullWorkWeek,
        },
      ],
    );

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2026-01-05',
        to: '2026-01-05',
        groupBy: 'mechanic',
      },
      { mechanicDetail: true },
    );

    expect(report.data).toEqual([]);
  });
});

type ReportFixture = {
  role?: string | null;
  site?: { id: string; timezone: string } | null;
  employees?: Array<{
    id: string;
    name: string;
    is_active: boolean;
    role?: string;
  }>;
  schedules?: Array<{
    employee_id: string;
    site_id: string | null;
    effective_from: Date;
    days: Array<(typeof fullWorkWeek)[number]>;
  }>;
  leaveRequests?: unknown[];
  holidays?: unknown[];
  closedEntries?: unknown[];
  openEntries?: unknown[];
  invoices?: unknown[];
  creditNotes?: unknown[];
  attendanceEvents?: unknown[];
  unbilledOrders?: unknown[];
  throughputOrders?: unknown[];
};

function openEntry(employeeId: string, startedAt: string) {
  return {
    id: `open-${employeeId}`,
    employee_id: employeeId,
    started_at: new Date(startedAt),
    workshop_task: {
      title: 'Brake job',
      workshop_order: { id: 'order-1', order_number: 'WO-1' },
    },
  };
}

function reportService(fixture: ReportFixture) {
  const prisma = {
    tenant: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ person_report_enabled_at: new Date() }),
    },
    site: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          fixture.site === undefined
            ? { id: 'site-1', timezone: 'UTC' }
            : fixture.site,
        ),
    },
    employee: {
      findMany: jest.fn().mockResolvedValue(fixture.employees ?? []),
    },
    employeeProductivity: { findMany: jest.fn().mockResolvedValue([]) },
    employeeWorkSchedule: {
      findMany: jest.fn().mockResolvedValue(fixture.schedules ?? []),
    },
    leaveRequest: {
      findMany: jest.fn().mockResolvedValue(fixture.leaveRequests ?? []),
    },
    workshopHoliday: {
      findMany: jest.fn().mockResolvedValue(fixture.holidays ?? []),
    },
    laborEntry: {
      findMany: jest
        .fn()
        .mockImplementation((args: { where: { ended_at: unknown } }) =>
          Promise.resolve(
            args.where.ended_at === null
              ? (fixture.openEntries ?? [])
              : (fixture.closedEntries ?? []),
          ),
        ),
    },
    invoice: { findMany: jest.fn().mockResolvedValue(fixture.invoices ?? []) },
    creditNote: {
      // AUT-2954: the second query asks for reversals dated in the period; the fixtures have none.
      findMany: jest.fn(
        ({ where }: { where: { date?: unknown; reversal_date?: unknown } }) =>
          Promise.resolve(
            where.reversal_date ? [] : (fixture.creditNotes ?? []),
          ),
      ),
    },
    attendanceEvent: {
      findMany: jest.fn().mockResolvedValue(fixture.attendanceEvents ?? []),
    },
    inventoryTransaction: { findMany: jest.fn().mockResolvedValue([]) },
    catalogItem: { findMany: jest.fn().mockResolvedValue([]) },
    catalogItemSiteHistory: { findMany: jest.fn().mockResolvedValue([]) },
    catalogItemMonthlyHistory: { groupBy: jest.fn().mockResolvedValue([]) },
    workshopOrder: {
      findMany: jest
        .fn()
        .mockImplementation((args: { select?: { check_in?: unknown } }) =>
          Promise.resolve(
            args.select?.check_in
              ? (fixture.throughputOrders ?? [])
              : (fixture.unbilledOrders ?? []),
          ),
        ),
    },
  };
  const service = new WorkshopKpiReportsService(
    prisma as never,
    {
      getTenantId: jest.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: jest
        .fn()
        .mockReturnValue(
          fixture.role === null ? undefined : { role: fixture.role ?? 'ADMIN' },
        ),
    } as never,
    { listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']) } as never,
  );
  return { prisma, service };
}

function line(
  type: 'LABOR' | 'PART' | 'FEE',
  description: string,
  quantity: string,
  catalogItemId: string | null = null,
) {
  return {
    id: lineId(type, description, catalogItemId),
    type,
    quantity: new Prisma.Decimal(quantity),
  };
}

/** Stable id of a workshop line built with line(); invoice items link to it via invoiceItem(). */
function lineId(
  type: string,
  description: string,
  catalogItemId: string | null = null,
) {
  return `wl-${type}-${description}-${catalogItemId ?? ''}`;
}

function invoiceItem(
  quantity: string,
  unitPrice: string,
  lineTotal: string | null,
  workshopLineId: string | null = null,
  isShopSupplies = false,
) {
  return {
    workshop_task_line_item_id: workshopLineId,
    is_shop_supplies: isShopSupplies,
    quantity: new Prisma.Decimal(quantity),
    unit_price: new Prisma.Decimal(unitPrice),
    line_total: lineTotal === null ? null : new Prisma.Decimal(lineTotal),
  };
}

const emptyUnbilledWork = {
  order_count: 0,
  labor_hours: '0.00',
  estimated_net: '0.00',
};

const emptyPartsTurnover = {
  issued_cost: '0.00',
  workshop_issued_cost: '0.00',
  counter_issued_cost: '0.00',
  average_stock_value: '0.00',
  turnover: null,
  unvalued_stock_item_count: 0,
  slow_movers: [],
};

function ledgerTx(
  item: string,
  createdAt: string,
  seq: bigint,
  overrides: Record<string, unknown> = {},
) {
  return {
    item_id: item,
    location_id: 'location-1',
    quantity: new Prisma.Decimal('1.000'),
    type: 'PURCHASE_RECEIPT',
    cost_basis: new Prisma.Decimal('10.00'),
    createdAt: new Date(createdAt),
    seq,
    reference_id: null,
    movement_group_id: null,
    reversal_of_transaction_id: null,
    ...overrides,
  };
}

// Characterization tests (AUT-671): pin getReport's current behavior.
describe('WorkshopKpiReportsService.getReport characterization', () => {
  const siteSchedule = (
    employeeId: string,
    siteId: string | null = 'site-1',
  ) => ({
    employee_id: employeeId,
    site_id: siteId,
    effective_from: new Date('2026-01-01T00:00:00.000Z'),
    days: fullWorkWeek,
  });

  it('reports completed, not yet invoiced orders with labor hours and net estimate (AUT-1983)', async () => {
    const line = (type: string, quantity: string, unit_price: string) => ({
      type,
      quantity: new Prisma.Decimal(quantity),
      unit_price: new Prisma.Decimal(unit_price),
    });
    const { prisma, service } = reportService({
      unbilledOrders: [
        {
          tasks: [
            {
              line_items: [
                line('LABOR', '0.70', '100.00'),
                line('PART', '2.000', '12.50'),
              ],
            },
            { line_items: [line('LABOR', '0.20', '100.00')] },
          ],
        },
      ],
    });

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2026-01-01',
        to: '2026-01-31',
        groupBy: 'mechanic',
      },
      { mechanicDetail: true },
    );

    expect(report.unbilled_work).toEqual({
      order_count: 1,
      labor_hours: '0.90',
      estimated_net: '115.00',
    });
    const orderQuery = prisma.workshopOrder.findMany.mock.calls[0][0] as {
      select: { tasks: { select: { line_items: { where: unknown } } } };
    };
    expect(orderQuery.select.tasks.select.line_items.where).toEqual({
      tenant_id: 'tenant-1',
      OR: [
        { part_execution_status: null },
        { part_execution_status: { not: 'CANCELLED' } },
      ],
    });
    expect(prisma.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          status: 'COMPLETED',
          invoices: {
            none: { tenant_id: 'tenant-1', fully_credited_at: null },
          },
          updatedAt: { lt: new Date('2026-02-01T00:00:00.000Z') },
        }),
      }),
    );
  });

  it('reports zero unbilled work when nothing is waiting for an invoice (AUT-1983)', async () => {
    const { service } = reportService({});

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2026-01-01',
        to: '2026-01-31',
        groupBy: 'mechanic',
      },
      { mechanicDetail: true },
    );

    expect(report.unbilled_work).toEqual({
      order_count: 0,
      labor_hours: '0.00',
      estimated_net: '0.00',
    });
  });

  it('rejects a range whose start is after its end', async () => {
    const { prisma, service } = reportService({});

    await expect(
      service.getReport(
        {
          siteId: 'site-1',
          from: '2026-01-02',
          to: '2026-01-01',
          groupBy: 'week',
        },
        { mechanicDetail: true },
      ),
    ).rejects.toThrow(new BadRequestException('from must be on or before to'));
    expect(prisma.site.findFirst).not.toHaveBeenCalled();
  });

  it('reports the range limit in the error message', async () => {
    const { service } = reportService({});

    await expect(
      service.getReport(
        {
          siteId: 'site-1',
          from: '2025-01-01',
          to: '2026-01-02',
          groupBy: 'month',
        },
        { mechanicDetail: true },
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'Workshop KPI report range cannot exceed 366 calendar days',
      ),
    );
  });

  it('rejects an authorized site that is missing or inactive', async () => {
    const { prisma, service } = reportService({ site: null });

    await expect(
      service.getReport(
        {
          siteId: 'site-1',
          from: '2026-01-01',
          to: '2026-01-01',
          groupBy: 'mechanic',
        },
        { mechanicDetail: true },
      ),
    ).rejects.toThrow(
      new NotFoundException('Workshop KPI report site not found'),
    );
    expect(prisma.site.findFirst).toHaveBeenCalledWith({
      where: { id: 'site-1', tenant_id: 'tenant-1', is_active: true },
      select: { id: true, timezone: true },
    });
    expect(prisma.employee.findMany).not.toHaveBeenCalled();
  });

  it('rejects a schedule at the site that has no row for the weekday', async () => {
    const { prisma, service } = reportService({
      employees: [
        {
          id: 'm1',
          name: 'Gap Mechanic',
          is_active: true,
          role: 'MECHANIC' as const,
        },
      ],
      schedules: [
        {
          ...siteSchedule('m1'),
          days: fullWorkWeek.filter((day) => day.weekday !== 1),
        },
      ],
    });

    await expect(
      service.getReport(
        {
          siteId: 'site-1',
          from: '2026-01-05',
          to: '2026-01-05',
          groupBy: 'mechanic',
        },
        { mechanicDetail: true },
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'Work schedule for Gap Mechanic is missing weekday data',
      ),
    );
    expect(prisma.inventoryTransaction.findMany).not.toHaveBeenCalled();
  });

  it('builds weekly KPIs in the site timezone and reads exactly the scoped data', async () => {
    const { prisma, service } = reportService({
      site: { id: 'site-1', timezone: 'Europe/Vienna' },
      employees: [
        {
          id: 'm1',
          name: 'Mechanic One',
          is_active: true,
          role: 'MECHANIC' as const,
        },
        {
          id: 'm2',
          name: 'No schedule',
          is_active: true,
          role: 'MECHANIC' as const,
        },
        {
          id: 'm3',
          name: 'Null site',
          is_active: true,
          role: 'MECHANIC' as const,
        },
      ],
      schedules: [siteSchedule('m1'), siteSchedule('m3', null)],
      leaveRequests: [
        {
          employee_id: 'm1',
          start_on: new Date('2026-01-30T00:00:00.000Z'),
          end_on: new Date('2026-01-30T00:00:00.000Z'),
          minutes_charged: 240,
        },
      ],
      holidays: [
        {
          observed_on: new Date('2019-02-02T00:00:00.000Z'),
          repeats_annually: true,
          is_closed: true,
        },
      ],
      closedEntries: [
        // Starts before the Vienna range start (2026-01-28T23:00Z): clipped to 30 minutes.
        {
          employee_id: 'm1',
          started_at: new Date('2026-01-28T22:00:00.000Z'),
          ended_at: new Date('2026-01-28T23:30:00.000Z'),
        },
        // Crosses Vienna midnight into Monday 2026-02-02: 3 hours in W05, 2 hours in W06.
        {
          employee_id: 'm1',
          started_at: new Date('2026-02-01T20:00:00.000Z'),
          ended_at: new Date('2026-02-02T01:00:00.000Z'),
        },
        {
          employee_id: 'ghost',
          started_at: new Date('2026-01-30T08:00:00.000Z'),
          ended_at: new Date('2026-01-30T09:00:00.000Z'),
        },
        {
          employee_id: 'm1',
          started_at: new Date('2026-01-30T08:00:00.000Z'),
          ended_at: null,
        },
      ],
      openEntries: [
        openEntry('m1', '2026-02-02T23:30:00.000Z'),
        openEntry('ghost', '2026-01-30T08:00:00.000Z'),
      ],
      invoices: [
        {
          id: 'invoice-1',
          date: new Date('2026-01-31T10:00:00.000Z'),
          total_net: new Prisma.Decimal('130.00'),
          workshop_order: {
            id: 'order-1',
            mechanic_id: 'm1',
            tasks: [
              {
                mechanic_id: null,
                labor_entries: [],
                line_items: [
                  line('LABOR', 'Diagnosis', '2.00'),
                  line('PART', 'Filter', '1.00', 'part-1'),
                ],
              },
            ],
          },
          items: [
            invoiceItem('2.00', '50.00', null, lineId('LABOR', 'Diagnosis')),
            invoiceItem(
              '1.00',
              '30.00',
              '30.00',
              lineId('PART', 'Filter', 'part-1'),
            ),
          ],
        },
        {
          // Vienna local date is Monday 2026-02-02, so the invoice lands in W06.
          id: 'invoice-2',
          date: new Date('2026-02-01T23:30:00.000Z'),
          total_net: new Prisma.Decimal('40.00'),
          workshop_order: {
            id: 'order-1',
            mechanic_id: 'm1',
            tasks: [
              {
                mechanic_id: null,
                labor_entries: [],
                line_items: [line('LABOR', 'Flat rate', '0.50')],
              },
            ],
          },
          items: [
            invoiceItem('0.50', '80.00', '40.00', lineId('LABOR', 'Flat rate')),
          ],
        },
      ],
    });

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2026-01-29',
        to: '2026-02-03',
        groupBy: 'week',
      },
      { mechanicDetail: true },
    );

    expect(report).toEqual({
      data: [
        {
          key: '2026-W05',
          period: '2026-W05',
          period_start: '2026-01-29',
          period_end: '2026-02-01',
          period_partial: true,
          mechanic_id: null,
          mechanic_name: null,
          mechanic_inactive: false,
          mechanic_apprentice: false,
          mechanic_productive_percent: null,
          utilisation_clocked_hours: '3.50',
          available_hours: '12.00',
          attended_hours: '0.00',
          presence_utilisation_percent: null,
          missing_attendance_days: 1,
          clocked_hours: '3.50',
          sold_hours: '2.00',
          labor_net_revenue: '100.00',
          parts_net_revenue: '30.00',
          fees_net_revenue: '0.00',
          figures_hidden: false,
          net_revenue: '130.00',
          utilisation_percent: '29.17',
          productivity_percent: '57.14',
          closed_orders: 1,
          average_net_revenue_per_order: '130.00',
          effective_hourly_rate: '50.00',
          revenue_per_clocked_hour: '28.57',
          open_labor_entry_count: 0,
        },
        {
          key: '2026-W06',
          period: '2026-W06',
          period_start: '2026-02-02',
          period_end: '2026-02-03',
          period_partial: true,
          mechanic_id: null,
          mechanic_name: null,
          mechanic_inactive: false,
          mechanic_apprentice: false,
          mechanic_productive_percent: null,
          utilisation_clocked_hours: '2.00',
          available_hours: '8.00',
          attended_hours: '0.00',
          presence_utilisation_percent: null,
          missing_attendance_days: 1,
          clocked_hours: '2.00',
          sold_hours: '0.50',
          labor_net_revenue: '40.00',
          parts_net_revenue: '0.00',
          fees_net_revenue: '0.00',
          figures_hidden: false,
          net_revenue: '40.00',
          utilisation_percent: '25.00',
          productivity_percent: '25.00',
          closed_orders: 1,
          average_net_revenue_per_order: '40.00',
          effective_hourly_rate: '80.00',
          revenue_per_clocked_hour: '20.00',
          open_labor_entry_count: 1,
        },
      ],
      meta: {
        from: '2026-01-29',
        to: '2026-02-03',
        effective_to: '2026-02-03',
        effective_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
        timezone: 'Europe/Vienna',
        groupBy: 'week',
        unassigned_mechanic_count: 2,
        unassigned_mechanics: [
          { id: 'm2', name: 'No schedule' },
          { id: 'm3', name: 'Null site' },
        ],
        unassigned_orders: [],
      },
      totals: {
        key: 'total',
        period: '2026-01-29–2026-02-03',
        period_start: '2026-01-29',
        period_end: '2026-02-03',
        period_partial: false,
        mechanic_id: null,
        mechanic_name: null,
        mechanic_inactive: false,
        mechanic_apprentice: false,
        mechanic_productive_percent: null,
        utilisation_clocked_hours: '5.50',
        available_hours: '20.00',
        attended_hours: '0.00',
        presence_utilisation_percent: null,
        missing_attendance_days: 2,
        clocked_hours: '5.50',
        sold_hours: '2.50',
        labor_net_revenue: '140.00',
        parts_net_revenue: '30.00',
        fees_net_revenue: '0.00',
        figures_hidden: false,
        net_revenue: '170.00',
        utilisation_percent: '27.50',
        productivity_percent: '45.45',
        closed_orders: 1,
        average_net_revenue_per_order: '170.00',
        effective_hourly_rate: '56.00',
        revenue_per_clocked_hour: '25.45',
        open_labor_entry_count: 1,
      },
      parts_turnover: emptyPartsTurnover,
      throughput: expect.objectContaining({ periods: [], longest_orders: [] }),
      unbilled_work: emptyUnbilledWork,
      open_labor_entries: [
        {
          id: 'open-m1',
          period: '2026-W06',
          mechanic_id: 'm1',
          mechanic_name: 'Mechanic One',
          started_at: '2026-02-02T23:30:00.000Z',
          task_title: 'Brake job',
          workshop_order_id: 'order-1',
          order_number: 'WO-1',
        },
      ],
    });

    const rangeStart = new Date('2026-01-28T23:00:00.000Z');
    const rangeEnd = new Date('2026-02-03T23:00:00.000Z');
    const scopedTask = {
      tenant_id: 'tenant-1',
      workshop_order: { tenant_id: 'tenant-1', site_id: 'site-1' },
    };
    expect(prisma.employee.findMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1' },
      select: { id: true, name: true, is_active: true, role: true },
      orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
    });
    expect(prisma.employeeProductivity.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenant_id: 'tenant-1' } }),
    );
    expect(prisma.employeeWorkSchedule.findMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1' },
      include: { days: { where: { tenant_id: 'tenant-1' } } },
      orderBy: [{ employee_id: 'asc' }, { effective_from: 'asc' }],
    });
    expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        status: 'BOOKED',
        start_on: { lte: new Date('2026-02-03T00:00:00.000Z') },
        end_on: { gte: new Date('2026-01-29T00:00:00.000Z') },
      },
      select: {
        employee_id: true,
        start_on: true,
        end_on: true,
        minutes_charged: true,
      },
    });
    expect(prisma.workshopHoliday.findMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', site_id: 'site-1' },
      select: { observed_on: true, repeats_annually: true, is_closed: true },
    });
    expect(prisma.laborEntry.findMany).toHaveBeenNthCalledWith(1, {
      where: {
        tenant_id: 'tenant-1',
        started_at: { lt: rangeEnd },
        ended_at: { not: null, gt: rangeStart },
        workshop_task: scopedTask,
      },
      select: { employee_id: true, started_at: true, ended_at: true },
    });
    expect(prisma.laborEntry.findMany).toHaveBeenNthCalledWith(2, {
      where: {
        tenant_id: 'tenant-1',
        ended_at: null,
        started_at: { lt: rangeEnd },
        workshop_task: scopedTask,
      },
      orderBy: { started_at: 'asc' },
      select: {
        id: true,
        employee_id: true,
        started_at: true,
        workshop_task: {
          select: {
            title: true,
            workshop_order: { select: { id: true, order_number: true } },
          },
        },
      },
    });
    expect(prisma.invoice.findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        status: { in: ['FINALIZED', 'ISSUED', 'PAID'] },
        date: { gte: rangeStart, lt: rangeEnd },
        workshop_order_id: { not: null },
        workshop_order: { is: { tenant_id: 'tenant-1', site_id: 'site-1' } },
      },
      select: {
        id: true,
        date: true,
        total_net: true,
        workshop_order: {
          select: {
            id: true,
            order_number: true,
            mechanic_id: true,
            tasks: {
              where: { tenant_id: 'tenant-1' },
              select: {
                mechanic_id: true,
                cost_bearer: true,
                labor_entries: {
                  where: { tenant_id: 'tenant-1', ended_at: { not: null } },
                  select: {
                    employee_id: true,
                    started_at: true,
                    ended_at: true,
                  },
                },
                line_items: {
                  where: { tenant_id: 'tenant-1' },
                  select: {
                    id: true,
                    type: true,
                    quantity: true,
                    cost_bearer: true,
                    customer_share_pct: true,
                    is_fixed_price: true,
                    standard_aw: true,
                  },
                },
              },
            },
          },
        },
        items: {
          where: { tenant_id: 'tenant-1' },
          select: {
            id: true,
            workshop_task_line_item_id: true,
            is_shop_supplies: true,
            quantity: true,
            unit_price: true,
            line_total: true,
          },
        },
      },
    });
    expect(prisma.inventoryTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          createdAt: { lt: rangeEnd },
        },
      }),
    );
  });

  it('lists only stock older than 90 days without issue, scoped by tenant and site', async () => {
    const { service, prisma } = reportService({});
    const tx = (item: string, createdAt: string, seq: bigint) =>
      ledgerTx(item, createdAt, seq);
    prisma.inventoryTransaction.findMany.mockResolvedValue([
      tx('old', '2025-09-01T08:00:00.000Z', 1n),
      tx('fresh', '2026-01-02T08:00:00.000Z', 2n),
    ]);
    prisma.catalogItem.findMany.mockResolvedValue([
      { id: 'old', sku: 'OLD', name: 'Old stock' },
      { id: 'fresh', sku: 'FRESH', name: 'Fresh stock' },
    ]);

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2026-01-01',
        to: '2026-01-03',
        groupBy: 'mechanic',
      },
      { mechanicDetail: true },
    );

    expect(report.parts_turnover!.slow_movers).toEqual([
      expect.objectContaining({
        sku: 'OLD',
        days_since_last_issue: null,
        last_receipt_date: '2025-09-01',
      }),
    ]);
    expect(prisma.inventoryTransaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          site_id: 'site-1',
        }),
      }),
    );
  });

  it('reads the history from before ACP of this site only (AUT-4904)', async () => {
    const { service, prisma } = reportService({});
    prisma.inventoryTransaction.findMany.mockResolvedValue([
      ledgerTx('months', '2025-01-02T08:00:00.000Z', 1n),
      ledgerTx('old', '2026-01-02T08:00:00.000Z', 2n, {
        type: 'INITIAL_BALANCE',
      }),
    ]);
    prisma.catalogItem.findMany.mockResolvedValue([
      { id: 'old', sku: 'OLD', name: 'Old stock' },
      { id: 'months', sku: 'MONTHS', name: 'Months only' },
    ]);
    prisma.catalogItemMonthlyHistory.groupBy.mockResolvedValue([
      { catalog_item_id: 'months' },
    ]);
    prisma.catalogItemSiteHistory.findMany.mockResolvedValue([
      {
        catalog_item_id: 'old',
        last_issue_date: new Date('2025-01-03T00:00:00.000Z'),
        last_receipt_date: null,
        first_receipt_date: null,
      },
    ]);

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2026-01-01',
        to: '2026-01-03',
        groupBy: 'mechanic',
      },
      { mechanicDetail: true },
    );

    expect(report.parts_turnover!.slow_movers).toEqual([
      expect.objectContaining({
        sku: 'OLD',
        quantity_on_hand: '1.000',
        stock_value: '10.00',
        days_since_last_issue: 365,
        last_issue_unknown: false,
        last_receipt_date: null,
      }),
      expect.objectContaining({
        sku: 'MONTHS',
        days_since_last_issue: null,
        last_issue_unknown: true,
      }),
    ]);
    expect(prisma.catalogItemMonthlyHistory.groupBy).toHaveBeenCalledWith({
      by: ['catalog_item_id'],
      where: { tenant_id: 'tenant-1', site_id: 'site-1' },
    });
    expect(prisma.catalogItemSiteHistory.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', site_id: 'site-1' },
      }),
    );
  });

  it.each([
    [
      'bin move in the same site',
      { reference_id: 'MOVE-1', movement_group_id: 'MOVE-1' },
      true,
    ],
    ['pick into a tote and release', { reference_id: 'WO-RELEASE-1' }, true],
    ['positive adjustment', null, false],
  ])('keeps an old part listed after %s', async (_name, pair, paired) => {
    const { service, prisma } = reportService({});
    const rows = [ledgerTx('old', '2025-09-01T08:00:00.000Z', 1n)];
    if (paired && pair) {
      rows.push(
        ledgerTx('old', '2026-01-02T08:00:00.000Z', 2n, {
          ...pair,
          type: 'TRANSFER_OUT',
          quantity: new Prisma.Decimal('-1.000'),
          location_id: 'location-1',
        }),
        ledgerTx('old', '2026-01-02T08:00:00.000Z', 3n, {
          ...pair,
          type: 'TRANSFER_IN',
          location_id: 'location-2',
        }),
      );
    } else {
      rows.push(
        ledgerTx('old', '2026-01-02T08:00:00.000Z', 2n, { type: 'ADJUSTMENT' }),
      );
    }
    prisma.inventoryTransaction.findMany.mockResolvedValue(rows);
    prisma.catalogItem.findMany.mockResolvedValue([
      { id: 'old', sku: 'OLD', name: 'Old stock' },
    ]);

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2026-01-01',
        to: '2026-01-03',
        groupBy: 'mechanic',
      },
      { mechanicDetail: true },
    );

    expect(report.parts_turnover!.slow_movers).toEqual([
      expect.objectContaining({ sku: 'OLD', last_receipt_date: '2025-09-01' }),
    ]);
  });

  it('treats a transfer from another site as a real receipt', async () => {
    const { service, prisma } = reportService({});
    prisma.inventoryTransaction.findMany.mockResolvedValue([
      ledgerTx('moved', '2025-09-01T08:00:00.000Z', 1n),
      ledgerTx('moved', '2026-01-02T08:00:00.000Z', 2n, {
        type: 'TRANSFER_IN',
        reference_id: 'XFER-1',
      }),
    ]);
    prisma.catalogItem.findMany.mockResolvedValue([
      { id: 'moved', sku: 'MOVED', name: 'Moved' },
    ]);

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2026-01-01',
        to: '2026-01-03',
        groupBy: 'mechanic',
      },
      { mechanicDetail: true },
    );

    expect(report.parts_turnover!.slow_movers).toEqual([]);
  });

  it('builds monthly KPIs and splits clocked time at the month boundary', async () => {
    const { service } = reportService({
      employees: [
        {
          id: 'm1',
          name: 'Mechanic One',
          is_active: true,
          role: 'MECHANIC' as const,
        },
      ],
      schedules: [siteSchedule('m1')],
      closedEntries: [
        {
          employee_id: 'm1',
          started_at: new Date('2026-01-31T22:00:00.000Z'),
          ended_at: new Date('2026-02-01T02:00:00.000Z'),
        },
      ],
      invoices: [
        {
          id: 'invoice-1',
          date: new Date('2026-02-01T09:00:00.000Z'),
          total_net: new Prisma.Decimal('25.00'),
          workshop_order: { id: 'order-1', mechanic_id: null, tasks: [] },
          items: [invoiceItem('1.00', '25.00', '25.00')],
        },
      ],
    });

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2026-01-30',
        to: '2026-02-02',
        groupBy: 'month',
      },
      { mechanicDetail: true },
    );

    expect(report.data).toEqual([
      expect.objectContaining({
        period: '2026-01',
        available_hours: '8.00',
        clocked_hours: '2.00',
        sold_hours: '0.00',
        parts_net_revenue: '0.00',
        fees_net_revenue: '0.00',
        figures_hidden: false,
        net_revenue: '0.00',
        closed_orders: 0,
      }),
      expect.objectContaining({
        period: '2026-02',
        available_hours: '8.00',
        clocked_hours: '2.00',
        sold_hours: '0.00',
        parts_net_revenue: '25.00',
        fees_net_revenue: '0.00',
        figures_hidden: false,
        net_revenue: '25.00',
        closed_orders: 1,
        average_net_revenue_per_order: '25.00',
      }),
    ]);
    expect(report.totals).toMatchObject({
      available_hours: '16.00',
      clocked_hours: '4.00',
      parts_net_revenue: '25.00',
      fees_net_revenue: '0.00',
      figures_hidden: false,
      net_revenue: '25.00',
      closed_orders: 1,
    });
  });

  it('returns null Leistungsgrad and Erlös/Std. under 1 h clocked, in rows, totals and the MCP report (AUT-2592)', async () => {
    const { service } = reportService({
      employees: [
        {
          id: 'm1',
          name: 'Mechanic One',
          is_active: true,
          role: 'MECHANIC' as const,
        },
      ],
      schedules: [siteSchedule('m1')],
      // 08:00 to 08:02 as shown = 0.03 h clocked; the seconds do not count (AUT-4961).
      closedEntries: [
        {
          employee_id: 'm1',
          started_at: new Date('2026-03-02T08:00:50.000Z'),
          ended_at: new Date('2026-03-02T08:02:10.000Z'),
        },
      ],
      openEntries: [],
      invoices: [
        {
          id: 'invoice-1',
          date: new Date('2026-03-02T15:00:00.000Z'),
          total_net: new Prisma.Decimal('340.00'),
          workshop_order: {
            id: 'order-1',
            mechanic_id: 'm1',
            tasks: [
              {
                mechanic_id: 'm1',
                labor_entries: [],
                line_items: [line('LABOR', 'Brake job', '3.40')],
              },
            ],
          },
          items: [
            invoiceItem(
              '3.40',
              '100.00',
              '340.00',
              lineId('LABOR', 'Brake job'),
            ),
          ],
        },
      ],
    });

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2026-03-02',
        to: '2026-03-02',
        groupBy: 'mechanic',
      },
      { mechanicDetail: true },
    );

    expect(report.data[0]).toMatchObject({
      clocked_hours: '0.03',
      sold_hours: '3.40',
      productivity_percent: null,
      revenue_per_clocked_hour: null,
    });
    expect(report.totals).toMatchObject({
      productivity_percent: null,
      revenue_per_clocked_hour: null,
    });
    const mcp = toMcpWorkshopKpiReport(report, 'site-1');
    expect(mcp.productivity_percent).toBeNull();
    expect(mcp.sold_hours).toBe('3.40');
  });

  it('splits invoices across mechanics by labor hours and classifies invoice lines', async () => {
    const { service } = reportService({
      employees: [
        {
          id: 'm1',
          name: 'Mechanic One',
          is_active: true,
          role: 'MECHANIC' as const,
        },
        {
          id: 'm2',
          name: 'Mechanic Two',
          is_active: true,
          role: 'MECHANIC' as const,
        },
        {
          id: 'm3',
          name: 'Other site',
          is_active: true,
          role: 'MECHANIC' as const,
        },
        {
          id: 'm4',
          name: 'Clock only',
          is_active: true,
          role: 'MECHANIC' as const,
        },
        { id: 'm5', name: 'Idle', is_active: true, role: 'MECHANIC' as const },
      ],
      schedules: [
        siteSchedule('m1'),
        siteSchedule('m2'),
        siteSchedule('m3', 'site-2'),
      ],
      closedEntries: [
        {
          employee_id: 'm1',
          started_at: new Date('2026-03-02T08:00:00.000Z'),
          ended_at: new Date('2026-03-02T12:00:00.000Z'),
        },
        // Clipped to one hour inside the range; puts the other-site mechanic on the report.
        {
          employee_id: 'm3',
          started_at: new Date('2026-03-01T22:00:00.000Z'),
          ended_at: new Date('2026-03-02T01:00:00.000Z'),
        },
        // Entirely before the range: no hours, but the mechanic is still listed.
        {
          employee_id: 'm4',
          started_at: new Date('2026-03-01T20:00:00.000Z'),
          ended_at: new Date('2026-03-01T21:00:00.000Z'),
        },
      ],
      openEntries: [openEntry('m2', '2026-03-02T09:00:00.000Z')],
      invoices: [
        {
          id: 'invoice-1',
          date: new Date('2026-03-02T15:00:00.000Z'),
          total_net: new Prisma.Decimal('320.00'),
          workshop_order: {
            id: 'order-1',
            mechanic_id: 'm1',
            tasks: [
              {
                mechanic_id: null,
                labor_entries: [],
                line_items: [
                  line('LABOR', 'Brake job', '3.00'),
                  line('PART', 'Pads', '2.00', 'part-1'),
                  line('PART', 'Mixed', '7.00', 'part-2'),
                ],
              },
              {
                mechanic_id: 'm2',
                labor_entries: [],
                line_items: [
                  line('LABOR', 'Brake job', '1.00'),
                  line('LABOR', 'Mixed', '8.00', 'part-2'),
                ],
              },
              {
                mechanic_id: 'outsider',
                labor_entries: [],
                line_items: [line('LABOR', 'Wash', '5.00')],
              },
            ],
          },
          items: [
            invoiceItem(
              '4.00',
              '50.00',
              '200.00',
              lineId('LABOR', 'Brake job'),
            ),
            invoiceItem(
              '2.00',
              '30.00',
              '60.00',
              lineId('PART', 'Pads', 'part-1'),
            ),
            // Same description and catalog item as a labor line: the link decides, so PART.
            invoiceItem(
              '1.00',
              '10.00',
              '10.00',
              lineId('PART', 'Mixed', 'part-2'),
            ),
            // Typed from a task of a non-employee mechanic: still LABOR.
            invoiceItem('5.00', '10.00', '50.00', lineId('LABOR', 'Wash')),
          ],
        },
        {
          id: 'invoice-2',
          date: new Date('2026-03-02T16:00:00.000Z'),
          total_net: new Prisma.Decimal('20.00'),
          workshop_order: {
            id: 'order-2',
            mechanic_id: null,
            tasks: [
              {
                mechanic_id: 'm1',
                labor_entries: [],
                line_items: [line('PART', 'Clip', '1.00', 'part-3')],
              },
              {
                mechanic_id: 'm2',
                labor_entries: [],
                line_items: [line('PART', 'Clip', '2.00', 'part-3')],
              },
              {
                mechanic_id: null,
                labor_entries: [],
                line_items: [line('LABOR', 'Labor fee', '1.00')],
              },
            ],
          },
          // No labor hours on the order: revenue is shared equally, sold hours are not.
          items: [
            invoiceItem('1.00', '20.00', '20.00', lineId('LABOR', 'Labor fee')),
          ],
        },
        {
          // Unreachable through the query filter; pinned because it still counts in the totals average.
          id: 'invoice-3',
          date: new Date('2026-03-02T17:00:00.000Z'),
          total_net: new Prisma.Decimal('5.00'),
          workshop_order: null,
          items: [],
        },
      ],
    });

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2026-03-02',
        to: '2026-03-02',
        groupBy: 'mechanic',
      },
      { mechanicDetail: true },
    );

    expect(report).toEqual({
      data: [
        {
          key: 'm1',
          period: '2026-03-02–2026-03-02',
          period_start: '2026-03-02',
          period_end: '2026-03-02',
          period_partial: false,
          mechanic_id: 'm1',
          mechanic_name: 'Mechanic One',
          mechanic_inactive: false,
          mechanic_apprentice: false,
          mechanic_productive_percent: 100,
          utilisation_clocked_hours: '4.00',
          available_hours: '8.00',
          attended_hours: '0.00',
          presence_utilisation_percent: null,
          missing_attendance_days: 1,
          clocked_hours: '4.00',
          sold_hours: '2.25',
          labor_net_revenue: '72.50',
          parts_net_revenue: '17.50',
          fees_net_revenue: '0.00',
          figures_hidden: false,
          net_revenue: '90.00',
          utilisation_percent: '50.00',
          productivity_percent: '56.25',
          closed_orders: 2,
          average_net_revenue_per_order: '45.00',
          effective_hourly_rate: '32.22',
          revenue_per_clocked_hour: '18.13',
          open_labor_entry_count: 0,
        },
        {
          key: 'm2',
          period: '2026-03-02–2026-03-02',
          period_start: '2026-03-02',
          period_end: '2026-03-02',
          period_partial: false,
          mechanic_id: 'm2',
          mechanic_name: 'Mechanic Two',
          mechanic_inactive: false,
          mechanic_apprentice: false,
          mechanic_productive_percent: 100,
          utilisation_clocked_hours: '0.00',
          available_hours: '8.00',
          attended_hours: '0.00',
          presence_utilisation_percent: null,
          missing_attendance_days: 1,
          clocked_hours: '0.00',
          sold_hours: '6.75',
          labor_net_revenue: '197.50',
          parts_net_revenue: '52.50',
          fees_net_revenue: '0.00',
          figures_hidden: false,
          net_revenue: '250.00',
          utilisation_percent: '0.00',
          productivity_percent: null,
          closed_orders: 2,
          average_net_revenue_per_order: '125.00',
          effective_hourly_rate: '29.26',
          revenue_per_clocked_hour: null,
          open_labor_entry_count: 1,
        },
        {
          key: 'm3',
          period: '2026-03-02–2026-03-02',
          period_start: '2026-03-02',
          period_end: '2026-03-02',
          period_partial: false,
          mechanic_id: 'm3',
          mechanic_name: 'Other site',
          mechanic_inactive: false,
          mechanic_apprentice: false,
          mechanic_productive_percent: 100,
          utilisation_clocked_hours: '1.00',
          available_hours: '0.00',
          attended_hours: '0.00',
          presence_utilisation_percent: null,
          missing_attendance_days: 0,
          clocked_hours: '1.00',
          sold_hours: '0.00',
          labor_net_revenue: '0.00',
          parts_net_revenue: '0.00',
          fees_net_revenue: '0.00',
          figures_hidden: false,
          net_revenue: '0.00',
          utilisation_percent: null,
          productivity_percent: '0.00',
          closed_orders: 0,
          average_net_revenue_per_order: null,
          effective_hourly_rate: null,
          revenue_per_clocked_hour: '0.00',
          open_labor_entry_count: 0,
        },
        {
          key: 'm4',
          period: '2026-03-02–2026-03-02',
          period_start: '2026-03-02',
          period_end: '2026-03-02',
          period_partial: false,
          mechanic_id: 'm4',
          mechanic_name: 'Clock only',
          mechanic_inactive: false,
          mechanic_apprentice: false,
          mechanic_productive_percent: 100,
          utilisation_clocked_hours: '0.00',
          available_hours: '0.00',
          attended_hours: '0.00',
          presence_utilisation_percent: null,
          missing_attendance_days: 0,
          clocked_hours: '0.00',
          sold_hours: '0.00',
          labor_net_revenue: '0.00',
          parts_net_revenue: '0.00',
          fees_net_revenue: '0.00',
          figures_hidden: false,
          net_revenue: '0.00',
          utilisation_percent: null,
          productivity_percent: null,
          closed_orders: 0,
          average_net_revenue_per_order: null,
          effective_hourly_rate: null,
          revenue_per_clocked_hour: null,
          open_labor_entry_count: 0,
        },
      ],
      meta: {
        from: '2026-03-02',
        to: '2026-03-02',
        effective_to: '2026-03-02',
        effective_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
        timezone: 'UTC',
        groupBy: 'mechanic',
        unassigned_mechanic_count: 2,
        unassigned_mechanics: [
          { id: 'm4', name: 'Clock only' },
          { id: 'm5', name: 'Idle' },
        ],
        unassigned_orders: [],
      },
      totals: {
        key: 'total',
        period: '2026-03-02–2026-03-02',
        period_start: '2026-03-02',
        period_end: '2026-03-02',
        period_partial: false,
        mechanic_id: null,
        mechanic_name: null,
        mechanic_inactive: false,
        mechanic_apprentice: false,
        mechanic_productive_percent: null,
        utilisation_clocked_hours: '5.00',
        available_hours: '16.00',
        attended_hours: '0.00',
        presence_utilisation_percent: null,
        missing_attendance_days: 2,
        clocked_hours: '5.00',
        sold_hours: '10.00',
        labor_net_revenue: '270.00',
        parts_net_revenue: '70.00',
        fees_net_revenue: '0.00',
        figures_hidden: false,
        net_revenue: '345.00',
        utilisation_percent: '31.25',
        productivity_percent: '200.00',
        closed_orders: 2,
        average_net_revenue_per_order: '172.50',
        effective_hourly_rate: '27.00',
        revenue_per_clocked_hour: '54.00',
        open_labor_entry_count: 1,
      },
      parts_turnover: emptyPartsTurnover,
      throughput: expect.objectContaining({ periods: [], longest_orders: [] }),
      unbilled_work: emptyUnbilledWork,
      open_labor_entries: [
        {
          id: 'open-m2',
          period: '2026-03-02–2026-03-02',
          mechanic_id: 'm2',
          mechanic_name: 'Mechanic Two',
          started_at: '2026-03-02T09:00:00.000Z',
          task_title: 'Brake job',
          workshop_order_id: 'order-1',
          order_number: 'WO-1',
        },
      ],
    });
  });

  it('lists mechanics reached only by a task or an open entry and types lines by exact quantity first', async () => {
    const { service } = reportService({
      employees: [
        {
          id: 'm1',
          name: 'Mechanic One',
          is_active: true,
          role: 'MECHANIC' as const,
        },
        {
          id: 't1',
          name: 'Task only',
          is_active: true,
          role: 'MECHANIC' as const,
        },
        {
          id: 'o1',
          name: 'Open only',
          is_active: true,
          role: 'MECHANIC' as const,
        },
      ],
      schedules: [siteSchedule('m1')],
      openEntries: [openEntry('o1', '2026-03-02T09:00:00.000Z')],
      invoices: [
        {
          id: 'invoice-1',
          date: new Date('2026-03-02T15:00:00.000Z'),
          total_net: new Prisma.Decimal('40.00'),
          workshop_order: {
            id: 'order-1',
            mechanic_id: 'm1',
            tasks: [
              {
                mechanic_id: null,
                labor_entries: [],
                line_items: [line('LABOR', 'Mixed', '2.00', 'part-1')],
              },
              // Zero labor hours: the mechanic is listed with a zero share.
              {
                mechanic_id: 't1',
                labor_entries: [],
                line_items: [line('PART', 'Mixed', '3.00', 'part-1')],
              },
            ],
          },
          // Same description and catalog item on a labor and a part line: the link makes it LABOR.
          items: [
            invoiceItem(
              '2.00',
              '20.00',
              '40.00',
              lineId('LABOR', 'Mixed', 'part-1'),
            ),
          ],
        },
      ],
    });

    const report = await service.getReport(
      {
        siteId: 'site-1',
        from: '2026-03-02',
        to: '2026-03-02',
        groupBy: 'mechanic',
      },
      { mechanicDetail: true },
    );

    expect(report.data).toEqual([
      {
        key: 'm1',
        period: '2026-03-02–2026-03-02',
        period_start: '2026-03-02',
        period_end: '2026-03-02',
        period_partial: false,
        mechanic_id: 'm1',
        mechanic_name: 'Mechanic One',
        mechanic_inactive: false,
        mechanic_apprentice: false,
        mechanic_productive_percent: 100,
        utilisation_clocked_hours: '0.00',
        available_hours: '8.00',
        attended_hours: '0.00',
        presence_utilisation_percent: null,
        missing_attendance_days: 1,
        clocked_hours: '0.00',
        sold_hours: '2.00',
        labor_net_revenue: '40.00',
        parts_net_revenue: '0.00',
        fees_net_revenue: '0.00',
        figures_hidden: false,
        net_revenue: '40.00',
        utilisation_percent: '0.00',
        productivity_percent: null,
        closed_orders: 1,
        average_net_revenue_per_order: '40.00',
        effective_hourly_rate: '20.00',
        revenue_per_clocked_hour: null,
        open_labor_entry_count: 0,
      },
      {
        key: 't1',
        period: '2026-03-02–2026-03-02',
        period_start: '2026-03-02',
        period_end: '2026-03-02',
        period_partial: false,
        mechanic_id: 't1',
        mechanic_name: 'Task only',
        mechanic_inactive: false,
        mechanic_apprentice: false,
        mechanic_productive_percent: 100,
        utilisation_clocked_hours: '0.00',
        available_hours: '0.00',
        attended_hours: '0.00',
        presence_utilisation_percent: null,
        missing_attendance_days: 0,
        clocked_hours: '0.00',
        sold_hours: '0.00',
        labor_net_revenue: '0.00',
        parts_net_revenue: '0.00',
        fees_net_revenue: '0.00',
        figures_hidden: false,
        net_revenue: '0.00',
        utilisation_percent: null,
        productivity_percent: null,
        closed_orders: 1,
        average_net_revenue_per_order: '0.00',
        effective_hourly_rate: null,
        revenue_per_clocked_hour: null,
        open_labor_entry_count: 0,
      },
      {
        key: 'o1',
        period: '2026-03-02–2026-03-02',
        period_start: '2026-03-02',
        period_end: '2026-03-02',
        period_partial: false,
        mechanic_id: 'o1',
        mechanic_name: 'Open only',
        mechanic_inactive: false,
        mechanic_apprentice: false,
        mechanic_productive_percent: 100,
        utilisation_clocked_hours: '0.00',
        available_hours: '0.00',
        attended_hours: '0.00',
        presence_utilisation_percent: null,
        missing_attendance_days: 0,
        clocked_hours: '0.00',
        sold_hours: '0.00',
        labor_net_revenue: '0.00',
        parts_net_revenue: '0.00',
        fees_net_revenue: '0.00',
        figures_hidden: false,
        net_revenue: '0.00',
        utilisation_percent: null,
        productivity_percent: null,
        closed_orders: 0,
        average_net_revenue_per_order: null,
        effective_hourly_rate: null,
        revenue_per_clocked_hour: null,
        open_labor_entry_count: 1,
      },
    ]);
    expect(report.meta.unassigned_mechanic_count).toBe(2);
  });

  it.each(['mechanic', 'week', 'month'] as const)(
    'AUT-1970: counts and lists an open entry that started before the range, scoped by tenant and site (%s)',
    async (groupBy) => {
      const { service, prisma } = reportService({
        employees: [
          {
            id: 'm1',
            name: 'Florian',
            is_active: true,
            role: 'MECHANIC' as const,
          },
        ],
        schedules: [siteSchedule('m1')],
        openEntries: [openEntry('m1', '2026-10-01T08:00:00.000Z')],
      });

      const report = await service.getReport(
        {
          siteId: 'site-1',
          from: '2026-11-07',
          to: '2026-12-06',
          groupBy,
        },
        { mechanicDetail: true },
      );

      expect(report.data[0].open_labor_entry_count).toBe(1);
      expect(report.totals.open_labor_entry_count).toBe(1);
      expect(report.open_labor_entries[0].period).toBe(report.data[0].period);
      expect(report.open_labor_entries).toEqual([
        {
          id: 'open-m1',
          period: report.data[0].period,
          mechanic_id: 'm1',
          mechanic_name: 'Florian',
          started_at: '2026-10-01T08:00:00.000Z',
          task_title: 'Brake job',
          workshop_order_id: 'order-1',
          order_number: 'WO-1',
        },
      ]);
      const where = prisma.laborEntry.findMany.mock.calls
        .map(([args]) => args.where)
        .find((w: { ended_at: unknown }) => w.ended_at === null);
      expect(where.started_at).toEqual({ lt: expect.any(Date) });
      expect(where.tenant_id).toBe('tenant-1');
      expect(where.workshop_task.workshop_order).toEqual({
        tenant_id: 'tenant-1',
        site_id: 'site-1',
      });
    },
  );

  describe('invoiced work without a mechanic', () => {
    const unassignedInvoice = {
      id: 'invoice-u',
      date: new Date('2026-03-02T15:00:00.000Z'),
      total_net: new Prisma.Decimal('160.00'),
      workshop_order: {
        id: 'order-u',
        order_number: 'WO-U',
        mechanic_id: null,
        tasks: [
          {
            mechanic_id: null,
            labor_entries: [],
            line_items: [
              line('LABOR', 'Brake job', '2.00'),
              line('PART', 'Pads', '1.00', 'part-1'),
            ],
          },
        ],
      },
      items: [
        invoiceItem('2.00', '50.00', '100.00', lineId('LABOR', 'Brake job')),
        invoiceItem('1.00', '60.00', '60.00', lineId('PART', 'Pads', 'part-1')),
      ],
    };
    const query = {
      siteId: 'site-1',
      from: '2026-03-02',
      to: '2026-03-02',
      groupBy: 'mechanic' as const,
    };

    it('adds an unassigned row so the rows add up to the total', async () => {
      const { service } = reportService({
        employees: [
          {
            id: 'm1',
            name: 'Mechanic One',
            is_active: true,
            role: 'MECHANIC' as const,
          },
        ],
        schedules: [siteSchedule('m1')],
        invoices: [unassignedInvoice],
      });

      const report = await service.getReport(query, { mechanicDetail: true });

      expect(report.data.map((row) => row.key)).toEqual(['m1', 'unassigned']);
      const [mechanic, unassigned] = report.data;
      expect(mechanic).toMatchObject({ sold_hours: '0.00', closed_orders: 0 });
      expect(unassigned).toMatchObject({
        mechanic_id: null,
        mechanic_name: null,
        sold_hours: '2.00',
        labor_net_revenue: '100.00',
        parts_net_revenue: '60.00',
        closed_orders: 1,
      });
      expect(report.totals).toMatchObject({
        sold_hours: '2.00',
        labor_net_revenue: '100.00',
        parts_net_revenue: '60.00',
        closed_orders: 1,
      });
      expect(report.meta.unassigned_orders).toEqual([
        { id: 'order-u', order_number: 'WO-U' },
      ]);
    });

    it('omits the unassigned row when every invoice has a mechanic', async () => {
      const { service } = reportService({
        employees: [
          {
            id: 'm1',
            name: 'Mechanic One',
            is_active: true,
            role: 'MECHANIC' as const,
          },
        ],
        schedules: [siteSchedule('m1')],
        invoices: [
          {
            ...unassignedInvoice,
            workshop_order: {
              ...unassignedInvoice.workshop_order,
              mechanic_id: 'm1',
              tasks: [
                {
                  mechanic_id: 'm1',
                  labor_entries: [],
                  line_items: [line('LABOR', 'Brake job', '2.00')],
                },
              ],
            },
          },
        ],
      });

      const report = await service.getReport(query, { mechanicDetail: true });

      expect(report.data.map((row) => row.key)).toEqual(['m1']);
      expect(report.meta.unassigned_orders).toEqual([]);
    });
  });

  describe('availability stops at today', () => {
    afterEach(() => jest.useRealTimers());

    const oneMechanic = () =>
      serviceForEmployeeSchedules(
        [
          {
            id: 'm1',
            name: 'Mechanic One',
            is_active: true,
            role: 'MECHANIC' as const,
          },
        ],
        [
          {
            employee_id: 'm1',
            site_id: 'site-1',
            effective_from: new Date('2026-01-01T00:00:00.000Z'),
            days: fullWorkWeek,
          },
        ],
      );

    it('counts only days up to today for a month range (mid-month clock)', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-06T08:00:00+01:00') });
      const { service } = oneMechanic();

      const report = await service.getReport(
        {
          siteId: 'site-1',
          from: '2026-12-01',
          to: '2026-12-31',
          groupBy: 'mechanic',
        },
        { mechanicDetail: true },
      );

      // Tue 01.12. - Fri 04.12. = 4 working days x 8h; Sat/Sun and later days add nothing
      expect(report.totals.available_hours).toBe('32.00');
      expect(report.meta.to).toBe('2026-12-31');
      expect(report.meta.effective_to).toBe('2026-12-06');
    });

    const monthReport = async (now: string, from = '2026-12-01') => {
      jest.useFakeTimers({ now: new Date(now) });
      const { service } = oneMechanic();
      return service.getReport(
        { siteId: 'site-1', from, to: '2026-12-31', groupBy: 'mechanic' },
        { mechanicDetail: true },
      );
    };

    it.each([
      [
        'early morning: today adds nothing (= up to yesterday)',
        '2026-12-09T04:30:00Z',
        '48.00',
        '2026-12-09T04:30',
      ],
      [
        'midday: today counts the elapsed part of the workday',
        '2026-12-09T12:00:00Z',
        '52.00',
        '2026-12-09T12:00',
      ],
      [
        'after work end: today counts fully',
        '2026-12-09T18:00:00Z',
        '56.00',
        '2026-12-09T18:00',
      ],
      [
        'start of month: the first day is prorated, not full',
        '2026-12-01T10:00:00Z',
        '2.00',
        '2026-12-01T10:00',
      ],
    ])('%s', async (_name, now, availableHours, effectiveAt) => {
      const report = await monthReport(now);

      // Tue 01.12. - Tue 08.12. = 6 working days x 8h (08:00-16:00); Wed 09.12. is prorated
      expect(report.totals.available_hours).toBe(availableHours);
      expect(report.meta.effective_at).toBe(effectiveAt);
    });

    it('has no availability when the whole range is in the future', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-06T08:00:00+01:00') });
      const { service } = oneMechanic();

      const report = await service.getReport(
        {
          siteId: 'site-1',
          from: '2027-01-01',
          to: '2027-01-31',
          groupBy: 'mechanic',
        },
        { mechanicDetail: true },
      );

      expect(report.totals.available_hours).toBe('0.00');
      expect(report.meta.effective_to).toBe('2026-12-06');
    });
  });
});

// AUT-1967: finalized credit notes reduce revenue, sold hours and orders by credit date.
describe('WorkshopKpiReportsService.getReport credit notes', () => {
  const schedule = {
    employee_id: 'employee-1',
    site_id: 'site-1',
    effective_from: new Date('2026-01-01T00:00:00.000Z'),
    days: fullWorkWeek,
  };
  const invoiceItems = [
    {
      id: 'item-labor',
      ...invoiceItem('3.00', '100.00', '300.00', lineId('LABOR', 'Service')),
    },
    {
      id: 'item-part',
      ...invoiceItem(
        '1.00',
        '50.00',
        '50.00',
        lineId('PART', 'Oil filter', 'part-1'),
      ),
    },
  ];
  const order = {
    id: 'order-1',
    mechanic_id: 'employee-1',
    tasks: [
      {
        mechanic_id: null,
        labor_entries: [],
        line_items: [
          line('LABOR', 'Service', '3.00'),
          line('PART', 'Oil filter', '1.00', 'part-1'),
        ],
      },
    ],
  };
  const invoice = {
    id: 'invoice-1',
    date: new Date('2026-01-03T10:00:00.000Z'),
    total_net: new Prisma.Decimal('350.00'),
    workshop_order: order,
    items: invoiceItems,
  };
  const originalInvoice = {
    id: 'invoice-1',
    total_net: new Prisma.Decimal('350.00'),
    workshop_order: order,
    items: invoiceItems,
  };
  const creditItem = (itemId: string, quantity: string, net: string) => ({
    original_invoice_item_id: itemId,
    quantity: new Prisma.Decimal(quantity),
    snapshot: { net },
  });
  const base = {
    employees: [
      {
        id: 'employee-1',
        name: 'Alex Mechanic',
        is_active: true,
        role: 'MECHANIC' as const,
      },
    ],
    schedules: [schedule],
  };
  const query = {
    siteId: 'site-1',
    from: '2026-01-01',
    to: '2026-01-31',
    groupBy: 'mechanic' as const,
  };

  it('nets a fully credited invoice to zero revenue, hours and orders', async () => {
    const { service } = reportService({
      ...base,
      invoices: [invoice],
      creditNotes: [
        {
          id: 'credit-1',
          date: new Date('2026-01-10T00:00:00.000Z'),
          total_net: new Prisma.Decimal('350.00'),
          original_invoice: originalInvoice,
          items: [
            creditItem('item-labor', '3.00', '300.00'),
            creditItem('item-part', '1.00', '50.00'),
          ],
        },
      ],
    });

    const report = await service.getReport(query, { mechanicDetail: true });

    expect(report.totals).toMatchObject({
      labor_net_revenue: '0.00',
      parts_net_revenue: '0.00',
      fees_net_revenue: '0.00',
      sold_hours: '0.00',
      closed_orders: 0,
      average_net_revenue_per_order: null,
      effective_hourly_rate: null,
      revenue_per_clocked_hour: null,
    });
    expect(report.data[0]).toMatchObject({
      labor_net_revenue: '0.00',
      parts_net_revenue: '0.00',
      fees_net_revenue: '0.00',
      sold_hours: '0.00',
      closed_orders: 0,
    });
  });

  it('counts the hours of a fixed-price line as sold hours (AUT-4352)', async () => {
    const fixedOrder = {
      ...order,
      tasks: [
        {
          ...order.tasks[0],
          line_items: [
            {
              ...line('LABOR', 'Service', '1.00'),
              is_fixed_price: true,
              standard_aw: new Prisma.Decimal('2.50'),
            },
          ],
        },
      ],
    };
    const { service } = reportService({
      ...base,
      invoices: [
        {
          ...invoice,
          total_net: new Prisma.Decimal('49.00'),
          workshop_order: fixedOrder,
          items: [
            {
              id: 'item-labor',
              ...invoiceItem(
                '1.00',
                '49.00',
                '49.00',
                lineId('LABOR', 'Service'),
              ),
            },
          ],
        },
      ],
      creditNotes: [],
    });

    const report = await service.getReport(query, { mechanicDetail: true });

    expect(report.totals).toMatchObject({
      sold_hours: '2.50',
      labor_net_revenue: '49.00',
    });
  });

  it('reduces only labor and sold hours for a partial labor credit', async () => {
    const { service } = reportService({
      ...base,
      invoices: [invoice],
      creditNotes: [
        {
          id: 'credit-1',
          date: new Date('2026-01-10T00:00:00.000Z'),
          total_net: new Prisma.Decimal('100.00'),
          original_invoice: originalInvoice,
          items: [creditItem('item-labor', '1.00', '100.00')],
        },
      ],
    });

    const report = await service.getReport(query, { mechanicDetail: true });

    expect(report.totals).toMatchObject({
      labor_net_revenue: '200.00',
      parts_net_revenue: '50.00',
      fees_net_revenue: '0.00',
      sold_hours: '2.00',
      closed_orders: 1,
      average_net_revenue_per_order: '250.00',
    });
    expect(report.data[0]).toMatchObject({
      labor_net_revenue: '200.00',
      parts_net_revenue: '50.00',
      fees_net_revenue: '0.00',
      sold_hours: '2.00',
      closed_orders: 1,
      average_net_revenue_per_order: '250.00',
    });
  });

  it('books a credit in the period of the credit date for week grouping', async () => {
    const { service } = reportService({
      ...base,
      invoices: [invoice],
      creditNotes: [
        {
          id: 'credit-1',
          date: new Date('2026-01-12T00:00:00.000Z'),
          total_net: new Prisma.Decimal('100.00'),
          original_invoice: originalInvoice,
          items: [creditItem('item-labor', '1.00', '100.00')],
        },
      ],
    });

    const report = await service.getReport(
      { ...query, groupBy: 'week' },
      { mechanicDetail: true },
    );

    const withLabor = report.data.filter(
      (row) => row.labor_net_revenue !== '0.00',
    );
    expect(withLabor.map((row) => row.labor_net_revenue)).toEqual([
      '300.00',
      '-100.00',
    ]);
    expect(report.totals.labor_net_revenue).toBe('200.00');
  });

  it('queries only issued credit notes of the site with tenant scope', async () => {
    const { prisma, service } = reportService(base);

    await service.getReport(query, { mechanicDetail: true });

    expect(prisma.creditNote.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          status: { in: ['FINALIZED', 'REVERSED'] },
          date: {
            gte: new Date('2026-01-01T00:00:00.000Z'),
            lt: new Date('2026-02-01T00:00:00.000Z'),
          },
          original_invoice: {
            is: {
              tenant_id: 'tenant-1',
              site_id: 'site-1',
              workshop_order_id: { not: null },
              workshop_order: {
                is: { tenant_id: 'tenant-1', site_id: 'site-1' },
              },
            },
          },
        },
      }),
    );
  });

  it.each([
    ['winter time', '2026-01-01', '2026-01-31', '2026-02-01'],
    ['summer time', '2026-07-01', '2026-07-31', '2026-08-01'],
  ])(
    'WHEN the range is queried in Vienna %s THEN credit notes are filtered by its first and last calendar day',
    async (_season, from, to, dayAfter) => {
      const { prisma, service } = reportService({
        ...base,
        site: { id: 'site-1', timezone: 'Europe/Vienna' },
      });

      await service.getReport({ ...query, from, to }, { mechanicDetail: true });

      expect(prisma.creditNote.findMany.mock.calls[0][0].where.date).toEqual({
        gte: new Date(`${from}T00:00:00.000Z`),
        lt: new Date(`${dayAfter}T00:00:00.000Z`),
      });
    },
  );

  it('counts no order when a partial credit and a FULL remainder add up to the invoice', async () => {
    const { service } = reportService({
      ...base,
      invoices: [invoice],
      creditNotes: [
        {
          id: 'credit-1',
          date: new Date('2026-01-10T00:00:00.000Z'),
          total_net: new Prisma.Decimal('100.00'),
          original_invoice: originalInvoice,
          items: [creditItem('item-labor', '1.00', '100.00')],
        },
        {
          id: 'credit-2',
          date: new Date('2026-01-11T00:00:00.000Z'),
          total_net: new Prisma.Decimal('250.00'),
          original_invoice: originalInvoice,
          items: [
            creditItem('item-labor', '2.00', '200.00'),
            creditItem('item-part', '1.00', '50.00'),
          ],
        },
      ],
    });

    const report = await service.getReport(query, { mechanicDetail: true });

    expect(report.totals).toMatchObject({
      labor_net_revenue: '0.00',
      parts_net_revenue: '0.00',
      fees_net_revenue: '0.00',
      sold_hours: '0.00',
      closed_orders: 0,
      average_net_revenue_per_order: null,
    });
    expect(report.data[0]).toMatchObject({
      sold_hours: '0.00',
      closed_orders: 0,
      average_net_revenue_per_order: null,
    });
  });

  it('keeps the order in the invoice week and shows no negative orders in the credit week', async () => {
    const { service } = reportService({
      ...base,
      invoices: [invoice],
      creditNotes: [
        {
          id: 'credit-1',
          date: new Date('2026-01-12T00:00:00.000Z'),
          total_net: new Prisma.Decimal('350.00'),
          original_invoice: originalInvoice,
          items: [
            creditItem('item-labor', '3.00', '300.00'),
            creditItem('item-part', '1.00', '50.00'),
          ],
        },
      ],
    });

    const report = await service.getReport(
      { ...query, groupBy: 'week' },
      { mechanicDetail: true },
    );

    const rows = report.data.filter((row) => row.labor_net_revenue !== '0.00');
    expect(rows.map((row) => row.closed_orders)).toEqual([1, 0]);
    expect(rows.map((row) => row.average_net_revenue_per_order)).toEqual([
      '350.00',
      null,
    ]);
    expect(rows.map((row) => row.labor_net_revenue)).toEqual([
      '300.00',
      '-300.00',
    ]);
    expect(report.totals).toMatchObject({
      labor_net_revenue: '0.00',
      closed_orders: 0,
      average_net_revenue_per_order: null,
    });
  });

  it('keeps an order with a second, uncredited invoice in the total count', async () => {
    const secondInvoice = {
      id: 'invoice-2',
      date: new Date('2026-01-04T10:00:00.000Z'),
      total_net: new Prisma.Decimal('20.00'),
      workshop_order: order,
      items: [
        {
          id: 'item-extra',
          ...invoiceItem('1.00', '20.00', '20.00', lineId('LABOR', 'Service')),
        },
      ],
    };
    const { service } = reportService({
      ...base,
      invoices: [invoice, secondInvoice],
      creditNotes: [
        {
          id: 'credit-1',
          date: new Date('2026-01-10T00:00:00.000Z'),
          total_net: new Prisma.Decimal('350.00'),
          original_invoice: originalInvoice,
          items: [
            creditItem('item-labor', '3.00', '300.00'),
            creditItem('item-part', '1.00', '50.00'),
          ],
        },
      ],
    });

    const report = await service.getReport(query, { mechanicDetail: true });

    expect(report.totals.closed_orders).toBe(1);
    expect(report.totals.average_net_revenue_per_order).toBe('20.00');
  });

  it('splits a credit across several mechanics like the invoice and keeps the total consistent', async () => {
    const twoMechanicOrder = {
      id: 'order-1',
      mechanic_id: null,
      tasks: [
        {
          mechanic_id: 'employee-1',
          labor_entries: [],
          line_items: [line('LABOR', 'Service', '2.00')],
        },
        {
          mechanic_id: 'employee-2',
          labor_entries: [],
          line_items: [line('LABOR', 'Service', '1.00')],
        },
      ],
    };
    const items = [
      {
        id: 'item-labor',
        ...invoiceItem('3.00', '100.00', '300.00', lineId('LABOR', 'Service')),
      },
    ];
    const { service } = reportService({
      employees: [
        {
          id: 'employee-1',
          name: 'Alex Mechanic',
          is_active: true,
          role: 'MECHANIC' as const,
        },
        {
          id: 'employee-2',
          name: 'Sam Mechanic',
          is_active: true,
          role: 'MECHANIC' as const,
        },
      ],
      schedules: [schedule, { ...schedule, employee_id: 'employee-2' }],
      invoices: [
        {
          ...invoice,
          total_net: new Prisma.Decimal('300.00'),
          workshop_order: twoMechanicOrder,
          items,
        },
      ],
      creditNotes: [
        {
          id: 'credit-1',
          date: new Date('2026-01-10T00:00:00.000Z'),
          total_net: new Prisma.Decimal('100.00'),
          original_invoice: {
            id: 'invoice-1',
            total_net: new Prisma.Decimal('300.00'),
            workshop_order: twoMechanicOrder,
            items,
          },
          items: [creditItem('item-labor', '1.00', '100.00')],
        },
      ],
    });

    const report = await service.getReport(query, { mechanicDetail: true });

    expect(report.data.map((row) => row.labor_net_revenue)).toEqual([
      '133.33',
      '66.67',
    ]);
    expect(report.data.map((row) => row.sold_hours)).toEqual(['1.33', '0.67']);
    expect(report.totals).toMatchObject({
      labor_net_revenue: '200.00',
      sold_hours: '2.00',
      closed_orders: 1,
    });
  });
});

// AUT-1973: lines are typed by the workshop line they reference (never by text or revenue group),
// fees are their own figure, and an overall discount is spread so the split adds up to the invoice net.
describe('WorkshopKpiReportsService.getReport line classification', () => {
  const query = {
    siteId: 'site-1',
    from: '2026-01-01',
    to: '2026-01-31',
    groupBy: 'week' as const,
  };
  const order = {
    id: 'order-1',
    mechanic_id: null,
    tasks: [
      {
        mechanic_id: null,
        labor_entries: [],
        line_items: [
          line('LABOR', 'Timing belt labor', '3.50'),
          line('PART', 'Timing belt kit', '1.00', 'part-1'),
          line('FEE', 'Coolant G13', '1.00'),
          line('FEE', 'Small material', '1.00'),
        ],
      },
    ],
  };
  const lines = [
    invoiceItem(
      '3.50',
      '100.00',
      '350.00',
      lineId('LABOR', 'Timing belt labor'),
    ),
    invoiceItem(
      '1.00',
      '289.00',
      '289.00',
      lineId('PART', 'Timing belt kit', 'part-1'),
    ),
    invoiceItem('1.00', '24.50', '24.50', lineId('FEE', 'Coolant G13')),
    invoiceItem('1.00', '6.50', '6.50', lineId('FEE', 'Small material')),
  ];
  const invoiceOf = (totalNet: string, items = lines) => ({
    id: 'invoice-1',
    date: new Date('2026-01-10T10:00:00.000Z'),
    total_net: new Prisma.Decimal(totalNet),
    workshop_order: order,
    items,
  });
  const reportFor = (invoices: unknown[], creditNotes: unknown[] = []) =>
    reportService({ invoices, creditNotes }).service.getReport(query, {
      mechanicDetail: true,
    });

  it('books fee lines as their own figure, not as parts', async () => {
    const report = await reportFor([invoiceOf('670.00')]);

    expect(report.totals).toMatchObject({
      labor_net_revenue: '350.00',
      parts_net_revenue: '289.00',
      fees_net_revenue: '31.00',
      sold_hours: '3.50',
    });
  });

  it('books the unlinked shop-supplies surcharge as a fee, not as parts', async () => {
    const report = await reportFor([
      invoiceOf('367.50', [
        invoiceItem(
          '3.50',
          '100.00',
          '350.00',
          lineId('LABOR', 'Timing belt labor'),
        ),
        invoiceItem('1.00', '17.50', '17.50', null, true),
      ]),
    ]);

    expect(report.totals).toMatchObject({
      labor_net_revenue: '350.00',
      parts_net_revenue: '0.00',
      fees_net_revenue: '17.50',
      sold_hours: '3.50',
    });
  });

  it('keeps a renamed labor line with a German revenue group as labor, with its hours', async () => {
    // Description and revenue group are not even selected: only the workshop line link counts.
    const renamed = {
      ...invoiceItem(
        '3.50',
        '100.00',
        '350.00',
        lineId('LABOR', 'Timing belt labor'),
      ),
      description: 'Arbeitslohn Zahnriemen',
      revenue_group_name: 'Arbeitslohn',
    };
    const report = await reportFor([invoiceOf('350.00', [renamed])]);

    expect(report.totals).toMatchObject({
      labor_net_revenue: '350.00',
      parts_net_revenue: '0.00',
      fees_net_revenue: '0.00',
      sold_hours: '3.50',
    });
  });

  it('never types a line by text: an unlinked line named labor counts as parts', async () => {
    const unlinked = {
      ...invoiceItem('2.00', '50.00', '100.00'),
      description: 'Labor',
      revenue_group_name: 'Labor',
    };
    const report = await reportFor([invoiceOf('100.00', [unlinked])]);

    expect(report.totals).toMatchObject({
      labor_net_revenue: '0.00',
      parts_net_revenue: '100.00',
      sold_hours: '0.00',
    });
  });

  it('spreads an overall discount so labor, parts and fees add up to the invoice net', async () => {
    // Lines sum to 670.00; the overall discount of 10% makes the invoice net 603.00.
    const report = await reportFor([invoiceOf('603.00')]);
    const { labor_net_revenue, parts_net_revenue, fees_net_revenue } =
      report.totals;

    expect({ labor_net_revenue, parts_net_revenue, fees_net_revenue }).toEqual({
      labor_net_revenue: '315.00',
      parts_net_revenue: '260.10',
      fees_net_revenue: '27.90',
    });
    expect(
      new Prisma.Decimal(labor_net_revenue as string)
        .plus(parts_net_revenue as string)
        .plus(fees_net_revenue as string)
        .toFixed(2),
    ).toBe('603.00');
    expect(report.totals.sold_hours).toBe('3.50');
  });

  it('classifies and discounts a credit note like its original invoice', async () => {
    const original = invoiceOf('603.00');
    const withIds = original.items.map((item, i) => ({
      id: `item-${i}`,
      ...item,
    }));
    const report = await reportFor(
      [{ ...original, items: withIds }],
      [
        {
          id: 'credit-1',
          date: new Date('2026-01-12T00:00:00.000Z'),
          total_net: new Prisma.Decimal('27.90'),
          original_invoice: { ...original, items: withIds },
          items: [
            {
              original_invoice_item_id: 'item-2',
              quantity: new Prisma.Decimal('1.00'),
              snapshot: { net: '24.50' },
            },
            {
              original_invoice_item_id: 'item-3',
              quantity: new Prisma.Decimal('1.00'),
              snapshot: { net: '6.50' },
            },
          ],
        },
      ],
    );

    expect(report.totals).toMatchObject({
      labor_net_revenue: '315.00',
      parts_net_revenue: '260.10',
      fees_net_revenue: '0.00',
    });
  });
});

describe('WorkshopKpiReportsService.getReport throughput', () => {
  const at = (iso: string) => new Date(iso);
  function order(
    id: string,
    intake: string,
    labor: string[],
    invoice: string | null,
    plate: string | null = 'W-1',
  ) {
    return {
      id,
      order_number: `WO-${id}`,
      createdAt: at('2026-02-01T00:00:00.000Z'),
      check_in: { completed_at: at(intake) },
      vehicle: { plate, make: 'VW', model: 'Golf' },
      tasks: [
        {
          labor_entries: labor.map((ended_at) => ({ ended_at: at(ended_at) })),
        },
      ],
      invoices: invoice ? [{ date: at(invoice) }] : [],
    };
  }
  const query = {
    siteId: 'site-1',
    from: '2026-03-02',
    to: '2026-03-15',
    groupBy: 'week' as const,
  };

  it('averages lead time and ready-to-invoice per week and lists the longest runs', async () => {
    const { prisma, service } = reportService({
      throughputOrders: [
        // 24h lead time, invoiced the same day (invoice date is stored at 12:00 UTC)
        order(
          'a',
          '2026-03-02T08:00:00.000Z',
          ['2026-03-02T10:00:00.000Z', '2026-03-03T08:00:00.000Z'],
          '2026-03-03T12:00:00.000Z',
        ),
        // 48h lead time, not invoiced yet
        order(
          'b',
          '2026-03-03T08:00:00.000Z',
          ['2026-03-05T08:00:00.000Z'],
          null,
          null,
        ),
        // 72h lead time in the following week
        order(
          'c',
          '2026-03-09T08:00:00.000Z',
          ['2026-03-12T08:00:00.000Z'],
          '2026-03-13T12:00:00.000Z',
        ),
        // labor ended outside the range: not counted
        order(
          'd',
          '2026-02-01T08:00:00.000Z',
          ['2026-02-02T08:00:00.000Z'],
          null,
        ),
      ],
    });

    const report = await service.getReport(query, { mechanicDetail: true });

    expect(report.throughput.periods).toEqual([
      {
        period: '2026-W10',
        period_start: '2026-03-02',
        period_end: '2026-03-08',
        period_partial: false,
        completed_orders: 2,
        avg_lead_time_hours: '36.00',
        avg_ready_to_invoice_days: '0.00',
      },
      {
        period: '2026-W11',
        period_start: '2026-03-09',
        period_end: '2026-03-15',
        period_partial: false,
        completed_orders: 1,
        avg_lead_time_hours: '72.00',
        avg_ready_to_invoice_days: '1.00',
      },
    ]);
    expect(report.throughput.totals).toMatchObject({
      completed_orders: 3,
      avg_lead_time_hours: '48.00',
    });
    expect(
      report.throughput.longest_orders.map((row) => [
        row.workshop_order_id,
        row.lead_time_hours,
      ]),
    ).toEqual([
      ['c', '72.00'],
      ['b', '48.00'],
      ['a', '24.00'],
    ]);
    expect(report.throughput.longest_orders[1].vehicle_label).toBe('VW Golf');
    expect(report.throughput.longest_orders[0].vehicle_label).toBe(
      'W-1 · VW Golf',
    );
    expect(prisma.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          site_id: 'site-1',
        }),
      }),
    );
  });

  it('counts a same-day noon invoice as 0 days and leaves out rework after invoicing', async () => {
    const { service } = reportService({
      site: { id: 'site-1', timezone: 'Europe/Vienna' },
      throughputOrders: [
        // ready 15:00 Vienna (14:00Z), invoice date 12:00Z the same day
        order(
          'a',
          '2026-03-02T07:00:00.000Z',
          ['2026-03-02T14:00:00.000Z'],
          '2026-03-02T12:00:00.000Z',
        ),
        // ready 22:30 Vienna on 03-03 (21:30Z), invoice dated the next local day
        order(
          'b',
          '2026-03-03T07:00:00.000Z',
          ['2026-03-03T21:30:00.000Z'],
          '2026-03-04T12:00:00.000Z',
        ),
        // rework: labor booked two days after the invoice date
        order(
          'c',
          '2026-03-02T07:00:00.000Z',
          ['2026-03-06T10:00:00.000Z'],
          '2026-03-04T12:00:00.000Z',
        ),
      ],
    });

    const report = await service.getReport(
      { ...query, groupBy: 'mechanic' },
      { mechanicDetail: true },
    );

    expect(report.throughput.totals).toMatchObject({
      completed_orders: 3,
      avg_ready_to_invoice_days: '0.50',
    });
  });

  it('limits the longest runs to five and shows no throughput without orders', async () => {
    const many = ['1', '2', '3', '4', '5', '6'].map((n) =>
      order(
        n,
        '2026-03-02T00:00:00.000Z',
        [`2026-03-0${n}T12:00:00.000Z`],
        null,
      ),
    );
    const full = await reportService({
      throughputOrders: many,
    }).service.getReport(
      { ...query, groupBy: 'mechanic' },
      { mechanicDetail: true },
    );
    expect(full.throughput.longest_orders).toHaveLength(5);
    expect(full.throughput.periods).toHaveLength(1);

    const empty = await reportService({}).service.getReport(query, {
      mechanicDetail: true,
    });
    expect(empty.throughput).toEqual({
      periods: [],
      totals: {
        period: '2026-03-02–2026-03-15',
        period_start: '2026-03-02',
        period_end: '2026-03-15',
        period_partial: false,
        completed_orders: 0,
        avg_lead_time_hours: null,
        avg_ready_to_invoice_days: null,
      },
      longest_orders: [],
    });
  });
});

// AUT-1984: attended hours from attendance events, order time vs attendance, missing-attendance days.
describe('WorkshopKpiReportsService.getReport attendance', () => {
  afterEach(() => jest.useRealTimers());

  const schedule = {
    employee_id: 'm1',
    site_id: 'site-1',
    effective_from: new Date('2026-01-01T00:00:00.000Z'),
    days: fullWorkWeek,
  };
  const base = {
    employees: [
      {
        id: 'm1',
        name: 'Mechanic One',
        is_active: true,
        role: 'MECHANIC' as const,
      },
    ],
    schedules: [schedule],
  };
  const query = {
    siteId: 'site-1',
    from: '2026-12-07',
    to: '2026-12-11',
    groupBy: 'mechanic' as const,
  };
  const at = (type: string, iso: string) => ({
    employee_id: 'm1',
    type,
    occurred_at: new Date(iso),
  });

  it('sums attended hours without breaks, relates order time to them and counts days without clock-in', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-12T08:00:00Z') });
    const { service, prisma } = reportService({
      ...base,
      attendanceEvents: [
        // Mon 07.12.: 08:00-12:00 + 12:30-16:30 = 8 h, 30 min break excluded
        at('CLOCK_IN', '2026-12-07T08:00:00Z'),
        at('PAUSE', '2026-12-07T12:00:00Z'),
        at('CLOCK_IN', '2026-12-07T12:30:00Z'),
        at('CLOCK_OUT', '2026-12-07T16:30:00Z'),
        // Tue 08.12.: 4 h
        at('CLOCK_IN', '2026-12-08T08:00:00Z'),
        at('CLOCK_OUT', '2026-12-08T12:00:00Z'),
      ],
      closedEntries: [
        {
          employee_id: 'm1',
          started_at: new Date('2026-12-07T08:00:00Z'),
          ended_at: new Date('2026-12-07T14:00:00Z'),
        },
      ],
    });

    const report = await service.getReport(query, { mechanicDetail: true });

    // Wed-Fri have a target but no clock-in and no leave
    expect(report.data[0]).toMatchObject({
      available_hours: '40.00',
      attended_hours: '12.00',
      clocked_hours: '6.00',
      presence_utilisation_percent: '50.00',
      missing_attendance_days: 3,
    });
    expect(report.totals).toMatchObject({
      attended_hours: '12.00',
      presence_utilisation_percent: '50.00',
      missing_attendance_days: 3,
    });
    expect(prisma.attendanceEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          voids_original: false,
          corrections: { none: { voids_original: true } },
        }),
      }),
    );
  });

  it('does not count booked leave, closed holidays or today as missing attendance', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-10T08:00:00Z') });
    const { service } = reportService({
      ...base,
      leaveRequests: [
        {
          employee_id: 'm1',
          start_on: new Date('2026-12-07T00:00:00.000Z'),
          end_on: new Date('2026-12-07T00:00:00.000Z'),
          minutes_charged: 480,
        },
      ],
      holidays: [
        {
          observed_on: new Date('2026-12-08T00:00:00.000Z'),
          repeats_annually: false,
          is_closed: true,
        },
      ],
    });

    const report = await service.getReport(query, { mechanicDetail: true });

    // Mon leave, Tue closed holiday, Thu = today (shift may still start), Fri = future: only Wed counts
    expect(report.totals.missing_attendance_days).toBe(1);
    expect(report.totals.attended_hours).toBe('0.00');
    expect(report.totals.presence_utilisation_percent).toBeNull();
  });

  it('shows no attendance for a range without events (empty state)', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-05T08:00:00Z') });
    const { service } = reportService(base);

    const report = await service.getReport(query, { mechanicDetail: true });

    expect(report.data).toEqual([]);
    expect(report.totals).toMatchObject({
      attended_hours: '0.00',
      missing_attendance_days: 0,
    });
  });

  it('counts only days scheduled at the report site, not clock-ins from days at another site', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-12T08:00:00Z') });
    const { service } = reportService({
      ...base,
      schedules: [
        schedule,
        {
          ...schedule,
          site_id: 'site-2',
          effective_from: new Date('2026-12-09T00:00:00.000Z'),
        },
      ],
      attendanceEvents: [
        at('CLOCK_IN', '2026-12-07T08:00:00Z'),
        at('CLOCK_OUT', '2026-12-07T16:00:00Z'),
        // Wed 09.12. onwards the mechanic works at site-2: these 8 h belong to that site
        at('CLOCK_IN', '2026-12-09T08:00:00Z'),
        at('CLOCK_OUT', '2026-12-09T16:00:00Z'),
      ],
    });

    const report = await service.getReport(query, { mechanicDetail: true });

    // Mon + Tue at site-1: 8 h present, Tue has no clock-in
    expect(report.totals).toMatchObject({
      available_hours: '16.00',
      attended_hours: '8.00',
      missing_attendance_days: 1,
    });
  });

  it('does not count a day with a clock-in but no clock-out as missing', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-12T08:00:00Z') });
    const { service } = reportService({
      ...base,
      attendanceEvents: [
        at('CLOCK_IN', '2026-12-07T08:00:00Z'),
        at('DOCTOR', '2026-12-08T08:00:00Z'),
      ],
    });

    const report = await service.getReport(query, { mechanicDetail: true });

    // Mon: open clock-in, Tue: doctor only (no CLOCK_IN) -> Tue, Wed, Thu, Fri
    expect(report.totals.missing_attendance_days).toBe(4);
  });

  it('hides attendance figures and skips the attendance query without hr.attendance.read (SALES)', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-12T08:00:00Z') });
    const { service, prisma } = reportService({
      ...base,
      role: 'SALES',
      attendanceEvents: [
        at('CLOCK_IN', '2026-12-07T08:00:00Z'),
        at('CLOCK_OUT', '2026-12-07T16:00:00Z'),
      ],
    });

    const report = await service.getReport(
      { ...query, groupBy: 'mechanic' },
      { mechanicDetail: true },
    );

    expect(prisma.attendanceEvent.findMany).not.toHaveBeenCalled();
    for (const row of [...report.data, report.totals]) {
      expect(row).toMatchObject({
        attended_hours: null,
        presence_utilisation_percent: null,
        missing_attendance_days: null,
      });
    }
  });

  describe('3-person rule and per-person switch (AUT-3975)', () => {
    const mechanics = ['m1', 'm2', 'm3'];
    const worked = (id: string, day: string) => ({
      employee_id: id,
      started_at: new Date(`${day}T08:00:00Z`),
      ended_at: new Date(`${day}T12:00:00Z`),
    });
    const fixture = (people: string[], role: string, days: string[]) => ({
      role,
      employees: people.map((id) => ({
        id,
        name: id,
        is_active: true,
        role: 'MECHANIC',
      })),
      schedules: people.map((id) => ({
        employee_id: id,
        site_id: 'site-1',
        effective_from: new Date('2026-01-01T00:00:00.000Z'),
        days: fullWorkWeek,
      })),
      closedEntries: days.flatMap((day) => people.map((id) => worked(id, day))),
    });
    const range = {
      siteId: 'site-1',
      from: '2026-03-02',
      to: '2026-03-13',
      groupBy: 'week' as const,
    };
    const hidden = {
      figures_hidden: true,
      available_hours: null,
      clocked_hours: null,
      sold_hours: null,
      utilisation_percent: null,
      productivity_percent: null,
      labor_net_revenue: null,
      parts_net_revenue: null,
      fees_net_revenue: null,
      effective_hourly_rate: null,
      revenue_per_clocked_hour: null,
      net_revenue: '0.00',
      closed_orders: 0,
    };

    beforeEach(() =>
      jest.useFakeTimers({ now: new Date('2026-04-01T08:00:00Z') }),
    );
    afterEach(() => jest.useRealTimers());

    it('hides the figures of a one-mechanic site from SALES, in rows and totals', async () => {
      const { service } = reportService(
        fixture(['m1'], 'SALES', ['2026-03-02', '2026-03-09']),
      );

      const report = await service.getReport(range, { mechanicDetail: false });

      expect(report.totals).toMatchObject(hidden);
      expect(report.data).toHaveLength(2);
      for (const row of report.data) expect(row).toMatchObject(hidden);
      expect(report.unbilled_work.labor_hours).toBeNull();
    });

    it('shows SALES the figures when three mechanics stand behind them', async () => {
      const { service } = reportService(
        fixture(mechanics, 'SALES', ['2026-03-02', '2026-03-09']),
      );

      const report = await service.getReport(range, { mechanicDetail: false });

      expect(report.totals).toMatchObject({
        figures_hidden: false,
        clocked_hours: '24.00',
      });
    });

    it('hides the total when one week cannot be shown, so it cannot be subtracted', async () => {
      const data = fixture(mechanics, 'SALES', []);
      data.closedEntries = [
        ...mechanics.map((id) => worked(id, '2026-03-02')),
        worked('m1', '2026-03-09'),
      ];
      const { service } = reportService(data);

      const report = await service.getReport(range, { mechanicDetail: false });

      expect(report.data.map((row) => row.figures_hidden)).toEqual([
        false,
        true,
      ]);
      expect(report.totals.clocked_hours).toBeNull();
    });

    const task = (
      type: 'LABOR' | 'PART',
      quantity: string,
      clockedBy: string[],
    ) => ({
      mechanic_id: null,
      labor_entries: clockedBy.map((id) => worked(id, '2026-03-02')),
      line_items: [line(type, type, quantity)],
    });
    /** An invoiced order of 4 h labor, 400.00 net, plus the clocked entries of its tasks. */
    const invoiced = (tasks: Array<ReturnType<typeof task>>) => ({
      closedEntries: tasks.flatMap((entry) => entry.labor_entries),
      invoices: [
        {
          id: 'invoice-1',
          date: new Date('2026-03-03T10:00:00.000Z'),
          total_net: new Prisma.Decimal('400.00'),
          workshop_order: { id: 'order-1', mechanic_id: null, tasks },
          items: [
            invoiceItem('4', '100.00', '400.00', lineId('LABOR', 'LABOR')),
          ],
        },
      ],
    });
    const revenueOnly = {
      ...hidden,
      net_revenue: '400.00',
      closed_orders: 1,
      utilisation_clocked_hours: null,
    };
    const sales = (data: ReportFixture) =>
      reportService(data).service.getReport(range, { mechanicDetail: false });

    it('shows SALES invoiced labor of three mechanics', async () => {
      const report = await sales({
        ...fixture(mechanics, 'SALES', []),
        ...invoiced([task('LABOR', '4', mechanics)]),
      });

      expect(report.totals).toMatchObject({
        figures_hidden: false,
        sold_hours: '4.00',
        labor_net_revenue: '400.00',
      });
    });

    it('does not count people who clocked on a task without labor lines as behind the sold figures', async () => {
      const report = await sales({
        ...fixture(mechanics, 'SALES', []),
        ...invoiced([
          task('LABOR', '4', ['m1']),
          task('PART', '1', ['m2', 'm3']),
        ]),
      });

      expect(report.totals).toMatchObject(revenueOnly);
      expect(report.data[0]).toMatchObject(revenueOnly);
    });

    /** m1 invoices 4 h for 400.00; m2 and m3 each clock on an order with the given labor line. */
    const besideM1 = (quantity: string, net: string) => {
      const base = invoiced([task('LABOR', '4', ['m1'])]);
      const others = ['m2', 'm3'].map((id) => {
        const tasks = [task('LABOR', quantity, [id])];
        return {
          entries: tasks[0].labor_entries,
          invoice: {
            id: `invoice-${id}`,
            date: new Date('2026-03-03T10:00:00.000Z'),
            total_net: new Prisma.Decimal(net),
            workshop_order: { id: `order-${id}`, mechanic_id: null, tasks },
            items: [invoiceItem('1', net, net, lineId('LABOR', 'LABOR'))].map(
              (item) => ({
                ...item,
                quantity: new Prisma.Decimal(quantity),
              }),
            ),
          },
        };
      });
      return {
        closedEntries: [
          ...base.closedEntries,
          ...others.flatMap((other) => other.entries),
        ],
        invoices: [...base.invoices, ...others.map((other) => other.invoice)],
      };
    };

    it.each([
      ['a free operation (hours, no revenue)', '0.5', '0.00', '400.00'],
      [
        'a fixed price without hours (revenue, no hours)',
        '0',
        '50.00',
        '500.00',
      ],
    ])(
      'hides the figures when two of three mechanics only have %s',
      async (_name, quantity, net, total) => {
        const report = await sales({
          ...fixture(mechanics, 'SALES', []),
          ...besideM1(quantity, net),
        });

        expect(report.totals).toMatchObject({
          ...revenueOnly,
          net_revenue: total,
          closed_orders: 3,
        });
      },
    );

    it.each([
      ['one mechanic and two without productive share', ['m1'], ['a1', 'a2']],
      ['three mechanics and one without productive share', mechanics, ['a1']],
    ])('hides the clocked figures of %s', async (_name, productive, others) => {
      const data = fixture(mechanics, 'SALES', []);
      const report = await sales({
        ...data,
        employees: [
          ...data.employees,
          ...others.map((id) => ({
            id,
            name: id,
            is_active: true,
            role: 'ADMIN' as const,
          })),
        ],
        ...invoiced([task('LABOR', '4', [...productive, ...others])]),
      });

      expect(report.totals).toMatchObject(revenueOnly);
    });

    it('hides the figures from the owner while the evaluation is off and returns no mechanic rows', async () => {
      const { service, prisma } = reportService(
        fixture(['m1'], 'OWNER', ['2026-03-02']),
      );
      prisma.tenant.findFirst.mockResolvedValue({
        person_report_enabled_at: null,
      });

      const report = await service.getReport(
        { ...range, groupBy: 'mechanic' },
        { mechanicDetail: true },
      );

      expect(report.data).toEqual([]);
      expect(report.open_labor_entries).toEqual([]);
      expect(report.totals.figures_hidden).toBe(true);
      expect(prisma.tenant.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'tenant-1' } }),
      );
    });

    it('hides the figures without a signed-in user (scheduled weekly report)', async () => {
      const data = fixture(['m1'], 'ADMIN', ['2026-03-02']);
      const { service } = reportService({ ...data, role: null });

      const report = await service.getReport(range, { mechanicDetail: true });

      expect(report.totals.figures_hidden).toBe(true);
    });
  });

  describe('without per-mechanic detail (AUT-1988)', () => {
    it('keeps the totals but returns no mechanic rows, names or running entries', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-12T08:00:00Z') });
      const detailed = await reportService(base).service.getReport(
        { ...query, groupBy: 'mechanic' },
        { mechanicDetail: true },
      );
      const summary = await reportService(base).service.getReport(
        { ...query, groupBy: 'mechanic' },
        { mechanicDetail: false },
      );

      expect(detailed.data.length).toBeGreaterThan(0);
      expect(summary.data).toEqual([]);
      expect(summary.totals).toEqual(detailed.totals);
      expect(summary.meta.unassigned_mechanics).toEqual([]);
      expect(summary.open_labor_entries).toEqual([]);
      expect(JSON.stringify(summary)).not.toContain('mechanic_name":"');
    });

    it('keeps period rows for week and month grouping', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-12T08:00:00Z') });
      const report = await reportService(base).service.getReport(
        { ...query, groupBy: 'week' },
        { mechanicDetail: false },
      );

      expect(report.data.length).toBeGreaterThan(0);
      expect(report.data.every((row) => row.mechanic_name === null)).toBe(true);
    });
  });
});

describe('WorkshopKpiReportsService.getReport split by clocked time (AUT-3942)', () => {
  const query = {
    siteId: 'site-1',
    from: '2026-01-01',
    to: '2026-01-31',
    groupBy: 'mechanic' as const,
  };
  const employees = [
    { id: 'florian', name: 'Florian', is_active: true },
    { id: 'lukas', name: 'Lukas', is_active: true },
    { id: 'stefan', name: 'Stefan', is_active: true },
    { id: 'anna', name: 'Anna', is_active: true, role: 'APPRENTICE' as const },
  ];
  const clocked = (employeeId: string, hours: number) => ({
    employee_id: employeeId,
    started_at: new Date('2026-01-05T08:00:00.000Z'),
    ended_at: new Date(Date.parse('2026-01-05T08:00:00.000Z') + hours * 3.6e6),
  });

  /** One invoiced 4 h labor task assigned to Lukas, with the given clocked entries. */
  function billedTask(
    entries: Array<ReturnType<typeof clocked>>,
    net = '400.00',
    creditedNet?: string,
  ) {
    const order = {
      id: 'order-1',
      mechanic_id: 'lukas',
      tasks: [
        {
          mechanic_id: null,
          labor_entries: entries,
          line_items: [line('LABOR', 'Service', '4.00')],
        },
      ],
    };
    const items = [
      {
        id: 'item-labor',
        ...invoiceItem('4.00', '100.00', net, lineId('LABOR', 'Service')),
      },
    ];
    const invoice = {
      id: 'invoice-1',
      date: new Date('2026-01-06T10:00:00.000Z'),
      total_net: new Prisma.Decimal(net),
      workshop_order: order,
      items,
    };
    const creditNotes = creditedNet
      ? [
          {
            id: 'credit-1',
            date: new Date('2026-01-10T00:00:00.000Z'),
            total_net: new Prisma.Decimal(creditedNet),
            original_invoice: {
              id: 'invoice-1',
              total_net: invoice.total_net,
              workshop_order: order,
              items,
            },
            items: [
              {
                original_invoice_item_id: 'item-labor',
                quantity: new Prisma.Decimal('4.00')
                  .mul(creditedNet)
                  .dividedBy(net),
                snapshot: { net: creditedNet },
              },
            ],
          },
        ]
      : [];
    return reportService({
      employees,
      closedEntries: entries,
      invoices: [invoice],
      creditNotes,
    });
  }

  async function rows(
    fixture: ReturnType<typeof billedTask>,
  ): Promise<Record<string, Array<string | null>>> {
    const report = await fixture.service.getReport(query, {
      mechanicDetail: true,
    });
    return Object.fromEntries(
      report.data.map((row) => [
        row.mechanic_id,
        [row.sold_hours, row.labor_net_revenue, row.productivity_percent],
      ]),
    );
  }

  it('WHEN Florian clocks 3 h and Lukas 1 h THEN 3.00 h and 1.00 h are invoiced, 100 % each', async () => {
    await expect(
      rows(billedTask([clocked('florian', 3), clocked('lukas', 1)])),
    ).resolves.toEqual({
      florian: ['3.00', '300.00', '100.00'],
      lukas: ['1.00', '100.00', '100.00'],
    });
  });

  it('WHEN only a borrowed mechanic clocks THEN hours and revenue follow him, not the assignee', async () => {
    await expect(rows(billedTask([clocked('stefan', 4)]))).resolves.toEqual({
      stefan: ['4.00', '400.00', '100.00'],
    });
  });

  it('WHEN nobody clocked THEN the assigned mechanic keeps hours and revenue', async () => {
    await expect(rows(billedTask([]))).resolves.toEqual({
      lukas: ['4.00', '400.00', null],
    });
  });

  it('WHEN only an apprentice clocked THEN hours follow the clocked time, not the assignee (AUT-3943)', async () => {
    const result = await rows(billedTask([clocked('anna', 2)]));
    expect(result).toEqual({ anna: ['4.00', '400.00', '200.00'] });
  });

  it('WHEN a clocked entry has no employee of the report THEN the assignment applies', async () => {
    const result = await rows(billedTask([clocked('office', 2)]));
    expect(result).toEqual({ lukas: ['4.00', '400.00', null] });
  });

  it('WHEN a clocked entry is corrected later THEN the next report splits again', async () => {
    const entries = [clocked('florian', 3), clocked('lukas', 1)];
    const fixture = billedTask(entries);
    await rows(fixture);

    entries[0].ended_at = clocked('florian', 1).ended_at;

    await expect(rows(fixture)).resolves.toMatchObject({
      florian: ['2.00', '200.00', '200.00'],
      lukas: ['2.00', '200.00', '200.00'],
    });
  });

  it.each([
    ['without a credit note', undefined, '100.00'],
    ['after a partial credit note', '50.00', '50.00'],
    ['after a full credit note', '100.00', '0.00'],
  ])(
    'WHEN three equal shares do not divide THEN the order sum stays exact to the cent %s',
    async (_label, credited, expected) => {
      const result = await rows(
        billedTask(
          [clocked('florian', 1), clocked('lukas', 1), clocked('stefan', 1)],
          '100.00',
          credited,
        ),
      );
      let cents = 0;
      for (const [, revenue] of Object.values(result)) {
        cents += Math.round(Number(revenue) * 100);
      }
      expect((cents / 100).toFixed(2)).toBe(expected);
    },
  );

  it('loads clocked entries of the invoiced tasks within the tenant only', async () => {
    const fixture = billedTask([]);
    await rows(fixture);
    for (const delegate of [
      fixture.prisma.invoice,
      fixture.prisma.creditNote,
    ]) {
      expect(JSON.stringify(delegate.findMany.mock.calls[0])).toContain(
        '"labor_entries":{"where":{"tenant_id":"tenant-1"',
      );
    }
  });

  /** Fixed 200.00 fee on a task without labor lines, assigned to Lukas. */
  function billedFee(entries: Array<ReturnType<typeof clocked>>) {
    return reportService({
      employees,
      closedEntries: entries,
      invoices: [
        {
          id: 'invoice-1',
          date: new Date('2026-01-06T10:00:00.000Z'),
          total_net: new Prisma.Decimal('200.00'),
          workshop_order: {
            id: 'order-1',
            mechanic_id: 'lukas',
            tasks: [
              {
                mechanic_id: 'lukas',
                labor_entries: entries,
                line_items: [line('FEE', 'Flat rate', '1.00')],
              },
            ],
          },
          items: [
            invoiceItem('1.00', '200.00', '200.00', lineId('FEE', 'Flat rate')),
          ],
        },
      ],
    });
  }

  async function feeRows(fixture: ReturnType<typeof billedFee>) {
    const report = await fixture.service.getReport(query, {
      mechanicDetail: true,
    });
    return report.data
      .filter((row) => row.closed_orders > 0)
      .map((row) => [row.mechanic_id, row.fees_net_revenue, row.sold_hours]);
  }

  it('WHEN an order has no labor lines THEN revenue follows clocked time and no hours are sold', async () => {
    await expect(
      feeRows(billedFee([clocked('lukas', 3), clocked('florian', 1)])),
    ).resolves.toEqual([
      ['florian', '50.00', '0.00'],
      ['lukas', '150.00', '0.00'],
    ]);
  });

  it('WHEN an order has no labor lines and nobody clocked THEN the assignee gets the revenue', async () => {
    await expect(feeRows(billedFee([]))).resolves.toEqual([
      ['lukas', '200.00', '0.00'],
    ]);
  });
});

describe('AUT-3940: split invoices count the order hours once', () => {
  type Part = {
    quantity: string;
    unitPrice: string;
    month: string;
    /** Credit note that takes back the invoice line in this month. */
    creditedIn?: string;
    /** Hours the credit note takes back; the whole line when omitted. */
    creditedQuantity?: string;
    draft?: boolean;
  };

  /** One goodwill labor line of `hours` h, billed on one invoice per part. */
  function splitFixture(
    hours: string,
    parts: Part[],
    share: string | null = '50',
  ) {
    const order = {
      id: 'order-1',
      order_number: 'A-1',
      mechanic_id: 'employee-1',
      tasks: [
        {
          mechanic_id: null,
          cost_bearer: 'GOODWILL',
          labor_entries: [],
          line_items: [
            {
              ...line('LABOR', 'work', hours),
              customer_share_pct: share && new Prisma.Decimal(share),
            },
          ],
        },
      ],
    };
    const items = parts.map((part, index) => {
      const net = new Prisma.Decimal(part.quantity).mul(part.unitPrice);
      return {
        ...invoiceItem(
          part.quantity,
          part.unitPrice,
          net.toFixed(2),
          lineId('LABOR', 'work'),
        ),
        id: `item-${index}`,
        net,
        part,
      };
    });
    const invoices = items.map((item, index) => ({
      id: `invoice-${index}`,
      date: new Date(`${item.part.month}-10T10:00:00.000Z`),
      total_net: item.net,
      workshop_order: order,
      items: [item],
    }));
    const creditNotes = items.flatMap((item, index) => {
      if (!item.part.creditedIn) return [];
      const quantity = new Prisma.Decimal(
        item.part.creditedQuantity ?? item.part.quantity,
      );
      const net = quantity.mul(item.part.unitPrice);
      return [
        {
          id: `credit-${index}`,
          date: new Date(`${item.part.creditedIn}-20T00:00:00.000Z`),
          total_net: net,
          original_invoice: { ...invoices[index] },
          items: [
            {
              original_invoice_item_id: item.id,
              quantity,
              snapshot: { net: net.toFixed(2) },
            },
          ],
        },
      ];
    });
    const { prisma, service } = reportService({
      employees: [{ id: 'employee-1', name: 'Alex', is_active: true }],
      closedEntries: [
        {
          employee_id: 'employee-1',
          started_at: new Date('2026-01-12T08:00:00.000Z'),
          ended_at: new Date(
            Date.parse('2026-01-12T08:00:00.000Z') + Number(hours) * 3_600_000,
          ),
        },
      ],
      invoices: invoices.filter((_, index) => !parts[index].draft),
      creditNotes,
    });
    const siblings = items.map((item, index) => ({
      ...item,
      invoice: {
        status: item.part.draft ? 'DRAFT' : 'ISSUED',
        total_net: item.net,
        items: [item],
      },
      credit_note_items: creditNotes
        .filter((credit) => credit.id === `credit-${index}`)
        .map((credit) => ({ ...credit.items[0], credit_note: credit })),
    }));
    const invoiceItemModel = {
      findMany: jest.fn().mockResolvedValue(siblings),
    };
    Object.assign(prisma, { invoiceItem: invoiceItemModel });
    return { service, invoiceItemModel };
  }

  const report = (
    service: WorkshopKpiReportsService,
    groupBy: 'mechanic' | 'month' = 'mechanic',
  ) =>
    service.getReport(
      { siteId: 'site-1', from: '2026-01-01', to: '2026-03-31', groupBy },
      { mechanicDetail: true },
    );

  const halves = (first: Partial<Part> = {}, second: Partial<Part> = {}) => [
    { quantity: '2', unitPrice: '50.00', month: '2026-01', ...first },
    { quantity: '2', unitPrice: '50.00', month: '2026-01', ...second },
  ];

  it('WHEN 2 h with a 50 % customer share are invoiced THEN 2.00 h, 100 % and 100.00 per hour', async () => {
    const { service, invoiceItemModel } = splitFixture('2', halves());

    const result = await report(service);

    const expected = {
      sold_hours: '2.00',
      productivity_percent: '100.00',
      effective_hourly_rate: '100.00',
      labor_net_revenue: '200.00',
    };
    expect(result.data[0]).toMatchObject(expected);
    expect(result.totals).toMatchObject(expected);
    expect(invoiceItemModel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          invoice: {
            is: expect.objectContaining({ tenant_id: 'tenant-1' }),
          },
        }),
      }),
    );
  });

  it('WHEN 3 h x 99.99 with a 33 % share are booked as quantity 1 THEN 3.00 h, 100 % and 99.99 per hour', async () => {
    const { service } = splitFixture('3', [
      { quantity: '1', unitPrice: '98.99', month: '2026-01' },
      { quantity: '1', unitPrice: '200.98', month: '2026-01' },
    ]);

    const result = await report(service);

    expect(result.totals).toMatchObject({
      sold_hours: '3.00',
      productivity_percent: '100.00',
      effective_hourly_rate: '99.99',
    });
  });

  it('WHEN the two invoices fall into different months THEN the months add up to the order time', async () => {
    const { service } = splitFixture('2', halves({}, { month: '2026-02' }));

    const result = await report(service, 'month');

    expect(result.data.map((row) => row.sold_hours)).toEqual([
      '1.00',
      '1.00',
      '0.00',
    ]);
    expect(result.totals.sold_hours).toBe('2.00');
  });

  it('WHEN one of the two invoices is credited THEN the order time stays', async () => {
    const { service } = splitFixture(
      '2',
      halves({ creditedIn: '2026-03' }, {}),
    );

    const result = await report(service, 'month');

    expect(result.totals.sold_hours).toBe('2.00');
  });

  it('WHEN both invoices are credited THEN no hours remain', async () => {
    const { service } = splitFixture(
      '2',
      halves({ creditedIn: '2026-02' }, { creditedIn: '2026-03' }),
    );

    const result = await report(service, 'month');

    expect(result.data.map((row) => row.sold_hours)).toEqual([
      '2.00',
      '0.00',
      '-2.00',
    ]);
    expect(result.totals.sold_hours).toBe('0.00');
  });

  it('WHEN the second invoice is still a draft THEN only the share of the first is sold', async () => {
    const { service, invoiceItemModel } = splitFixture(
      '2',
      halves({}, { draft: true }),
    );

    const result = await report(service);

    expect(result.totals).toMatchObject({
      sold_hours: '1.00',
      effective_hourly_rate: '100.00',
    });
    expect(invoiceItemModel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          invoice: {
            is: {
              tenant_id: 'tenant-1',
              status: { in: ['DRAFT', 'FINALIZED', 'ISSUED', 'PAID'] },
            },
          },
        }),
      }),
    );
  });

  it('WHEN the draft is issued in the next month THEN the first month stays unchanged', async () => {
    const january = async (second: Partial<Part>) => {
      const { service } = splitFixture('2', halves({}, second));
      return (await report(service, 'month')).data[0];
    };

    const before = await january({ draft: true });
    const after = await january({ month: '2026-02' });

    expect(before.sold_hours).toBe('1.00');
    expect(after.sold_hours).toBe(before.sold_hours);
  });

  it.each([null, '0', '100'])(
    'WHEN a goodwill line with customer share %s is partly credited THEN the hours go down',
    async (share) => {
      const { service } = splitFixture(
        '3',
        [
          {
            quantity: '3',
            unitPrice: '100.00',
            month: '2026-01',
            creditedIn: '2026-02',
            creditedQuantity: '1',
          },
        ],
        share,
      );

      const result = await report(service);

      expect(result.totals).toMatchObject({
        sold_hours: '2.00',
        labor_net_revenue: '200.00',
        effective_hourly_rate: '100.00',
      });
    },
  );

  it('WHEN both invoices of a split line are only partly credited THEN the order hours stay', async () => {
    const partly = { creditedIn: '2026-02', creditedQuantity: '1' };
    const { service } = splitFixture('2', halves(partly, partly));

    const result = await report(service);

    expect(result.totals).toMatchObject({
      sold_hours: '2.00',
      labor_net_revenue: '100.00',
    });
  });
});
