import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { WorkshopHolidayChangeHooks } from './workshop-holiday-change-hooks.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';
import { WorkshopSiteCopyService } from './workshop-site-copy.service.js';
import {
  mockPrisma,
  mockSiteContext,
  mockTenantContext,
  resetWorkshopMocks,
  workshopAuthorizedSiteProvider,
  workshopPrismaProvider,
  workshopSiteProvider,
  workshopTenantProvider,
} from './workshop.spec.support.js';

const TENANT_ID = '00000000-0000-0000-0000-000000000001';
const SOURCE = '00000000-0000-0000-0000-0000000000a1';

const mockSettings = {
  getSettingsForSite: vi.fn(),
  getSettings: vi.fn(),
};

const hooks = { notify: vi.fn() };

const NO_CHANGE = {
  recalculatedLeaves: 0,
  refundedMinutes: 0,
  skippedLeaves: 0,
};

function day(isoDate: string, repeats = false, name = 'Feiertag') {
  return {
    id: `h-${isoDate}`,
    name,
    observed_on: new Date(`${isoDate}T00:00:00.000Z`),
    repeats_annually: repeats,
    is_closed: true,
    open_time: null,
    close_time: null,
    source: 'MANUAL',
    external_id: null,
  };
}

describe('WorkshopSiteCopyService', () => {
  let service: WorkshopSiteCopyService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkshopSiteCopyService,
        workshopPrismaProvider,
        workshopTenantProvider,
        workshopSiteProvider,
        workshopAuthorizedSiteProvider,
        { provide: WorkshopSettingsService, useValue: mockSettings },
        { provide: WorkshopHolidayChangeHooks, useValue: hooks },
      ],
    }).compile();
    service = module.get(WorkshopSiteCopyService);
    resetWorkshopMocks();
    hooks.notify.mockReset().mockResolvedValue(NO_CHANGE);
    mockSettings.getSettingsForSite.mockReset();
    mockSettings.getSettings.mockReset();
    mockTenantContext.getTenantId.mockResolvedValue(TENANT_ID);
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'u-1',
      tenantId: TENANT_ID,
      role: 'ADMIN',
    });
    mockSiteContext.listAuthorizedSiteIds.mockResolvedValue(['site-1', SOURCE]);
  });

  it('copies slot size and weekly hours into the active site', async () => {
    mockSettings.getSettingsForSite.mockImplementation(
      (_tenant: string, siteId: string) =>
        siteId === SOURCE
          ? {
              id: SOURCE,
              slot_minutes: 15,
              openingHours: [
                {
                  weekday: 1,
                  is_closed: false,
                  open_time: '06:00',
                  close_time: '14:00',
                },
              ],
            }
          : {
              id: 'site-1',
              timezone: 'Europe/Vienna',
              slot_minutes: 30,
              openingHours: [{ weekday: 1, is_closed: true }],
            },
    );
    mockSettings.getSettings.mockResolvedValue({ slotMinutes: 15 });

    const result = await service.copyOpeningHours(SOURCE);

    expect(mockPrisma.site.update).toHaveBeenCalledWith({
      where: { id: 'site-1' },
      data: { slot_minutes: 15 },
    });
    expect(mockPrisma.workshopOpeningHour.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: TENANT_ID, site_id: 'site-1', weekday: 1 },
      data: { is_closed: false, open_time: '06:00', close_time: '14:00' },
    });
    expect(result).toEqual({ slotMinutes: 15, leaveRecalc: NO_CHANGE });
    // Monday stops being a rest day, so vacation is re-charged from today on.
    expect(hooks.notify).toHaveBeenCalledTimes(1);
    expect(hooks.notify).toHaveBeenCalledWith(
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(
        new Date(),
      ),
    );
  });

  it('copies only holidays that do not collide with the target site', async () => {
    mockPrisma.workshopHoliday.findMany
      .mockResolvedValueOnce([
        day('2026-12-25'),
        day('2026-12-26'),
        day('2027-01-01', true),
      ])
      .mockResolvedValueOnce([day('2026-12-25')]);

    const result = await service.copyHolidays(SOURCE);

    expect(result).toEqual({ copied: 2, skipped: 1, ...NO_CHANGE });
    const data = mockPrisma.workshopHoliday.createMany.mock.calls[0][0].data;
    expect(data).toHaveLength(2);
    expect(
      data.every((row: { site_id: string }) => row.site_id === 'site-1'),
    ).toBe(true);
  });

  it('returns an empty result when the source has no holidays', async () => {
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([]);
    await expect(service.copyHolidays(SOURCE)).resolves.toEqual({
      copied: 0,
      skipped: 0,
      ...NO_CHANGE,
    });
    expect(hooks.notify).not.toHaveBeenCalled();
    expect(mockPrisma.workshopHoliday.createMany).not.toHaveBeenCalled();
  });

  it('rejects non-admin callers', async () => {
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'u-2',
      tenantId: TENANT_ID,
      role: 'MECHANIC',
    });
    await expect(service.copyHolidays(SOURCE)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.copyOpeningHours(SOURCE)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('rejects a source site the caller is not authorized for', async () => {
    mockSiteContext.listAuthorizedSiteIds.mockResolvedValue(['site-1']);
    await expect(service.copyHolidays(SOURCE)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(mockPrisma.workshopHoliday.findMany).not.toHaveBeenCalled();
  });

  it('rejects copying a site onto itself', async () => {
    await expect(service.copyOpeningHours('site-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
