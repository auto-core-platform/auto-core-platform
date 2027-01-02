import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  APPOINTMENT_TYPE_NO_MATCHING_BAY_CODE,
  ONLINE_BOOKING_WINDOW_EMPTY_CODE,
  APPOINTMENT_TYPE_SEEDS,
  PUBLIC_SLUG_PATTERN,
} from './online-booking.constants.js';
import {
  OnlineBookingService,
  buildPublicSlug,
} from './online-booking.service.js';

describe('buildPublicSlug', () => {
  it('slugifies the site name and appends the suffix', () => {
    expect(buildPublicSlug('Werkstatt Müller & Söhne', 'ab12cd')).toBe(
      'werkstatt-muller-sohne-ab12cd',
    );
  });

  it('falls back to a generic base when the name has no usable characters', () => {
    expect(buildPublicSlug('!!!', 'ab12cd')).toBe('werkstatt-ab12cd');
  });

  it('never exceeds the 48 character limit and matches the public pattern', () => {
    const slug = buildPublicSlug('a'.repeat(200), 'ab12cd');
    expect(slug.length).toBeLessThanOrEqual(48);
    expect(PUBLIC_SLUG_PATTERN.test(slug)).toBe(true);
  });
});

describe('APPOINTMENT_TYPE_SEEDS', () => {
  it('matches the ADR-0041 seed catalogue', () => {
    expect(APPOINTMENT_TYPE_SEEDS.map((s) => [s.key, s.minutes])).toEqual([
      ['service', 120],
      ['inspection_57a', 60],
      ['tyre_change', 30],
      ['diagnosis', 60],
      ['other', 60],
    ]);
  });
});

