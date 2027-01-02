import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { LeaveRequestStatus, WorkshopOrderStatus } from '@prisma/client';
import { WorkshopCapacityService } from './workshop-capacity.service.js';
import { WorkshopPlannerService } from './workshop-planner.service.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';
import {
  mockPrisma,
  mockSiteContext,
  mockTenantContext,
  resetWorkshopMocks,
  workshopPrismaProvider,
  workshopSiteProvider,
  workshopTenantProvider,
} from './workshop.spec.support.js';

const TENANT_ID = '00000000-0000-0000-0000-000000000001';

const settings = {
  id: 'ws-1',
  tenant_id: TENANT_ID,
  timezone: 'Europe/Vienna',
  slot_minutes: 30,
  holiday_country_iso: 'AT',
  holiday_subdivision_code: null,
  openingHours: [
    { weekday: 1, is_closed: false, open_time: '07:30', close_time: '17:00' },
    { weekday: 2, is_closed: false, open_time: '07:30', close_time: '17:00' },
    { weekday: 3, is_closed: false, open_time: '07:30', close_time: '17:00' },
    { weekday: 4, is_closed: false, open_time: '07:30', close_time: '17:00' },
    { weekday: 5, is_closed: false, open_time: '07:30', close_time: '17:00' },
    { weekday: 6, is_closed: false, open_time: '08:00', close_time: '12:00' },
    { weekday: 7, is_closed: true, open_time: '07:30', close_time: '17:00' },
  ],
};

