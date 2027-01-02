import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  WorkshopHolidayService,
  toUtcDateOnly,
} from './workshop-holiday.service.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';
import { WorkshopHolidayChangeHooks } from './workshop-holiday-change-hooks.js';
import { OPENHOLIDAYS_FETCH } from './openholidays.client.js';
import {
  mockPrisma,
  mockTenantContext,
  resetWorkshopMocks,
  workshopPrismaProvider,
  workshopSiteProvider,
  workshopTenantProvider,
} from './workshop.spec.support.js';

const TENANT_ID = '00000000-0000-0000-0000-000000000001';
const SETTINGS_ID = 'ws-1';

const adminUser = {
  userId: 'u-1',
  email: 'admin@example.com',
  tenantId: TENANT_ID,
  role: 'ADMIN',
};

const settings = {
  id: SETTINGS_ID,
  tenant_id: TENANT_ID,
  timezone: 'Europe/Vienna',
  slot_minutes: 30,
  holiday_country_iso: 'AT',
  holiday_subdivision_code: null,
  holiday_dismissed_dates: [] as string[],
  openingHours: [],
};

describe('WorkshopHolidayService', () => {
  let service: WorkshopHolidayService;
  const settingsService = {
    getSettingsForSite: vi.fn(),
  };
  const fetchMock = vi.fn();
  const leaveRecalc = { notify: vi.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkshopHolidayService,
        workshopPrismaProvider,
        workshopTenantProvider,
        workshopSiteProvider,
        { provide: WorkshopSettingsService, useValue: settingsService },
        { provide: OPENHOLIDAYS_FETCH, useValue: fetchMock },
        { provide: WorkshopHolidayChangeHooks, useValue: leaveRecalc },
      ],
    }).compile();

    service = module.get(WorkshopHolidayService);
    // AUT-3436: an import only touches days from today on.
    vi.useFakeTimers({
      now: new Date('2026-01-01T08:00:00.000Z'),
      shouldAdvanceTime: true,
    });
    resetWorkshopMocks();
    mockTenantContext.getTenantId.mockResolvedValue(TENANT_ID);
    mockTenantContext.getAuthenticatedUser.mockReturnValue(adminUser);
    settingsService.getSettingsForSite.mockResolvedValue(settings);
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([]);
    fetchMock.mockReset();
    leaveRecalc.notify.mockReset();
    leaveRecalc.notify.mockResolvedValue({
      recalculatedLeaves: 0,
      refundedMinutes: 0,
      skippedLeaves: 0,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates a closed manual holiday', async () => {
    mockPrisma.workshopHoliday.create.mockResolvedValue({
      id: 'h-1',
      name: 'Betriebsurlaub',
      observed_on: new Date('2026-12-24T00:00:00.000Z'),
      repeats_annually: false,
      is_closed: true,
      open_time: null,
      close_time: null,
      source: 'MANUAL',
    });

    const result = await service.createHoliday({
      name: 'Betriebsurlaub',
      observedOn: '2026-12-24',
      isClosed: true,
    });

    expect(result.source).toBe('MANUAL');
    expect(result.repeatsAnnually).toBe(false);
    expect(result.observedOn).toBe('2026-12-24');
    expect(mockPrisma.workshopHoliday.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          site_id: 'site-1',
          is_closed: true,
          source: 'MANUAL',
        }),
      }),
    );
  });

  describe('impossible calendar days (AUT-2594)', () => {
    const existing = {
      id: 'h-1',
      tenant_id: TENANT_ID,
      site_id: 'site-1',
      name: 'Betriebsurlaub',
      observed_on: new Date('2026-12-24T00:00:00.000Z'),
      repeats_annually: false,
      is_closed: true,
      open_time: null,
      close_time: null,
      source: 'MANUAL',
    };

    it.each(['2027-02-30', '2027-02-29'])(
      'create rejects %s with DATE_INVALID and writes nothing',
      async (observedOn) => {
        await expect(
          service.createHoliday({ name: 'Tag', observedOn }),
        ).rejects.toMatchObject({
          response: expect.objectContaining({ code: 'DATE_INVALID' }),
        });
        expect(mockPrisma.workshopHoliday.create).not.toHaveBeenCalled();
      },
    );

    it('create also rejects an impossible day that carries a time', async () => {
      await expect(
        service.createHoliday({
          name: 'Tag',
          observedOn: '2027-02-30T10:00:00.000Z',
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'DATE_INVALID' }),
      });
    });

    it('create keeps 29.02. in a leap year valid', async () => {
      mockPrisma.workshopHoliday.create.mockResolvedValue({
        ...existing,
        observed_on: new Date('2028-02-29T00:00:00.000Z'),
      });
      const result = await service.createHoliday({
        name: 'Schalttag',
        observedOn: '2028-02-29',
      });
      expect(result.observedOn).toBe('2028-02-29');
    });

    it('update rejects an impossible day with DATE_INVALID and writes nothing', async () => {
      mockPrisma.workshopHoliday.findFirst.mockResolvedValue(existing);
      await expect(
        service.updateHoliday('h-1', { observedOn: '2027-02-29' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'DATE_INVALID' }),
      });
      expect(mockPrisma.workshopHoliday.update).not.toHaveBeenCalled();
    });

    it('AUT-2637: editing a holiday updates the row in place and never creates a second one', async () => {
      mockPrisma.workshopHoliday.findFirst.mockResolvedValue(existing);
      mockPrisma.workshopHoliday.update.mockResolvedValue({
        ...existing,
        name: 'Umbenannt',
      });
      const result = await service.updateHoliday('h-1', { name: 'Umbenannt' });
      expect(result.name).toBe('Umbenannt');
      expect(mockPrisma.workshopHoliday.update).toHaveBeenCalledTimes(1);
      expect(mockPrisma.workshopHoliday.create).not.toHaveBeenCalled();
      expect(leaveRecalc.notify).not.toHaveBeenCalled();
    });

    // The year of the fixed clock above, not of the day the tests run.
    const yearStart = ['2026-01-01'];
    const oneOff = ['2026-12-24', '2026-12-24'];

    it.each([
      [
        'moving a yearly entry',
        true,
        { observedOn: '2031-03-12' },
        [yearStart],
      ],
      [
        'making an entry yearly',
        false,
        { repeatsAnnually: true },
        [oneOff, yearStart],
      ],
      [
        'making a yearly entry one-off',
        true,
        { repeatsAnnually: false },
        [yearStart, oneOff],
      ],
    ])('update re-charges when %s', async (_case, yearly, dto, calls) => {
      mockPrisma.workshopHoliday.findFirst.mockResolvedValue({
        ...existing,
        repeats_annually: yearly,
      });
      mockPrisma.workshopHoliday.update.mockResolvedValue(existing);

      await service.updateHoliday('h-1', dto);

      expect(leaveRecalc.notify.mock.calls).toEqual(calls);
    });

    it('update re-charges the old and the new date and adds up the result', async () => {
      mockPrisma.workshopHoliday.findFirst.mockResolvedValue(existing);
      mockPrisma.workshopHoliday.update.mockResolvedValue(existing);
      leaveRecalc.notify.mockResolvedValue({
        recalculatedLeaves: 1,
        refundedMinutes: 510,
        skippedLeaves: 0,
      });
      const before = existing.observed_on.toISOString().slice(0, 10);

      const result = await service.updateHoliday('h-1', {
        observedOn: '2031-03-12',
        repeatsAnnually: false,
      });

      expect(leaveRecalc.notify).toHaveBeenCalledWith(
        '2031-03-12',
        '2031-03-12',
      );
      expect(leaveRecalc.notify).toHaveBeenCalledWith(before, before);
      expect(leaveRecalc.notify).toHaveBeenCalledTimes(2);
      expect(result.leaveRecalc).toEqual({
        recalculatedLeaves: 2,
        refundedMinutes: 1020,
        skippedLeaves: 0,
      });
    });

    it('update keeps 29.02. in a leap year valid', async () => {
      mockPrisma.workshopHoliday.findFirst.mockResolvedValue(existing);
      mockPrisma.workshopHoliday.update.mockResolvedValue({
        ...existing,
        observed_on: new Date('2028-02-29T00:00:00.000Z'),
      });
      const result = await service.updateHoliday('h-1', {
        observedOn: '2028-02-29',
      });
      expect(result.observedOn).toBe('2028-02-29');
    });
  });

  it('rejects a short day without open and close times', async () => {
    await expect(
      service.createHoliday({
        name: 'Christmas Eve',
        observedOn: '2026-12-24',
        isClosed: false,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a one-off that collides with an existing one-off date', async () => {
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([
      {
        id: 'h-existing',
        name: 'Heiligabend verkürzt',
        observed_on: new Date('2026-12-24T00:00:00.000Z'),
        repeats_annually: false,
      },
    ]);

    const error: unknown = await service
      .createHoliday({ name: 'Duplicate', observedOn: '2026-12-24' })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'WORKSHOP_HOLIDAY_DATE_TAKEN',
      existingName: 'Heiligabend verkürzt',
      existingDate: '24.12.2026',
    });
  });

  it('rejects an annual holiday that collides with a one-off month-day', async () => {
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([
      {
        id: 'h-existing',
        observed_on: new Date('2026-12-25T00:00:00.000Z'),
        repeats_annually: false,
      },
    ]);

    await expect(
      service.createHoliday({
        name: 'Christmas',
        observedOn: '2020-12-25',
        repeatsAnnually: true,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects an annual holiday that collides with another annual month-day', async () => {
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([
      {
        id: 'h-existing',
        observed_on: new Date('2020-12-25T00:00:00.000Z'),
        repeats_annually: true,
      },
    ]);

    await expect(
      service.createHoliday({
        name: 'Weihnachten',
        observedOn: '2026-12-25',
        repeatsAnnually: true,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('lists holidays for an explicit from/to window', async () => {
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([]);

    await service.listHolidays('2026-01-01', '2027-12-31');

    expect(mockPrisma.workshopHoliday.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: TENANT_ID,
          OR: expect.arrayContaining([
            expect.objectContaining({
              repeats_annually: false,
              observed_on: {
                gte: new Date('2026-01-01T00:00:00.000Z'),
                lte: new Date('2027-12-31T00:00:00.000Z'),
              },
            }),
          ]),
        }),
      }),
    );
  });

  describe('list range and yearly projection (AUT-2631)', () => {
    const leapDay = {
      id: 'h-leap',
      name: 'Schalttag',
      observed_on: new Date('2028-02-29T00:00:00.000Z'),
      repeats_annually: true,
      is_closed: true,
      open_time: null,
      close_time: null,
      source: 'MANUAL',
    };
    const oneOff = {
      ...leapDay,
      id: 'h-once',
      name: 'Einmalig',
      observed_on: new Date('2026-05-05T00:00:00.000Z'),
      repeats_annually: false,
    };

    it('omits a yearly Feb 29 holiday in a range without a leap day', async () => {
      mockPrisma.workshopHoliday.findMany.mockResolvedValue([leapDay]);
      const result = await service.listHolidays('2026-01-01', '2026-12-31');
      expect(result.data).toEqual([]);
    });

    it('projects a yearly holiday to its occurrence with originalDate', async () => {
      mockPrisma.workshopHoliday.findMany.mockResolvedValue([leapDay]);
      const result = await service.listHolidays('2027-01-01', '2032-12-31');
      expect(result.data.map((h) => [h.observedOn, h.originalDate])).toEqual([
        ['2028-02-29', '2028-02-29'],
        ['2032-02-29', '2028-02-29'],
      ]);
    });

    it('projects a yearly holiday into every year of a multi-year range', async () => {
      mockPrisma.workshopHoliday.findMany.mockResolvedValue([
        { ...leapDay, observed_on: new Date('2020-12-25T00:00:00.000Z') },
      ]);
      const result = await service.listHolidays('2029-01-01', '2030-12-31');
      expect(result.data.map((h) => h.observedOn)).toEqual([
        '2029-12-25',
        '2030-12-25',
      ]);
      expect(result.data[0].originalDate).toBe('2020-12-25');
    });

    it('queries one-off holidays only inside the range', async () => {
      mockPrisma.workshopHoliday.findMany.mockResolvedValue([]);
      await service.listHolidays('2027-01-01', '2027-12-31');
      expect(mockPrisma.workshopHoliday.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: [
              {
                repeats_annually: false,
                observed_on: {
                  gte: new Date('2027-01-01T00:00:00.000Z'),
                  lte: new Date('2027-12-31T00:00:00.000Z'),
                },
              },
              { repeats_annually: true },
            ],
          }),
        }),
      );
    });

    it('returns stored rows once without from/to (settings table)', async () => {
      mockPrisma.workshopHoliday.findMany.mockResolvedValue([
        leapDay,
        {
          ...leapDay,
          id: 'h-xmas',
          observed_on: new Date('2020-12-25T00:00:00.000Z'),
        },
      ]);
      const result = await service.listHolidays();
      expect(
        result.data.map((h) => [h.id, h.observedOn, h.originalDate]),
      ).toEqual([
        ['h-xmas', '2020-12-25', undefined],
        ['h-leap', '2028-02-29', undefined],
      ]);
    });

    it('omits a yearly Feb 29 holiday in 2029 (no 29.02. invented)', async () => {
      mockPrisma.workshopHoliday.findMany.mockResolvedValue([leapDay]);
      const result = await service.listHolidays('2029-01-01', '2029-12-31');
      expect(result.data).toEqual([]);
    });

    it('rejects a range above 10 years with HOLIDAY_RANGE_TOO_LARGE', async () => {
      await expect(
        service.listHolidays('0001-01-01', '9999-12-31'),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'HOLIDAY_RANGE_TOO_LARGE' }),
      });
      expect(mockPrisma.workshopHoliday.findMany).not.toHaveBeenCalled();
    });

    it('rejects from after to with HOLIDAY_RANGE_INVALID', async () => {
      await expect(
        service.listHolidays('2027-12-31', '2027-01-01'),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'HOLIDAY_RANGE_INVALID' }),
      });
      expect(mockPrisma.workshopHoliday.findMany).not.toHaveBeenCalled();
    });

    it('accepts from equal to to and returns that day', async () => {
      mockPrisma.workshopHoliday.findMany.mockResolvedValue([
        {
          ...oneOff,
          observed_on: new Date('2027-03-03T00:00:00.000Z'),
          repeats_annually: true,
        },
      ]);
      const result = await service.listHolidays('2027-03-03', '2027-03-03');
      expect(result.data.map((h) => h.observedOn)).toEqual(['2027-03-03']);
    });
  });

  it('rejects array from/to query values', async () => {
    await expect(
      service.listHolidays(
        ['2026-01-01', '2026-06-01'] as unknown as string,
        '2026-12-31',
      ),
    ).rejects.toMatchObject({
      message: 'from must be a single YYYY-MM-DD string',
    });
    expect(mockPrisma.workshopHoliday.findMany).not.toHaveBeenCalled();
  });

  it('deletes a holiday for this tenant', async () => {
    mockPrisma.workshopHoliday.findFirst.mockResolvedValue({
      id: 'h-1',
      observed_on: new Date('2026-12-25T00:00:00.000Z'),
      repeats_annually: false,
    });
    mockPrisma.workshopHoliday.deleteMany.mockResolvedValue({ count: 1 });

    await service.deleteHoliday('h-1');

    expect(leaveRecalc.notify).toHaveBeenCalledWith('2026-12-25', '2026-12-25');

    expect(mockPrisma.workshopHoliday.deleteMany).toHaveBeenCalledWith({
      where: { id: 'h-1', tenant_id: TENANT_ID, site_id: 'site-1' },
    });
  });

  it('forbids SALES from creating holidays', async () => {
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      ...adminUser,
      role: 'SALES',
    });

    await expect(
      service.createHoliday({
        name: 'Betriebsurlaub',
        observedOn: '2026-12-24',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('imports nationwide public days without overwriting MANUAL rows', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => [
        {
          id: 'oh-1',
          startDate: '2026-01-01',
          endDate: '2026-01-01',
          type: 'Public',
          nationwide: true,
          name: [{ language: 'DE', text: 'Neujahr' }],
        },
        {
          id: 'oh-2',
          startDate: '2026-12-24',
          endDate: '2026-12-24',
          type: 'Public',
          nationwide: true,
          name: [{ language: 'DE', text: 'Heiliger Abend' }],
        },
      ],
    });
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([
      {
        id: 'manual-1',
        observed_on: new Date('2026-12-24T00:00:00.000Z'),
        repeats_annually: false,
        source: 'MANUAL',
        name: 'Betriebsurlaub',
      },
    ]);
    mockPrisma.workshopHoliday.create.mockResolvedValue({
      id: 'imported-1',
    });

    const result = await service.importPublicHolidays({});

    expect(result.imported).toBe(1);
    expect(result.skipped).toBe(1);
    expect(mockPrisma.workshopHoliday.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.workshopHoliday.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: 'Neujahr',
          source: 'IMPORTED',
          repeats_annually: false,
          is_closed: true,
          external_id: 'oh-1',
        }),
      }),
    );
  });

  it('skips an imported day that collides with an annual MANUAL holiday', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => [
        {
          id: 'oh-xmas',
          startDate: '2027-12-25',
          endDate: '2027-12-25',
          type: 'Public',
          nationwide: true,
          name: [{ language: 'DE', text: 'Weihnachten' }],
        },
      ],
    });
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([
      {
        id: 'manual-annual',
        observed_on: new Date('2020-12-25T00:00:00.000Z'),
        repeats_annually: true,
        source: 'MANUAL',
        name: 'Weihnachten geschlossen',
      },
    ]);

    const result = await service.importPublicHolidays({});

    expect(result.imported).toBe(0);
    expect(result.skipped).toBe(1);
    expect(mockPrisma.workshopHoliday.create).not.toHaveBeenCalled();
  });

  it('imports only one row when the vendor repeats the same date', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => [
        {
          id: 'oh-dup-1',
          startDate: '2026-01-01',
          endDate: '2026-01-01',
          type: 'Public',
          nationwide: true,
          name: [{ language: 'DE', text: 'Neujahr' }],
        },
        {
          id: 'oh-dup-2',
          startDate: '2026-01-01',
          endDate: '2026-01-01',
          type: 'Public',
          nationwide: true,
          name: [{ language: 'DE', text: 'Neujahr (dup)' }],
        },
      ],
    });
    mockPrisma.workshopHoliday.create.mockResolvedValue({ id: 'imported-1' });

    const result = await service.importPublicHolidays({});

    expect(result.imported).toBe(1);
    expect(mockPrisma.workshopHoliday.create).toHaveBeenCalledTimes(1);
  });

  it('refreshes an IMPORTED name without counting it as new or skipped', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => [
        {
          id: 'oh-1',
          startDate: '2026-01-01',
          endDate: '2026-01-01',
          type: 'Public',
          nationwide: true,
          name: [{ language: 'DE', text: 'Neujahr' }],
        },
      ],
    });
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([
      {
        id: 'imported-1',
        observed_on: new Date('2026-01-01T00:00:00.000Z'),
        repeats_annually: false,
        source: 'IMPORTED',
        name: 'Old name',
      },
    ]);

    const result = await service.importPublicHolidays({});

    expect(result.imported).toBe(0);
    expect(result.skipped).toBe(0);
    expect(mockPrisma.workshopHoliday.update).toHaveBeenCalledTimes(1);
    expect(mockPrisma.workshopHoliday.create).not.toHaveBeenCalled();
  });

  it('returns 502 when OpenHolidays times out', async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      return new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      });
    });

    const pending = service.importPublicHolidays({});
    const assertion =
      expect(pending).rejects.toBeInstanceOf(BadGatewayException);
    await vi.advanceTimersByTimeAsync(3000);
    await assertion;
    expect(mockPrisma.workshopHoliday.create).not.toHaveBeenCalled();
  });

  it('reports re-charged vacation after the import', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => [],
    });
    leaveRecalc.notify.mockResolvedValue({
      recalculatedLeaves: 3,
      refundedMinutes: 1020,
      skippedLeaves: 0,
    });

    const result = await service.importPublicHolidays({});

    expect(leaveRecalc.notify).toHaveBeenCalledWith(
      '2026-01-01',
      `${result.yearTo}-12-31`,
    );
    expect(result.recalculatedLeaves).toBe(3);
    expect(result.refundedMinutes).toBe(1020);
  });

  describe('country change and re-import (AUT-3436)', () => {
    const row = (
      id: string,
      date: string,
      source: 'IMPORTED' | 'MANUAL' = 'IMPORTED',
    ) => ({
      id,
      site_id: 'site-1',
      name: id,
      observed_on: new Date(`${date}T00:00:00.000Z`),
      repeats_annually: false,
      is_closed: true,
      open_time: null,
      close_time: null,
      source,
    });
    const vendor = (...dates: string[]) =>
      fetchMock.mockResolvedValue({
        ok: true,
        json: async () =>
          dates.map((date) => ({
            id: `oh-${date}`,
            startDate: date,
            endDate: date,
            type: 'Public',
            nationwide: true,
            name: [{ language: 'DE', text: date }],
          })),
      });
    const createdDates = () =>
      (
        mockPrisma.workshopHoliday.create.mock.calls as [
          { data: { observed_on: Date } },
        ][]
      ).map(([arg]) => arg.data.observed_on.toISOString().slice(0, 10));

    beforeEach(() => {
      vi.setSystemTime(new Date('2026-06-15T08:00:00.000Z'));
    });

    it('removes future imported days the country does not have and keeps own and past days', async () => {
      vendor('2026-01-06', '2026-10-03', '2026-12-25', '2027-01-01');
      mockPrisma.workshopHoliday.findMany.mockResolvedValue([
        row('at-past', '2026-05-01'),
        row('at-national', '2026-10-26'),
        row('at-conception', '2027-12-08'),
        row('own', '2026-10-27', 'MANUAL'),
        row('shared', '2026-12-25'),
      ]);

      const result = await service.importPublicHolidays({});

      expect(mockPrisma.workshopHoliday.deleteMany).toHaveBeenCalledWith({
        where: {
          tenant_id: TENANT_ID,
          site_id: 'site-1',
          id: { in: ['at-national', 'at-conception'] },
        },
      });
      // 06.01. is already past: it is not added.
      expect(createdDates()).toEqual(['2026-10-03', '2027-01-01']);
      expect(result).toMatchObject({ imported: 2, removed: 2, skipped: 0 });
      expect(leaveRecalc.notify).toHaveBeenCalledWith(
        '2026-06-15',
        '2027-12-31',
      );
    });

    it('keeps imported days of a year the vendor returns nothing for', async () => {
      vendor('2026-12-25');
      mockPrisma.workshopHoliday.findMany.mockResolvedValue([
        row('next-year', '2027-10-26'),
      ]);

      const result = await service.importPublicHolidays({});

      expect(result.removed).toBe(0);
      expect(mockPrisma.workshopHoliday.deleteMany).not.toHaveBeenCalled();
    });

    it('does not bring back a deleted imported day and reports it as skipped', async () => {
      settingsService.getSettingsForSite.mockResolvedValue({
        ...settings,
        holiday_dismissed_dates: ['2026-12-08'],
      });
      vendor('2026-12-08', '2026-12-25');

      const result = await service.importPublicHolidays({});

      expect(createdDates()).toEqual(['2026-12-25']);
      expect(result).toMatchObject({ imported: 1, skipped: 1 });
    });

    it.each([
      ['IMPORTED', 1],
      ['MANUAL', 0],
    ] as const)(
      'deleting a %s day remembers it %i time(s) for this site',
      async (source, times) => {
        mockPrisma.workshopHoliday.findFirst.mockResolvedValue(
          row('h-1', '2026-12-08', source),
        );
        mockPrisma.workshopHoliday.deleteMany.mockResolvedValue({ count: 1 });

        await service.deleteHoliday('h-1');

        expect(mockPrisma.site.update).toHaveBeenCalledTimes(times);
        if (times) {
          expect(mockPrisma.site.update).toHaveBeenCalledWith({
            where: { id: 'site-1' },
            data: { holiday_dismissed_dates: { push: '2026-12-08' } },
          });
        }
      },
    );

    it('turns a moved imported day into an own entry and remembers the old date', async () => {
      mockPrisma.workshopHoliday.findFirst.mockResolvedValue(
        row('h-1', '2026-12-08'),
      );
      mockPrisma.workshopHoliday.update.mockResolvedValue(
        row('h-1', '2026-12-09', 'MANUAL'),
      );

      await service.updateHoliday('h-1', { observedOn: '2026-12-09' });

      expect(mockPrisma.site.update).toHaveBeenCalledWith({
        where: { id: 'site-1' },
        data: { holiday_dismissed_dates: { push: '2026-12-08' } },
      });
      expect(mockPrisma.workshopHoliday.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            source: 'MANUAL',
            external_id: null,
          }),
        }),
      );
    });
  });

  describe('leave recalculation on create and delete', () => {
    const recalc = {
      recalculatedLeaves: 2,
      refundedMinutes: 1020,
      skippedLeaves: 0,
    };
    const year = 2026;

    it.each([
      ['one-off', false, '2026-12-25', '2026-12-25', '2026-12-25'],
      ['repeating', true, '2026-12-25', `${year}-01-01`, undefined],
    ])(
      'create (%s) re-charges leave and returns the counts',
      async (_label, repeatsAnnually, observedOn, from, to) => {
        leaveRecalc.notify.mockResolvedValue(recalc);
        mockPrisma.workshopHoliday.create.mockResolvedValue({
          id: 'h-9',
          name: 'Christtag',
          observed_on: new Date(`${observedOn}T00:00:00.000Z`),
          repeats_annually: repeatsAnnually,
          is_closed: true,
          open_time: null,
          close_time: null,
          source: 'MANUAL',
        });

        const result = await service.createHoliday({
          name: 'Christtag',
          observedOn,
          repeatsAnnually,
        });

        expect(leaveRecalc.notify).toHaveBeenCalledWith(
          ...(to ? [from, to] : [from]),
        );
        expect(result.leaveRecalc).toEqual(recalc);
      },
    );

    it('delete returns the recalculation counts', async () => {
      leaveRecalc.notify.mockResolvedValue(recalc);
      mockPrisma.workshopHoliday.findFirst.mockResolvedValue({
        id: 'h-1',
        observed_on: new Date('2026-12-25T00:00:00.000Z'),
        repeats_annually: false,
      });
      mockPrisma.workshopHoliday.deleteMany.mockResolvedValue({ count: 1 });

      await expect(service.deleteHoliday('h-1')).resolves.toEqual(recalc);
    });
  });
});

describe('toUtcDateOnly (AUT-2594)', () => {
  it.each(['2027-02-30', '2027-02-29', '2027-04-31'])(
    'rejects the impossible day %s with DATE_INVALID instead of rolling over',
    (value) => {
      expect(() => toUtcDateOnly(value)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({ code: 'DATE_INVALID' }),
        }),
      );
    },
  );

  it('keeps 29.02. in a leap year valid', () => {
    expect(toUtcDateOnly('2028-02-29').toISOString()).toBe(
      '2028-02-29T00:00:00.000Z',
    );
  });
});