describe('OnlineBookingService cross checks (AUT-2630)', () => {
  const prisma = {
    tenant: { findFirst: vi.fn() },
    bay: { count: vi.fn() },
    workshopAppointmentType: {
      findFirst: vi.fn(),
      aggregate: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    workshopOnlineBookingSettings: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
    site: { findFirst: vi.fn(), findMany: vi.fn() },
    workshopBookingRequest: { count: vi.fn() },
  };
  const tenantContext = {
    getAuthenticatedUser: vi.fn(),
    getTenantId: vi.fn(),
  };
  const siteContext = { getSiteId: vi.fn(), findSiteId: vi.fn() };
  let service: OnlineBookingService;

  const typeRow = (over: Record<string, unknown> = {}) => ({
    id: 't1',
    name: 'Achse',
    default_duration_minutes: 60,
    is_online_bookable: true,
    required_bay_kind: null,
    is_active: true,
    sort_order: 0,
    ...over,
  });

  beforeEach(() => {
    vi.resetAllMocks();
    tenantContext.getAuthenticatedUser.mockReturnValue({ role: 'ADMIN' });
    tenantContext.getTenantId.mockResolvedValue('tenant');
    siteContext.getSiteId.mockResolvedValue('site');
    siteContext.findSiteId.mockResolvedValue('site');
    prisma.tenant.findFirst.mockResolvedValue({
      online_booking_enabled: true,
    });
    prisma.site.findMany.mockResolvedValue([{ id: 'site' }]);
    prisma.workshopOnlineBookingSettings.findMany.mockResolvedValue([]);
    prisma.workshopOnlineBookingSettings.updateMany.mockResolvedValue({
      count: 1,
    });
    prisma.workshopBookingRequest.count.mockResolvedValue(0);
    prisma.workshopAppointmentType.aggregate.mockResolvedValue({
      _max: { sort_order: 0 },
    });
    prisma.workshopAppointmentType.findFirst.mockResolvedValue(null);
    prisma.workshopAppointmentType.create.mockResolvedValue(typeRow());
    prisma.workshopAppointmentType.update.mockResolvedValue(typeRow());
    service = new OnlineBookingService(
      prisma as never,
      tenantContext as never,
      siteContext as never,
      {} as never,
    );
  });

  const stored = (minLeadHours: number, maxDaysAhead: number) =>
    prisma.workshopOnlineBookingSettings.findFirst.mockResolvedValue({
      public_slug: 'shop',
      min_lead_hours: minLeadHours,
      max_days_ahead: maxDaysAhead,
      daily_online_cap: 4,
      online_share_percent: 50,
      hold_ttl_hours: 24,
    });

  describe('rules window', () => {
    it('rejects 720 h lead with a 7 day horizon (Scenario 3)', async () => {
      stored(24, 42);
      const call = service.updateSettings({
        minLeadHours: 720,
        maxDaysAhead: 7,
      });
      await expect(call).rejects.toBeInstanceOf(BadRequestException);
      await expect(call).rejects.toMatchObject({
        response: { code: ONLINE_BOOKING_WINDOW_EMPTY_CODE },
      });
      expect(
        prisma.workshopOnlineBookingSettings.updateMany,
      ).not.toHaveBeenCalled();
    });

    it('checks a single changed field against the stored value (Scenario 4)', async () => {
      stored(720, 42);
      await expect(
        service.updateSettings({ maxDaysAhead: 7 }),
      ).rejects.toMatchObject({
        response: { code: ONLINE_BOOKING_WINDOW_EMPTY_CODE },
      });
      stored(24, 7);
      await expect(
        service.updateSettings({ minLeadHours: 720 }),
      ).rejects.toMatchObject({
        response: { code: ONLINE_BOOKING_WINDOW_EMPTY_CODE },
      });
      expect(
        prisma.workshopOnlineBookingSettings.updateMany,
      ).not.toHaveBeenCalled();
    });

    it('saves valid rules and the exact boundary (Scenario 5, anti-criterion)', async () => {
      stored(24, 42);
      await service.updateSettings({ minLeadHours: 24, maxDaysAhead: 42 });
      await service.updateSettings({ minLeadHours: 168, maxDaysAhead: 7 });
      expect(
        prisma.workshopOnlineBookingSettings.updateMany,
      ).toHaveBeenCalledTimes(2);
    });

    it('does not cross check rules that touch neither field', async () => {
      stored(720, 7);
      await service.updateSettings({ holdTtlHours: 12 });
      expect(
        prisma.workshopOnlineBookingSettings.updateMany,
      ).toHaveBeenCalledTimes(1);
    });
  });

  describe('privacy notice link (AUT-3794)', () => {
    it.each([['https://example.at/datenschutz'], [null]])(
      'stores %s for the active site only',
      async (privacyNoticeUrl) => {
        await service.updateSettings({ privacyNoticeUrl });
        expect(
          prisma.workshopOnlineBookingSettings.updateMany,
        ).toHaveBeenCalledWith({
          where: { tenant_id: 'tenant', site_id: 'site' },
          data: { privacy_notice_url: privacyNoticeUrl },
        });
      },
    );

    it('answers 403 to an advisor', async () => {
      tenantContext.getAuthenticatedUser.mockReturnValue({ role: 'SALES' });
      await expect(
        service.updateSettings({
          privacyNoticeUrl: 'https://example.at/datenschutz',
        }),
      ).rejects.toThrow('Missing permission');
      expect(
        prisma.workshopOnlineBookingSettings.updateMany,
      ).not.toHaveBeenCalled();
    });
  });

  describe('appointment type without matching bay', () => {
    it('rejects an online bookable type whose bay kind has no active bay (Scenario 1)', async () => {
      prisma.bay.count.mockResolvedValue(0);
      const call = service.createAppointmentType({
        name: 'Achsvermessung',
        defaultDurationMinutes: 60,
        isOnlineBookable: true,
        requiredBayKind: 'ALIGNMENT',
      });
      await expect(call).rejects.toMatchObject({
        response: { code: APPOINTMENT_TYPE_NO_MATCHING_BAY_CODE },
      });
      expect(prisma.bay.count).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant',
          site_id: { in: ['site'] },
          is_active: true,
          kind: 'ALIGNMENT',
        },
      });
      expect(prisma.workshopAppointmentType.create).not.toHaveBeenCalled();
    });

    it('accepts the type when a matching active bay exists', async () => {
      prisma.bay.count.mockResolvedValue(1);
      await service.createAppointmentType({
        name: 'Achsvermessung',
        defaultDurationMinutes: 60,
        isOnlineBookable: true,
        requiredBayKind: 'ALIGNMENT',
      });
      expect(prisma.workshopAppointmentType.create).toHaveBeenCalledTimes(1);
    });

    it('never rejects a type that is not online bookable or needs no bay kind (anti-criterion)', async () => {
      prisma.bay.count.mockResolvedValue(0);
      await service.createAppointmentType({
        name: 'Intern',
        defaultDurationMinutes: 60,
        isOnlineBookable: false,
        requiredBayKind: 'ALIGNMENT',
      });
      await service.createAppointmentType({
        name: 'Frei',
        defaultDurationMinutes: 60,
        isOnlineBookable: true,
      });
      expect(prisma.bay.count).not.toHaveBeenCalled();
      expect(prisma.workshopAppointmentType.create).toHaveBeenCalledTimes(2);
    });

    it('rejects switching an existing type to a missing bay kind or to online bookable', async () => {
      prisma.bay.count.mockResolvedValue(0);
      prisma.workshopAppointmentType.findFirst.mockResolvedValue(
        typeRow({ is_online_bookable: false, required_bay_kind: 'ALIGNMENT' }),
      );
      await expect(
        service.updateAppointmentType('t1', { isOnlineBookable: true }),
      ).rejects.toMatchObject({
        response: { code: APPOINTMENT_TYPE_NO_MATCHING_BAY_CODE },
      });
      expect(prisma.workshopAppointmentType.update).not.toHaveBeenCalled();
    });

    it('counts bays of every active site, so a bay at another site is enough (anti-criterion)', async () => {
      prisma.site.findMany.mockResolvedValue([{ id: 'site' }, { id: 'other' }]);
      prisma.bay.count.mockResolvedValue(1);
      await service.createAppointmentType({
        name: 'Achsvermessung',
        defaultDurationMinutes: 60,
        isOnlineBookable: true,
        requiredBayKind: 'ALIGNMENT',
      });
      expect(prisma.bay.count).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant',
          site_id: { in: ['site', 'other'] },
          is_active: true,
          kind: 'ALIGNMENT',
        },
      });
      expect(prisma.workshopAppointmentType.create).toHaveBeenCalledTimes(1);
    });

    it('lets a rename of a type pass without any bay check', async () => {
      prisma.bay.count.mockResolvedValue(0);
      prisma.workshopAppointmentType.findFirst
        .mockResolvedValueOnce(typeRow({ required_bay_kind: 'ALIGNMENT' }))
        .mockResolvedValue(null);
      await service.updateAppointmentType('t1', { name: 'Neu' });
      expect(prisma.bay.count).not.toHaveBeenCalled();
      expect(prisma.workshopAppointmentType.update).toHaveBeenCalledTimes(1);
    });
  });
});
