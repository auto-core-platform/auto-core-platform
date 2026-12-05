import { NotFoundException } from '@nestjs/common';
import { ONLINE_BOOKING_NOT_FOUND } from './online-booking.constants.js';
import { roundUpToSlotGrid } from '../workshop/workshop-planner.slot-data.js';
import { PublicOnlineBookingService } from './public-online-booking.service.js';

const TENANT_ID = '00000000-0000-4000-8000-000000000001';
const SITE_ID = '00000000-0000-4000-8000-0000000000a9';
const TYPE_ID = '00000000-0000-4000-8000-0000000000b1';
const QUERY = {
  appointmentTypeId: TYPE_ID,
  from: '2026-12-14T00:00:00.000Z',
  to: '2026-12-15T00:00:00.000Z',
};

describe('PublicOnlineBookingService', () => {
  const lookup = { findBySlug: jest.fn() };
  const tenantContext = { setPublicOnlineBookingTenant: jest.fn() };
  const prisma = { workshopAppointmentType: { findFirst: jest.fn() } };
  const settings = { getSettingsForSite: jest.fn() };
  const planner = { listAvailableSlots: jest.fn() };
  let service: PublicOnlineBookingService;

  beforeEach(() => {
    jest.resetAllMocks();
    lookup.findBySlug.mockResolvedValue({
      tenantId: TENANT_ID,
      siteId: SITE_ID,
      onlineBookingEnabled: true,
    });
    prisma.workshopAppointmentType.findFirst.mockResolvedValue({
      id: TYPE_ID,
      name: 'Inspection',
      default_duration_minutes: 45,
    });
    settings.getSettingsForSite.mockResolvedValue({ slot_minutes: 30 });
    planner.listAvailableSlots.mockResolvedValue({
      timezone: 'Europe/Vienna',
      slots: [
        {
          bayId: 'bay-2',
          startAt: new Date('2026-12-14T09:00:00.000Z'),
          endAt: new Date('2026-12-14T10:00:00.000Z'),
        },
        {
          bayId: 'bay-1',
          startAt: new Date('2026-12-14T08:00:00.000Z'),
          endAt: new Date('2026-12-14T09:00:00.000Z'),
        },
        {
          bayId: 'bay-1',
          startAt: new Date('2026-12-14T09:00:00.000Z'),
          endAt: new Date('2026-12-14T10:00:00.000Z'),
        },
      ],
    });
    service = new PublicOnlineBookingService(
      lookup as never,
      tenantContext as never,
      prisma as never,
      settings as never,
      planner as never,
    );
  });

  it('passes the resolved tenant and site explicitly and returns deduplicated times only', async () => {
    const result = await service.listSlots('my-shop', QUERY);

    expect(planner.listAvailableSlots).toHaveBeenCalledWith({
      tenantId: TENANT_ID,
      siteId: SITE_ID,
      from: QUERY.from,
      to: QUERY.to,
      durationMinutes: 60,
    });
    expect(tenantContext.setPublicOnlineBookingTenant).toHaveBeenCalledWith(
      TENANT_ID,
    );
    expect(result).toEqual({
      timezone: 'Europe/Vienna',
      appointmentType: { id: TYPE_ID, name: 'Inspection', durationMinutes: 60 },
      slots: [
        {
          startAt: '2026-12-14T08:00:00.000Z',
          endAt: '2026-12-14T09:00:00.000Z',
        },
        {
          startAt: '2026-12-14T09:00:00.000Z',
          endAt: '2026-12-14T10:00:00.000Z',
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('bay');
  });

  it.each([
    ['an unknown slug', null],
    [
      'a disabled flag',
      { tenantId: TENANT_ID, siteId: SITE_ID, onlineBookingEnabled: false },
    ],
  ])('answers the generic 404 for %s', async (_label, site) => {
    lookup.findBySlug.mockResolvedValue(site);
    const error = await service
      .listSlots('my-shop', QUERY)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).getResponse()).toEqual(
      ONLINE_BOOKING_NOT_FOUND,
    );
    expect(planner.listAvailableSlots).not.toHaveBeenCalled();
    expect(tenantContext.setPublicOnlineBookingTenant).not.toHaveBeenCalled();
  });

  it('skips the lookup for a malformed slug', async () => {
    await expect(service.listSlots('Bad Slug!', QUERY)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(lookup.findBySlug).not.toHaveBeenCalled();
  });

  it('answers 404 for a type that is not online bookable', async () => {
    prisma.workshopAppointmentType.findFirst.mockResolvedValue(null);
    await expect(service.listSlots('my-shop', QUERY)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.workshopAppointmentType.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: TENANT_ID,
          is_active: true,
          is_online_bookable: true,
        }),
      }),
    );
  });

  it('rounds durations up to the slot grid', () => {
    expect(roundUpToSlotGrid(45, 30)).toBe(60);
    expect(roundUpToSlotGrid(60, 30)).toBe(60);
    expect(roundUpToSlotGrid(1, 15)).toBe(15);
  });
});
