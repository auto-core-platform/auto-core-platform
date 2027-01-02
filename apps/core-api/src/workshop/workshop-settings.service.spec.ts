import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { WorkshopHolidayChangeHooks } from './workshop-holiday-change-hooks.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';
import {
  mockPrisma,
  mockTenantContext,
  resetWorkshopMocks,
  workshopPrismaProvider,
  workshopSiteProvider,
  workshopTenantProvider,
} from './workshop.spec.support.js';

const TENANT_ID = '00000000-0000-0000-0000-000000000001';

const DEFAULT_OPENING_HOURS = [
  { weekday: 1, isClosed: false, openTime: '07:30', closeTime: '17:00' },
  { weekday: 2, isClosed: false, openTime: '07:30', closeTime: '17:00' },
  { weekday: 3, isClosed: false, openTime: '07:30', closeTime: '17:00' },
  { weekday: 4, isClosed: false, openTime: '07:30', closeTime: '17:00' },
  { weekday: 5, isClosed: false, openTime: '07:30', closeTime: '17:00' },
  { weekday: 6, isClosed: false, openTime: '08:00', closeTime: '12:00' },
  { weekday: 7, isClosed: true, openTime: '07:30', closeTime: '17:00' },
] as const;

const adminUser = {
  userId: 'u-1',
  email: 'admin@example.com',
  tenantId: TENANT_ID,
  role: 'ADMIN',
};

function openingHoursPayload(
  overrides: Partial<(typeof DEFAULT_OPENING_HOURS)[number]>[] = [],
) {
  return DEFAULT_OPENING_HOURS.map((row, index) => ({
    weekday: row.weekday,
    isClosed: row.isClosed,
    openTime: row.openTime,
    closeTime: row.closeTime,
    ...(overrides[index] ?? {}),
  }));
}

