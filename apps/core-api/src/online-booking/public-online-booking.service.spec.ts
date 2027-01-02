import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

const CAPACITY = { dailyOnlineCap: 4, onlineSharePercent: 100 };

const site = (window = { minLeadHours: 24, maxDaysAhead: 42 }) => ({
  tenantId: TENANT_ID,
  siteId: SITE_ID,
  onlineBookingEnabled: true,
  limits: { ...CAPACITY, ...window },
});

/** Every weekday open 08:00-18:00, so the tests do not depend on which day a date falls on. */
const OPENING_HOURS = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  is_closed: false,
  open_time: '08:00',
  close_time: '18:00',
}));

describe('PublicOnlineBookingService', () => {
  const lookup = { findBySlug: vi.fn() };
  const tenantContext = { setPublicOnlineBookingTenant: vi.fn() };
  const prisma = {
    workshopAppointmentType: { findFirst: vi.fn(), findMany: vi.fn() },
    site: { findFirst: vi.fn() },
    bay: { findMany: vi.fn(), count: vi.fn() },
    workshopHoliday: { findMany: vi.fn() },
    workshopBookingRequest: { findMany: vi.fn() },
    workshopOrder: { findMany: vi.fn() },
  };
  const settings = { getSettingsForSite: vi.fn() };
  const planner = { listAvailableSlots: vi.fn() };
  let service: PublicOnlineBookingService;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ now: new Date('2026-12-13T00:00:00.000Z') });
    lookup.findBySlug.mockResolvedValue(site());
    prisma.workshopAppointmentType.findFirst.mockResolvedValue({
      id: TYPE_ID,
      name: 'Inspection',
      default_duration_minutes: 45,
      required_bay_kind: null,
    });
    settings.getSettingsForSite.mockResolvedValue({
      slot_minutes: 30,
      openingHours: OPENING_HOURS,
    });
    prisma.bay.count.mockResolvedValue(2);
    prisma.workshopHoliday.findMany.mockResolvedValue([]);
    prisma.workshopBookingRequest.findMany.mockResolvedValue([]);
    prisma.workshopOrder.findMany.mockResolvedValue([]);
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

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('booking window (AUT-2516)', () => {
    const NOW = Date.parse('2026-12-13T00:00:00.000Z');
    const H = 3_600_000;
    const slotAt = (ms: number) => ({
      bayId: 'bay-1',
      startAt: new Date(ms),
      endAt: new Date(ms + H),
    });
    const starts = async () =>
      (await service.listSlots('my-shop', QUERY)).slots.map((s) => s.startAt);

    it('drops past slots, slots inside minLeadHours and slots beyond maxDaysAhead; keeps the exact boundaries', async () => {
      planner.listAvailableSlots.mockResolvedValue({
        timezone: 'Europe/Vienna',
        slots: [
          slotAt(NOW - 7 * 24 * H),
          slotAt(NOW - H),
          slotAt(NOW + 24 * H - 1),
          slotAt(NOW + 24 * H),
          slotAt(NOW + 42 * 24 * H),
          slotAt(NOW + 42 * 24 * H + 1),
        ],
      });
      expect(await starts()).toEqual([
        new Date(NOW + 24 * H).toISOString(),
        new Date(NOW + 42 * 24 * H).toISOString(),
      ]);
    });

    it('returns no slots when lead time exceeds the horizon', async () => {
      lookup.findBySlug.mockResolvedValue(
        site({ minLeadHours: 720, maxDaysAhead: 7 }),
      );
      planner.listAvailableSlots.mockResolvedValue({
        timezone: 'Europe/Vienna',
        slots: [slotAt(NOW + 48 * H), slotAt(NOW + 800 * H)],
      });
      expect(await starts()).toEqual([]);
    });
  });

  describe('full days (AUT-3432)', () => {
    const slotOn = (startIso: string) => ({
      bayId: 'bay-1',
      startAt: new Date(startIso),
      endAt: new Date(Date.parse(startIso) + 3_600_000),
    });
    const booking = (startIso: string, minutes = 60) => ({
      scheduled_start_at: new Date(startIso),
      scheduled_end_at: new Date(Date.parse(startIso) + minutes * 60_000),
    });
    const starts = async () =>
      (await service.listSlots('my-shop', QUERY)).slots.map((s) => s.startAt);
    const capped = (limits: Partial<typeof CAPACITY>) =>
      lookup.findBySlug.mockResolvedValue({
        ...site(),
        limits: { ...site().limits, ...limits },
      });

    beforeEach(() => {
      planner.listAvailableSlots.mockResolvedValue({
        timezone: 'Europe/Vienna',
        slots: [
          slotOn('2026-12-14T08:00:00.000Z'),
          slotOn('2026-12-14T12:00:00.000Z'),
          slotOn('2026-12-15T08:00:00.000Z'),
        ],
      });
    });

    it('drops every slot of a day at the daily cap and loads the bookings once', async () => {
      capped({ dailyOnlineCap: 1 });
      prisma.workshopBookingRequest.findMany.mockResolvedValue([
        booking('2026-12-14T10:00:00.000Z'),
      ]);

      expect(await starts()).toEqual(['2026-12-15T08:00:00.000Z']);
      expect(prisma.workshopBookingRequest.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.workshopBookingRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: TENANT_ID,
            site_id: SITE_ID,
            // Local days 14 and 15 December in Vienna.
            scheduled_start_at: {
              gte: new Date('2026-12-13T23:00:00.000Z'),
              lt: new Date('2026-12-15T23:00:00.000Z'),
            },
          }),
        }),
      );
    });

    it('drops a day whose online share has no room for one more booking of this duration', async () => {
      // 2 bays x 600 min x 10 % = 120 min; 90 booked plus the 60 min type is too much.
      capped({ onlineSharePercent: 10 });
      prisma.workshopBookingRequest.findMany.mockResolvedValue([
        booking('2026-12-14T10:00:00.000Z', 90),
      ]);

      expect(await starts()).toEqual(['2026-12-15T08:00:00.000Z']);
    });

    it('counts orders created from online requests with the holds, without cancelled ones (AUT-3781)', async () => {
      capped({ dailyOnlineCap: 2 });
      prisma.workshopBookingRequest.findMany.mockResolvedValue([
        booking('2026-12-14T10:00:00.000Z'),
      ]);
      prisma.workshopOrder.findMany.mockResolvedValue([
        booking('2026-12-14T11:00:00.000Z'),
      ]);

      expect(await starts()).toEqual(['2026-12-15T08:00:00.000Z']);
      expect(prisma.workshopOrder.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: TENANT_ID,
            site_id: SITE_ID,
            online_booking_request_id: { not: null },
            status: { not: 'CANCELLED' },
          }),
        }),
      );
    });

    it('keeps a day that the new booking fills exactly', async () => {
      capped({ dailyOnlineCap: 2, onlineSharePercent: 10 });
      prisma.workshopBookingRequest.findMany.mockResolvedValue([
        booking('2026-12-14T10:00:00.000Z', 60),
      ]);

      expect(await starts()).toHaveLength(3);
    });

    it('returns an empty list when every day is full', async () => {
      capped({ dailyOnlineCap: 1 });
      prisma.workshopBookingRequest.findMany.mockResolvedValue([
        booking('2026-12-14T10:00:00.000Z'),
        booking('2026-12-15T10:00:00.000Z'),
      ]);

      expect(await starts()).toEqual([]);
    });
  });

  it('limits slots to the bay kind the appointment type requires', async () => {
    prisma.workshopAppointmentType.findFirst.mockResolvedValue({
      id: TYPE_ID,
      name: 'Tyre change',
      default_duration_minutes: 30,
      required_bay_kind: 'LIFT',
    });

    await service.listSlots('my-shop', QUERY);

    expect(planner.listAvailableSlots).toHaveBeenCalledWith(
      expect.objectContaining({ bayKind: 'LIFT' }),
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
      bayKind: null,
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

  describe('getProfile', () => {
    beforeEach(() => {
      lookup.findBySlug.mockResolvedValue({
        tenantId: TENANT_ID,
        siteId: SITE_ID,
        onlineBookingEnabled: true,
        limits: { maxDaysAhead: 42, minLeadHours: 24, holdTtlHours: 24 },
      });
      prisma.site.findFirst.mockResolvedValue({
        name: 'Werkstatt Nord',
        address_street: 'Hauptstrasse 1',
        address_zip: '1010',
        address_city: 'Wien',
        legal_entity: {
          name: 'Nord GmbH',
          phone: ' +43 1 234567 ',
          address_street: 'Ring 9',
          address_zip: '8010',
          address_city: 'Graz',
        },
        onlineBookingSettings: {
          privacy_notice_url: 'https://example.at/datenschutz',
        },
      });
      prisma.workshopAppointmentType.findMany.mockResolvedValue([
        { id: TYPE_ID, name: 'Inspection', default_duration_minutes: 45 },
      ]);
      settings.getSettingsForSite.mockResolvedValue({
        slot_minutes: 30,
        timezone: 'Europe/Vienna',
      });
      prisma.bay.findMany.mockResolvedValue([{ kind: 'OTHER' }]);
    });

    it('hides types whose required bay kind has no active bay at the site (Scenario 2)', async () => {
      prisma.workshopAppointmentType.findMany.mockResolvedValue([
        {
          id: 'a',
          name: 'Achse',
          default_duration_minutes: 60,
          required_bay_kind: 'ALIGNMENT',
        },
        {
          id: 'b',
          name: 'Lift',
          default_duration_minutes: 60,
          required_bay_kind: 'OTHER',
        },
        {
          id: 'c',
          name: 'Egal',
          default_duration_minutes: 60,
          required_bay_kind: null,
        },
      ]);
      const result = await service.getProfile('my-shop');
      expect(result.appointmentTypes.map((t) => t.id)).toEqual(['b', 'c']);
      expect(prisma.bay.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: TENANT_ID, site_id: SITE_ID, is_active: true },
        }),
      );
    });

    it('answers phone null when the legal entity has none', async () => {
      prisma.site.findFirst.mockResolvedValue({
        name: 'Werkstatt Nord',
        address_street: null,
        address_zip: null,
        address_city: null,
        legal_entity: {
          name: 'Nord GmbH',
          phone: '  ',
          address_street: null,
          address_zip: null,
          address_city: null,
        },
        onlineBookingSettings: null,
      });
      const result = await service.getProfile('my-shop');
      expect(result.phone).toBeNull();
      expect(prisma.site.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: SITE_ID, tenant_id: TENANT_ID },
        }),
      );
    });

    it('falls back to the legal entity address like the mails when the site has none (AUT-3794)', async () => {
      prisma.site.findFirst.mockResolvedValue({
        name: 'Werkstatt Nord',
        address_street: ' ',
        address_zip: null,
        address_city: null,
        legal_entity: {
          name: 'Nord GmbH',
          phone: null,
          address_street: 'Ring 9',
          address_zip: '8010',
          address_city: 'Graz',
        },
        onlineBookingSettings: null,
      });
      const result = await service.getProfile('my-shop');
      expect(result).toMatchObject({
        workshopName: 'Nord GmbH',
        addressStreet: 'Ring 9',
        addressZip: '8010',
        addressCity: 'Graz',
        privacyNoticeUrl: null,
      });
    });

    it('returns name, address, limits and bookable types only', async () => {
      const result = await service.getProfile('my-shop');
      expect(result).toEqual({
        workshopName: 'Nord GmbH',
        siteName: 'Werkstatt Nord',
        privacyNoticeUrl: 'https://example.at/datenschutz',
        addressStreet: 'Hauptstrasse 1',
        addressZip: '1010',
        addressCity: 'Wien',
        phone: '+43 1 234567',
        timezone: 'Europe/Vienna',
        maxDaysAhead: 42,
        minLeadHours: 24,
        holdTtlHours: 24,
        retention: { unverifiedDays: 7, decidedDays: 90 },
        emailDeliveryAvailable: false,
        appointmentTypes: [
          { id: TYPE_ID, name: 'Inspection', durationMinutes: 60 },
        ],
      });
      expect(prisma.workshopAppointmentType.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: TENANT_ID,
            is_active: true,
            is_online_bookable: true,
          },
        }),
      );
    });

    it('reports email delivery as available once a sending mode is set', async () => {
      const previous = process.env.NOTIFICATION_EMAIL_MODE;
      process.env.NOTIFICATION_EMAIL_MODE = 'fake';
      try {
        const result = await service.getProfile('my-shop');
        expect(result.emailDeliveryAvailable).toBe(true);
      } finally {
        if (previous === undefined) delete process.env.NOTIFICATION_EMAIL_MODE;
        else process.env.NOTIFICATION_EMAIL_MODE = previous;
      }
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
        .getProfile('my-shop')
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).getResponse()).toEqual(
        ONLINE_BOOKING_NOT_FOUND,
      );
      expect(prisma.site.findFirst).not.toHaveBeenCalled();
    });
  });
});