describe('WorkshopPlannerService', () => {
  let service: WorkshopPlannerService;
  const settingsService = {
    getSettingsForSite: vi.fn(),
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkshopPlannerService,
        workshopPrismaProvider,
        workshopTenantProvider,
        workshopSiteProvider,
        { provide: WorkshopSettingsService, useValue: settingsService },
        {
          provide: WorkshopCapacityService,
          useValue: {
            getCapacityWeek: vi.fn().mockResolvedValue({ mechanics: [] }),
          },
        },
      ],
    }).compile();

    service = module.get(WorkshopPlannerService);
    resetWorkshopMocks();
    mockTenantContext.getTenantId.mockResolvedValue(TENANT_ID);
    settingsService.getSettingsForSite.mockResolvedValue(settings);
    mockPrisma.bay.findMany.mockResolvedValue([
      { id: 'bay-1', name: 'Bay 1', sort_order: 0, is_active: true },
    ]);
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([]);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([]);
    mockPrisma.workshopAppointmentType.findMany.mockResolvedValue([]);
    mockPrisma.workshopBookingRequest.findMany.mockResolvedValue([]);
    mockPrisma.leaveRequest.findMany.mockResolvedValue([]);
    mockPrisma.employee.findMany.mockResolvedValue([]);
    mockPrisma.tyreSet.findMany.mockResolvedValue([]);
    mockPrisma.tyreMeasurement.groupBy.mockResolvedValue([]);
    mockPrisma.tyreMeasurement.findMany.mockResolvedValue([]);
  });

  it('lists slots for the explicit tenant and site without reading the request context', async () => {
    const explicitTenant = '00000000-0000-0000-0000-0000000000aa';
    const explicitSite = '00000000-0000-0000-0000-0000000000bb';
    mockTenantContext.getTenantId.mockRejectedValue(new Error('implicit'));
    mockSiteContext.getSiteId.mockRejectedValue(new Error('implicit'));
    // Past slots are filtered, so the clock must sit before the queried day.
    vi.useFakeTimers({
      now: new Date('2026-12-13T10:00:00.000Z'),
      toNotFake: [
        'setTimeout',
        'setInterval',
        'setImmediate',
        'clearTimeout',
        'clearInterval',
        'clearImmediate',
        'nextTick',
        'queueMicrotask',
        'performance',
        'hrtime',
      ],
    });

    const result = await service.listAvailableSlots({
      tenantId: explicitTenant,
      siteId: explicitSite,
      from: '2026-12-14T00:00:00.000Z',
      to: '2026-12-15T00:00:00.000Z',
      durationMinutes: 60,
    });

    expect(result.slots.length).toBeGreaterThan(0);
    expect(mockTenantContext.getTenantId).not.toHaveBeenCalled();
    expect(mockSiteContext.getSiteId).not.toHaveBeenCalled();
    expect(settingsService.getSettingsForSite).toHaveBeenCalledWith(
      explicitTenant,
      explicitSite,
    );
    expect(mockPrisma.bay.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: explicitTenant,
          site_id: explicitSite,
        }),
      }),
    );
    expect(mockPrisma.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: explicitTenant,
          site_id: explicitSite,
        }),
      }),
    );
  });

  it('rejects a planner window wider than 8 days', async () => {
    await expect(
      service.getPlanner({
        from: '2026-08-01T00:00:00.000Z',
        to: '2026-08-10T00:00:00.000Z',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('returns overlapping booked mechanic leave and scopes the leave query', async () => {
    mockPrisma.leaveRequest.findMany.mockResolvedValue([
      {
        id: 'leave-1',
        employee_id: 'employee-1',
        start_on: new Date('2026-08-24T00:00:00.000Z'),
        end_on: new Date('2026-08-26T00:00:00.000Z'),
        employee: { id: 'employee-1', name: 'Ada Lovelace' },
      },
      {
        id: 'leave-2',
        employee_id: 'employee-2',
        start_on: new Date('2026-08-25T00:00:00.000Z'),
        end_on: new Date('2026-08-27T00:00:00.000Z'),
        employee: { id: 'employee-2', name: 'Grace Hopper' },
      },
    ]);

    const result = await service.getPlanner({
      from: '2026-08-24T00:00:00.000Z',
      to: '2026-08-26T22:00:00.000Z',
    });

    expect(result).toEqual(
      expect.objectContaining({
        employeesAway: [
          {
            employeeId: 'employee-1',
            name: 'Ada Lovelace',
            startOn: '2026-08-24',
            endOn: '2026-08-26',
            leaveId: 'leave-1',
            dayPart: 'FULL',
          },
          {
            employeeId: 'employee-2',
            name: 'Grace Hopper',
            startOn: '2026-08-25',
            endOn: '2026-08-27',
            leaveId: 'leave-2',
            dayPart: 'FULL',
          },
        ],
      }),
    );
    expect(mockPrisma.bay.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: TENANT_ID,
          site_id: 'site-1',
        }),
      }),
    );
    expect(mockPrisma.workshopHoliday.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: TENANT_ID, site_id: 'site-1' },
      }),
    );
    expect(mockPrisma.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: TENANT_ID,
          site_id: 'site-1',
        }),
      }),
    );
    expect(mockPrisma.leaveRequest.findMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.leaveRequest.findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: TENANT_ID,
        status: LeaveRequestStatus.BOOKED,
        start_on: { lte: new Date('2026-08-26T00:00:00.000Z') },
        end_on: { gte: new Date('2026-08-24T00:00:00.000Z') },
      },
      select: {
        id: true,
        employee_id: true,
        start_on: true,
        end_on: true,
        day_part: true,
        employee: { select: { id: true, name: true } },
      },
      orderBy: [{ start_on: 'asc' }, { employee_id: 'asc' }],
    });
  });

  it('preserves UTC-midnight leave dates in negative-offset timezones', async () => {
    settingsService.getSettingsForSite.mockResolvedValue({
      ...settings,
      timezone: 'America/Los_Angeles',
    });
    mockPrisma.leaveRequest.findMany.mockResolvedValue([
      {
        id: 'leave-negative-offset',
        employee_id: 'employee-1',
        start_on: new Date('2026-08-24T00:00:00.000Z'),
        end_on: new Date('2026-08-26T00:00:00.000Z'),
        employee: { id: 'employee-1', name: 'Ada Lovelace' },
      },
    ]);

    const result = await service.getPlanner({
      from: '2026-08-24T00:00:00.000Z',
      to: '2026-08-26T22:00:00.000Z',
    });

    expect(result.employeesAway).toEqual([
      {
        employeeId: 'employee-1',
        name: 'Ada Lovelace',
        startOn: '2026-08-24',
        endOn: '2026-08-26',
        leaveId: 'leave-negative-offset',
        dayPart: 'FULL',
      },
    ]);
  });

  it('queries only booked leave so cancelled leave is excluded', async () => {
    const result = await service.getPlanner({
      from: '2026-08-24T00:00:00.000Z',
      to: '2026-08-26T22:00:00.000Z',
    });

    expect(result).toEqual(expect.objectContaining({ employeesAway: [] }));
    expect(mockPrisma.leaveRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: LeaveRequestStatus.BOOKED,
        }),
      }),
    );
  });

  it('AUT-2072: returns active orders without a bay as unassigned, scoped to tenant and site', async () => {
    mockPrisma.workshopOrder.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'wo-9',
          order_number: 'WO-2026-0009',
          status: WorkshopOrderStatus.INTAKE,
          bay_id: null,
          mechanic_id: 'e-1',
          mechanic: { name: 'Lukas Hofer' },
          scheduled_start_at: new Date('2026-12-06T11:00:00.000Z'),
          scheduled_end_at: new Date('2026-12-06T13:00:00.000Z'),
          customer: null,
          vehicle: {
            id: 'v-1',
            make: 'VW',
            model: 'Golf',
            year: 2019,
            plate: 'W-1',
          },
        },
      ]);

    mockPrisma.workshopOrder.count.mockResolvedValue(45);

    const result = await service.getPlanner({
      from: '2026-12-06T00:00:00.000Z',
      to: '2026-12-07T00:00:00.000Z',
    });

    expect(result.unassignedTotal).toBe(45);
    expect(mockPrisma.workshopOrder.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ take: 20 }),
    );
    expect(mockPrisma.workshopOrder.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        tenant_id: TENANT_ID,
        site_id: expect.any(String),
        bay_id: null,
      }),
    });
    expect(result.bookings).toEqual([]);
    expect(result.unassignedOrders).toEqual([
      expect.objectContaining({
        orderId: 'wo-9',
        mechanicName: 'Lukas Hofer',
        scheduledStartAt: '2026-12-06T11:00:00.000Z',
      }),
    ]);
    expect(mockPrisma.workshopOrder.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: TENANT_ID,
          site_id: expect.any(String),
          bay_id: null,
        }),
      }),
    );
  });

  describe('service adviser filter (AUT-4906)', () => {
    const order = (id: string, advisorId: string | null) => ({
      id,
      order_number: id,
      status: WorkshopOrderStatus.SCHEDULED,
      bay_id: 'bay-1',
      mechanic_id: null,
      mechanic: null,
      service_advisor_id: advisorId,
      scheduled_start_at: new Date('2026-10-26T08:00:00.000Z'),
      scheduled_end_at: new Date('2026-10-26T09:00:00.000Z'),
      customer: null,
      vehicle: {
        id: 'v-1',
        make: 'Toyota',
        model: 'Corolla',
        year: 2020,
        plate: 'W-1',
      },
    });
    const load = (serviceAdvisorIds?: string) => {
      mockPrisma.workshopOrder.findMany
        .mockResolvedValueOnce([
          order('wo-eva', 'e-1'),
          order('wo-other', 'e-2'),
          order('wo-nobody', null),
        ])
        .mockResolvedValueOnce([]);
      return service.getPlanner({
        from: '2026-10-26T00:00:00.000Z',
        to: '2026-10-27T00:00:00.000Z',
        serviceAdvisorIds,
      });
    };

    it('keeps every booking, names the matching ones and narrows the unassigned orders', async () => {
      const result = await load('e-1,none');

      expect(result.bookings).toHaveLength(3);
      expect(result.serviceAdvisorOrderIds).toEqual(['wo-eva', 'wo-nobody']);
      expect(mockPrisma.workshopOrder.count).toHaveBeenCalledWith({
        where: expect.objectContaining({
          bay_id: null,
          AND: [
            {
              OR: [
                { service_advisor_id: { in: ['e-1'] } },
                { service_advisor_id: null },
              ],
            },
          ],
        }),
      });
    });

    it('matches nothing for "me" without an employee', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue({ role: 'ADMIN' });

      const result = await load('me');

      expect(result.serviceAdvisorOrderIds).toEqual([]);
      expect(mockPrisma.workshopOrder.count).toHaveBeenCalledWith({
        where: expect.objectContaining({ AND: [{ id: { in: [] } }] }),
      });
    });

    it('answers no list without the filter', async () => {
      expect(await load()).not.toHaveProperty('serviceAdvisorOrderIds');
    });
  });

  it('AUT-4145: the day list gets every dated order without a bay, beyond the limit of 20', async () => {
    const orders = Array.from({ length: 25 }, (_, index) => ({
      id: `wo-${index}`,
      order_number: `WO-${index}`,
      status: WorkshopOrderStatus.SCHEDULED,
      bay_id: null,
      mechanic_id: null,
      mechanic: null,
      scheduled_start_at: new Date('2026-12-06T11:00:00.000Z'),
      scheduled_end_at: new Date('2026-12-06T13:00:00.000Z'),
      customer: null,
      vehicle: null,
    }));
    mockPrisma.workshopOrder.findMany
      .mockResolvedValueOnce([])
      .mockImplementationOnce(({ take }: { take?: number }) =>
        Promise.resolve(orders.slice(0, take)),
      );

    const result = await service.getPlanner({
      from: '2026-12-06T00:00:00.000Z',
      to: '2026-12-07T00:00:00.000Z',
      allDatedUnassigned: 'true',
    });

    expect(result.unassignedOrders).toHaveLength(25);
  });

  it('AUT-2072: skips the unassigned query when one bay is requested', async () => {
    const result = await service.getPlanner({
      from: '2026-12-06T00:00:00.000Z',
      to: '2026-12-07T00:00:00.000Z',
      bayId: '00000000-0000-0000-0000-0000000000b1',
    });

    expect(result.unassignedOrders).toEqual([]);
    expect(result.unassignedTotal).toBe(0);
    expect(mockPrisma.workshopOrder.findMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.workshopOrder.count).not.toHaveBeenCalled();
  });

  it('AUT-2136: keeps a deactivated bay with scheduled orders as its own inactive row', async () => {
    mockPrisma.bay.findMany
      .mockResolvedValueOnce([
        { id: 'bay-1', name: 'Bay 1', sort_order: 0, is_active: true },
      ])
      .mockResolvedValueOnce([
        { id: 'bay-2', name: 'Bay 2', sort_order: 1, is_active: false },
      ]);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      {
        id: 'wo-1',
        order_number: 'WO-2026-0001',
        status: WorkshopOrderStatus.SCHEDULED,
        bay_id: 'bay-2',
        mechanic_id: null,
        mechanic: null,
        scheduled_start_at: new Date('2026-10-26T08:00:00.000Z'),
        scheduled_end_at: new Date('2026-10-26T09:00:00.000Z'),
        customer: {
          id: 'c-1',
          first_name: 'Ada',
          last_name: 'Lovelace',
          company_name: null,
          type: 'PRIVATE',
        },
        vehicle: {
          id: 'v-1',
          make: 'Toyota',
          model: 'Corolla',
          year: 2020,
          plate: 'W-1',
        },
      },
    ]);

    const result = await service.getPlanner({
      from: '2026-10-26T00:00:00.000Z',
      to: '2026-10-27T00:00:00.000Z',
    });

    expect(result.bays.map((bay) => [bay.id, bay.isActive])).toEqual([
      ['bay-1', true],
      ['bay-2', false],
    ]);
    expect(mockPrisma.bay.findMany).toHaveBeenLastCalledWith({
      where: {
        tenant_id: TENANT_ID,
        site_id: expect.any(String),
        id: { in: ['bay-2'] },
      },
    });
    expect(result.bookings).toEqual([
      expect.objectContaining({ orderId: 'wo-1', bayId: 'bay-2' }),
    ]);
  });

  it('names the bay kind an order needs, from the tasks its appointment type created (AUT-4141)', async () => {
    mockPrisma.workshopAppointmentType.findMany.mockResolvedValue([
      {
        name: 'Achsvermessung',
        seed_key: null,
        required_bay_kind: 'ALIGNMENT',
      },
    ]);
    const order = (id: string, bayId: string, title: string) => ({
      id,
      order_number: id,
      status: WorkshopOrderStatus.SCHEDULED,
      bay_id: bayId,
      mechanic_id: null,
      mechanic: null,
      customer: null,
      vehicle: {
        id: 'v-1',
        make: 'VW',
        model: 'Golf',
        year: 2020,
        plate: null,
      },
      scheduled_start_at: new Date('2026-10-26T08:00:00.000Z'),
      scheduled_end_at: new Date('2026-10-26T09:00:00.000Z'),
      tasks: [{ title, mechanic_id: null, mechanic: null, line_items: [] }],
    });
    mockPrisma.workshopOrder.findMany
      .mockResolvedValueOnce([
        order('wo-align', 'bay-1', 'achsvermessung '),
        order('wo-other', 'bay-1', 'Ölwechsel'),
      ])
      .mockResolvedValueOnce([]);

    const result = await service.getPlanner({
      from: '2026-10-26T00:00:00.000Z',
      to: '2026-10-27T00:00:00.000Z',
    });

    const requirement = { kind: 'ALIGNMENT', typeName: 'Achsvermessung' };
    expect(result.bookings[0]?.bayRequirement).toEqual(requirement);
    expect(result.bookings[1]).not.toHaveProperty('bayRequirement');
    expect(mockPrisma.workshopAppointmentType.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: TENANT_ID,
          is_active: true,
          required_bay_kind: { not: null },
        },
      }),
    );
  });

  it('returns a closed holiday overlay and scheduled bookings', async () => {
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([
      {
        name: 'Nationalfeiertag',
        observed_on: new Date('2026-10-26T00:00:00.000Z'),
        repeats_annually: false,
        is_closed: true,
        open_time: null,
        close_time: null,
      },
    ]);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      {
        id: 'wo-1',
        order_number: 'WO-2026-0001',
        status: WorkshopOrderStatus.SCHEDULED,
        bay_id: 'bay-1',
        mechanic_id: null,
        mechanic: null,
        scheduled_start_at: new Date('2026-10-26T08:00:00.000Z'),
        scheduled_end_at: new Date('2026-10-26T09:00:00.000Z'),
        customer: {
          id: 'c-1',
          first_name: 'Ada',
          last_name: 'Lovelace',
          company_name: null,
          type: 'PRIVATE',
        },
        vehicle: {
          id: 'v-1',
          make: 'Toyota',
          model: 'Corolla',
          year: 2020,
          plate: 'W-1',
        },
      },
    ]);

    const result = await service.getPlanner({
      from: '2026-10-26T00:00:00.000Z',
      to: '2026-10-27T00:00:00.000Z',
    });

    expect(result.holidays).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          date: '2026-10-26',
          name: 'Nationalfeiertag',
          isClosed: true,
        }),
      ]),
    );
    expect(result.bookings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          orderId: 'wo-1',
          occupancyKind: 'BOOKING',
          bayId: 'bay-1',
        }),
      ]),
    );
    expect(result.bays[0]).toEqual(
      expect.objectContaining({ id: 'bay-1', name: 'Bay 1' }),
    );
  });

  it('synthesizes unscheduled on-floor occupancy for today', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-21T10:00:00.000Z'));

    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      {
        id: 'wo-floor',
        order_number: 'WO-2026-0002',
        status: WorkshopOrderStatus.INTAKE,
        bay_id: 'bay-1',
        mechanic_id: null,
        mechanic: null,
        scheduled_start_at: null,
        scheduled_end_at: null,
        customer: null,
        vehicle: {
          id: 'v-2',
          make: 'VW',
          model: 'Golf',
          year: 2019,
          plate: 'W-2',
        },
      },
    ]);

    const result = await service.getPlanner({
      from: '2026-08-21T00:00:00.000Z',
      to: '2026-08-22T00:00:00.000Z',
    });

    expect(result.bookings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          orderId: 'wo-floor',
          occupancyKind: 'UNSCHEDULED_ON_FLOOR',
          bayId: 'bay-1',
        }),
      ]),
    );
    expect(result.bookings[0]?.scheduledStartAt).toBeTruthy();
    expect(result.bookings[0]?.scheduledEndAt).toBeTruthy();
    vi.useRealTimers();
  });

  describe('stored tyre sets', () => {
    const order = {
      id: 'wo-1',
      order_number: 'WO-2026-0074',
      status: WorkshopOrderStatus.SCHEDULED,
      bay_id: 'bay-1',
      mechanic_id: null,
      mechanic: null,
      scheduled_start_at: new Date('2026-12-01T08:00:00.000Z'),
      scheduled_end_at: new Date('2026-12-01T09:00:00.000Z'),
      customer: null,
      vehicle: {
        id: 'v-1',
        make: 'VW',
        model: 'Golf',
        year: 2020,
        plate: 'W-1',
      },
    };
    const range = {
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-02T00:00:00.000Z',
    };

    beforeEach(() => {
      mockPrisma.workshopOrder.findMany.mockResolvedValue([
        order,
        { ...order, id: 'wo-2', order_number: 'WO-2026-0075' },
      ]);
      mockPrisma.tyreSet.findMany.mockResolvedValue([
        {
          id: 'ts-1',
          vehicle_id: 'v-1',
          label: 'Winter',
          season: 'WINTER',
          bin_label: 'A3',
          location: { code: 'R01' },
        },
      ]);
      mockPrisma.tyreMeasurement.groupBy.mockResolvedValue([
        { tyre_set_id: 'ts-1', _max: { measured_at: new Date('2026-11-01') } },
      ]);
      mockPrisma.tyreMeasurement.findMany.mockResolvedValue([
        {
          tyre_set_id: 'ts-1',
          wheels: [
            { evaluation: { status: 'GOOD' } },
            { evaluation: { status: 'URGENT' } },
          ],
        },
      ]);
    });

    it('adds stored sets with one batched tyre-set query', async () => {
      const result = await service.getPlanner(range);

      expect(mockPrisma.tyreSet.findMany).toHaveBeenCalledTimes(1);
      expect(mockPrisma.tyreSet.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: TENANT_ID,
            site_id: 'site-1',
            status: 'IN_STORAGE',
            vehicle_id: { in: ['v-1'] },
          },
        }),
      );
      const expected = [
        {
          id: 'ts-1',
          label: 'Winter',
          season: 'WINTER',
          locationCode: 'R01',
          binLabel: 'A3',
          worstStatus: 'URGENT',
        },
      ];
      expect(result.bookings.map((b) => b.tyreSets)).toEqual([
        expected,
        expected,
      ]);
    });

    it('omits tyreSets and skips the query without tyre.set.read', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValueOnce({
        userId: 'u-2',
        tenantId: TENANT_ID,
        role: 'ACCOUNTING',
      });

      const result = await service.getPlanner(range);

      expect(mockPrisma.tyreSet.findMany).not.toHaveBeenCalled();
      expect(result.bookings).toHaveLength(2);
      expect(result.bookings[0]).not.toHaveProperty('tyreSets');
    });

    it('leaves the booking unchanged when the vehicle has no stored set', async () => {
      mockPrisma.tyreSet.findMany.mockResolvedValue([]);

      const result = await service.getPlanner(range);

      expect(result.bookings[0]).not.toHaveProperty('tyreSets');
    });
  });
  describe('online requests (AUT-1895)', () => {
    const range = {
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-02T00:00:00.000Z',
    };
    const hold = {
      id: 'req-1',
      customer_name: 'Klaus Kombi',
      bay_id: 'bay-1',
      scheduled_start_at: new Date('2026-12-01T08:00:00.000Z'),
      scheduled_end_at: new Date('2026-12-01T10:00:00.000Z'),
    };

    it.each(['SALES', 'ADMIN'])(
      'returns the held request with its customer name for %s',
      async (role) => {
        mockPrisma.workshopBookingRequest.findMany.mockResolvedValue([hold]);
        mockTenantContext.getAuthenticatedUser.mockReturnValueOnce({
          userId: 'u-1',
          tenantId: TENANT_ID,
          role,
        });

        const result = await service.getPlanner(range);

        expect(result.onlineRequests).toEqual([
          {
            requestId: 'req-1',
            bayId: 'bay-1',
            customerName: 'Klaus Kombi',
            start: '2026-12-01T08:00:00.000Z',
            end: '2026-12-01T10:00:00.000Z',
          },
        ]);
      },
    );

    it('asks only for unexpired, still open holds of this tenant and site (AUT-3812)', async () => {
      mockPrisma.workshopBookingRequest.findMany.mockResolvedValue([]);
      mockSiteContext.getSiteId.mockResolvedValueOnce('site-1');
      mockTenantContext.getAuthenticatedUser.mockReturnValueOnce({
        userId: 'u-1',
        tenantId: TENANT_ID,
        role: 'ADMIN',
      });

      await service.getPlanner(range);

      // Accepted, rejected and expired requests leave HELD or pass hold_expires_at.
      expect(mockPrisma.workshopBookingRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: TENANT_ID,
            site_id: 'site-1',
            status: 'HELD',
            hold_expires_at: { gt: expect.any(Date) },
          }),
        }),
      );
    });

    it('returns no online requests and skips the query without online_booking.request.read', async () => {
      mockPrisma.workshopBookingRequest.findMany.mockResolvedValue([hold]);
      mockTenantContext.getAuthenticatedUser.mockReturnValueOnce({
        userId: 'u-2',
        tenantId: TENANT_ID,
        role: 'DEMO',
      });

      const result = await service.getPlanner(range);

      expect(result.onlineRequests).toEqual([]);
      expect(mockPrisma.workshopBookingRequest.findMany).not.toHaveBeenCalled();
    });
  });

  describe('findNextSlots', () => {
    const SITE_ID = 'site-1';

    beforeEach(() => {
      vi.useFakeTimers({ now: new Date('2026-12-08T06:00:00.000Z') });
      mockSiteContext.getSiteId.mockResolvedValue(SITE_ID);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('proposes distinct earliest slots with the bay name for the active site', async () => {
      const result = await service.findNextSlots({ durationMinutes: 180 });

      expect(result.timezone).toBe('Europe/Vienna');
      expect(result.durationMinutes).toBe(180);
      expect(result.slots).toHaveLength(5);
      expect(result.slots[0]).toEqual({
        bayId: 'bay-1',
        bayName: 'Bay 1',
        startAt: '2026-12-08T06:30:00.000Z',
        endAt: '2026-12-08T09:30:00.000Z',
      });
      expect(result.slots[1].startAt).toBe('2026-12-08T09:30:00.000Z');
      // Not capped: the reschedule dialog keeps every distinct time of a day.
      expect(result.slots[2].startAt.slice(0, 10)).toBe('2026-12-08');
      expect(result.hasMore).toBe(true);
      for (const query of [
        mockPrisma.bay.findMany,
        mockPrisma.workshopOrder.findMany,
      ]) {
        for (const [args] of query.mock.calls) {
          expect(args.where).toMatchObject({
            tenant_id: TENANT_ID,
            site_id: SITE_ID,
          });
        }
      }
      expect(settingsService.getSettingsForSite).toHaveBeenCalledWith(
        TENANT_ID,
        SITE_ID,
      );
    });

    it('puts the third proposal on the next day with at most two per day', async () => {
      const result = await service.findNextSlots({
        durationMinutes: 180,
        maxPerDay: 2,
      });

      expect(result.slots.map((slot) => slot.startAt.slice(0, 10))).toEqual([
        '2026-12-08',
        '2026-12-08',
        '2026-12-09',
        '2026-12-09',
        '2026-12-10',
      ]);
    });

    it('skips a booked bay window and never returns slots in the past', async () => {
      vi.setSystemTime(new Date('2026-12-08T07:10:00.000Z'));
      mockPrisma.workshopOrder.findMany.mockResolvedValue([
        {
          id: 'order-1',
          order_number: 'WO-1',
          status: WorkshopOrderStatus.SCHEDULED,
          bay_id: 'bay-1',
          mechanic_id: null,
          scheduled_start_at: new Date('2026-12-08T08:00:00.000Z'),
          scheduled_end_at: new Date('2026-12-08T11:00:00.000Z'),
          vehicle: { id: 'v-1', make: 'VW', model: 'Golf', year: 2020 },
        },
      ]);

      const result = await service.findNextSlots({
        durationMinutes: 120,
        fromDate: '2026-12-08',
        limit: 1,
      });

      expect(result.slots).toHaveLength(1);
      expect(
        new Date(result.slots[0].startAt).getTime(),
      ).toBeGreaterThanOrEqual(new Date('2026-12-08T11:00:00.000Z').getTime());
    });

    it('starts today when fromDate lies in the past', async () => {
      const result = await service.findNextSlots({
        durationMinutes: 60,
        fromDate: '2026-10-01',
        limit: 1,
      });

      expect(result.slots).toHaveLength(1);
      expect(result.slots[0].startAt).toBe('2026-12-08T06:30:00.000Z');
    });

    it('returns an empty list when the site has no bays', async () => {
      mockPrisma.bay.findMany.mockResolvedValue([]);

      await expect(
        service.findNextSlots({ durationMinutes: 60 }),
      ).resolves.toEqual({
        timezone: 'Europe/Vienna',
        durationMinutes: 60,
        workdayMinutes: expect.any(Number) as number,
        slots: [],
        hasMore: false,
      });
    });

    it('reports the workday length and offers no single-day slot for longer work', async () => {
      const result = await service.findNextSlots({ durationMinutes: 720 });

      expect(result.durationMinutes).toBeGreaterThan(result.workdayMinutes);
      expect(result.slots).toEqual([]);
    });

    it('proposes windows over several days for longer work when asked', async () => {
      const result = await service.findNextSlots({
        durationMinutes: 720,
        multiDay: 'true',
        limit: 1,
      });

      const [slot] = result.slots;
      expect(slot.endAt.slice(0, 10) > slot.startAt.slice(0, 10)).toBe(true);
      expect(slot.bayName).toBe('Bay 1');
    });

    it('rejects an unknown bay in the multi-day search', async () => {
      mockPrisma.bay.findMany.mockResolvedValue([]);

      await expect(
        service.findNextSlots({
          durationMinutes: 720,
          multiDay: 'true',
          bayId: 'bay-9',
        }),
      ).rejects.toThrow('Bay bay-9 not found');
    });

    it('returns only the wanted weekday and time of day, after the given start', async () => {
      const result = await service.findNextSlots({
        durationMinutes: 120,
        weekdays: '3',
        timeOfDay: 'morning',
        after: '2026-12-09T23:00:00.000Z',
      });

      // 09.12.2026 is a Wednesday, so the next one is 16.12.
      expect(result.slots[0].startAt.slice(0, 10)).toBe('2026-12-16');
    });

    it('keeps the wished time of day and weekday for multi-day windows', async () => {
      const result = await service.findNextSlots({
        durationMinutes: 720,
        multiDay: 'true',
        weekdays: '3',
        timeOfDay: 'afternoon',
        limit: 1,
      });

      // 09.12.2026 is a Wednesday; 12:00 in Vienna is 11:00 UTC.
      expect(result.slots[0].startAt).toBe('2026-12-09T11:00:00.000Z');
      expect(result.hasMore).toBe(true);
    });

    it('rejects an impossible fromDate', async () => {
      await expect(
        service.findNextSlots({ durationMinutes: 60, fromDate: '2026-02-31' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
