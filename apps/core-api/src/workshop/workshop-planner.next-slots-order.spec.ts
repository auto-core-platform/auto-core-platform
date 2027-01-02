import { Test, TestingModule } from '@nestjs/testing';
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
const ORDER_ID = '00000000-0000-0000-0000-0000000000c1';

const settings = {
  timezone: 'Europe/Vienna',
  slot_minutes: 30,
  holiday_country_iso: 'AT',
  holiday_subdivision_code: null,
  openingHours: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    is_closed: weekday > 5,
    open_time: '07:30',
    close_time: '17:00',
  })),
};

describe('WorkshopPlannerService.findNextSlots for an order (AUT-4239)', () => {
  let service: WorkshopPlannerService;
  const findFirst = jest.fn();

  beforeEach(async () => {
    jest.useFakeTimers({ now: new Date('2027-01-05T06:00:00.000Z') });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkshopPlannerService,
        workshopPrismaProvider,
        workshopTenantProvider,
        workshopSiteProvider,
        {
          provide: WorkshopSettingsService,
          useValue: {
            getSettingsForSite: jest.fn().mockResolvedValue(settings),
          },
        },
        { provide: WorkshopCapacityService, useValue: {} },
      ],
    }).compile();
    service = module.get(WorkshopPlannerService);
    resetWorkshopMocks();
    mockTenantContext.getTenantId.mockResolvedValue(TENANT_ID);
    mockSiteContext.getSiteId.mockResolvedValue('site-1');
    mockPrisma.bay.findMany.mockResolvedValue([
      { id: 'bay-1', name: 'Bay 1', sort_order: 0, is_active: true },
    ]);
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([]);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([]);
    mockPrisma.workshopBookingRequest.findMany.mockResolvedValue([]);
    mockPrisma.workshopAppointmentType.findMany.mockResolvedValue([]);
    mockPrisma.leaveRequest.findMany.mockResolvedValue([]);
    mockPrisma.employee.findMany.mockResolvedValue([]);
    mockPrisma.tyreSet.findMany.mockResolvedValue([]);
    mockPrisma.tyreMeasurement.groupBy.mockResolvedValue([]);
    mockPrisma.tyreMeasurement.findMany.mockResolvedValue([]);
    findFirst.mockReset().mockResolvedValue(null);
    Object.assign(mockPrisma, { workshopDistanceContract: { findFirst } });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const search = (query: { orderId?: string; fromDate?: string } = {}) =>
    service.findNextSlots({ durationMinutes: 60, limit: 1, ...query });

  it('starts after the withdrawal period of the order and names that day', async () => {
    findFirst.mockResolvedValue({
      // Local midnight of Tuesday 19 January in Vienna.
      withdrawal_ends_at: new Date('2027-01-18T23:00:00.000Z'),
    });

    const result = await search({ orderId: ORDER_ID });

    expect(result.earliestStartDate).toBe('2027-01-19');
    expect(result.slots[0].startAt).toBe('2027-01-19T06:30:00.000Z');
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: TENANT_ID,
          workshop_order_id: ORDER_ID,
          workshop_order: { site_id: 'site-1' },
        }),
      }),
    );
  });

  it('keeps a later requested day and names no earliest day', async () => {
    findFirst.mockResolvedValue({
      withdrawal_ends_at: new Date('2027-01-18T23:00:00.000Z'),
    });

    const result = await search({
      orderId: ORDER_ID,
      fromDate: '2027-01-25',
    });

    expect(result).not.toHaveProperty('earliestStartDate');
    expect(result.slots[0].startAt).toBe('2027-01-25T06:30:00.000Z');
  });

  it('is unchanged for an order that nothing holds back', async () => {
    const result = await search({ orderId: ORDER_ID });

    expect(result).not.toHaveProperty('earliestStartDate');
    expect(result.slots[0].startAt).toBe('2027-01-05T06:30:00.000Z');
  });

  it('does not look for a contract without an order', async () => {
    const result = await search();

    expect(findFirst).not.toHaveBeenCalled();
    expect(result.slots[0].startAt).toBe('2027-01-05T06:30:00.000Z');
  });
});