describe('WorkshopSettingsService', () => {
  let service: WorkshopSettingsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkshopSettingsService,
        {
          provide: WorkshopHolidayChangeHooks,
          useValue: { notify: vi.fn() },
        },
        workshopPrismaProvider,
        workshopTenantProvider,
        workshopSiteProvider,
      ],
    }).compile();

    service = module.get(WorkshopSettingsService);
    resetWorkshopMocks();
    mockTenantContext.getTenantId.mockResolvedValue(TENANT_ID);
    mockTenantContext.getAuthenticatedUser.mockReturnValue(adminUser);
  });

  it('reads settings from the active site without creating a tenant default', async () => {
    mockPrisma.site.findFirst.mockResolvedValue({
      id: 'site-1',
      tenant_id: TENANT_ID,
      timezone: 'Europe/Vienna',
      slot_minutes: 30,
      holiday_country_iso: 'AT',
      holiday_subdivision_code: null,
      openingHours: DEFAULT_OPENING_HOURS.map((row, i) => ({
        id: `oh-${i}`,
        weekday: row.weekday,
        is_closed: row.isClosed,
        open_time: row.openTime,
        close_time: row.closeTime,
      })),
    });

    const result = await service.getSettings();

    expect(mockPrisma.site.create).not.toHaveBeenCalled();
    expect(result.openingHours).toHaveLength(7);
    expect(result.timezone).toBe('Europe/Vienna');
    expect(result.slotMinutes).toBe(30);
    expect(result.holidayCountryIso).toBe('AT');
  });

  it('readSettings gives a tenant without a site defaults and creates nothing', async () => {
    mockPrisma.site.findFirst.mockResolvedValue(null);
    mockPrisma.legalEntity.findFirst.mockResolvedValue(null);

    const settings = await service.readSettings(TENANT_ID);

    expect(settings.openingHours).toHaveLength(7);
    expect(mockPrisma.legalEntity.create).not.toHaveBeenCalled();
    expect(mockPrisma.site.create).not.toHaveBeenCalled();
  });

  it('selects the active site rather than the tenant MAIN site', async () => {
    mockPrisma.site.findFirst.mockResolvedValue({
      id: 'main',
      is_active: true,
      openingHours: DEFAULT_OPENING_HOURS,
      timezone: 'Europe/Vienna',
      slot_minutes: 30,
      holiday_country_iso: 'AT',
    });
    await service.getSettings();
    expect(mockPrisma.site.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: TENANT_ID, id: 'site-1', is_active: true },
      }),
    );
  });

  it.each(['', 'Mars/Olympus'])(
    'rejects PUT with timezone %j as WORKSHOP_TIMEZONE_INVALID on the timezone field',
    async (timezone) => {
      await expect(
        service.updateSettings({
          timezone,
          slotMinutes: 30,
          holidayCountryIso: 'AT',
          holidaySubdivisionCode: null,
          openingHours: openingHoursPayload(),
        }),
      ).rejects.toMatchObject({
        response: {
          code: 'WORKSHOP_TIMEZONE_INVALID',
          field_issues: [{ field: 'timezone', code: 'invalid' }],
        },
      });
    },
  );

  it('rejects PUT when a weekday is missing', async () => {
    await expect(
      service.updateSettings({
        timezone: 'Europe/Vienna',
        slotMinutes: 30,
        holidayCountryIso: 'AT',
        holidaySubdivisionCode: null,
        openingHours: openingHoursPayload().slice(0, 6),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    ['XX', null, 'holidayCountryIso'],
    ['AT', 'Wien', 'holidaySubdivisionCode'],
    ['AT', 'DE-BY', 'holidaySubdivisionCode'],
    ['DE', 'AT-9', 'holidaySubdivisionCode'],
  ])(
    'rejects holiday region %s / %s with a field error',
    async (country, region, field) => {
      const promise = service.updateSettings({
        timezone: 'Europe/Vienna',
        slotMinutes: 30,
        holidayCountryIso: country,
        holidaySubdivisionCode: region,
        openingHours: openingHoursPayload(),
      });
      await expect(promise).rejects.toBeInstanceOf(BadRequestException);
      await expect(promise).rejects.toMatchObject({
        response: { code: 'WORKSHOP_HOLIDAY_REGION_INVALID', field },
      });
    },
  );

  it('rejects invalid slotMinutes', async () => {
    await expect(
      service.updateSettings({
        timezone: 'Europe/Vienna',
        // intentionally invalid: tests the runtime validation
        slotMinutes: 20 as never,
        holidayCountryIso: 'AT',
        holidaySubdivisionCode: null,
        openingHours: openingHoursPayload(),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects closeTime at or before openTime on an open day', async () => {
    const hours = openingHoursPayload();
    hours[0] = {
      weekday: 1,
      isClosed: false,
      // intentionally invalid: tests the runtime validation
      openTime: '17:00' as never,
      closeTime: '17:00',
    };

    await expect(
      service.updateSettings({
        timezone: 'Europe/Vienna',
        slotMinutes: 30,
        holidayCountryIso: 'AT',
        holidaySubdivisionCode: null,
        openingHours: hours,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    ['only one end set', '12:00', null],
    ['ends before it starts', '12:30', '12:00'],
    ['lies outside the open window', '17:00', '17:30'],
  ])('rejects a break that %s', async (_name, breakStart, breakEnd) => {
    const hours = openingHoursPayload();
    hours[0] = { ...hours[0], breakStart, breakEnd } as never;

    await expect(
      service.updateSettings({
        timezone: 'Europe/Vienna',
        slotMinutes: 30,
        holidayCountryIso: 'AT',
        holidaySubdivisionCode: null,
        openingHours: hours,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an invalid IANA timezone', async () => {
    await expect(
      service.updateSettings({
        timezone: 'Not/A_Zone',
        slotMinutes: 30,
        holidayCountryIso: 'AT',
        holidaySubdivisionCode: null,
        openingHours: openingHoursPayload(),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('forbids SALES from writing settings', async () => {
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      ...adminUser,
      role: 'SALES',
    });

    await expect(
      service.updateSettings({
        timezone: 'Europe/Vienna',
        slotMinutes: 30,
        holidayCountryIso: 'AT',
        holidaySubdivisionCode: null,
        openingHours: openingHoursPayload(),
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
