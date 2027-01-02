import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkshopHoliday, WorkshopOpeningHour } from '@prisma/client';
import { BadRequestException } from '@nestjs/common';
import { enumerateIsoDates, HrWorkdayService } from './hr-workday.service.js';

describe('enumerateIsoDates', () => {
  it('includes both endpoints across the year boundary', () => {
    expect(enumerateIsoDates('2026-12-31', '2027-01-01')).toEqual([
      '2026-12-31',
      '2027-01-01',
    ]);
  });

  it('includes leap day', () => {
    expect(enumerateIsoDates('2028-02-28', '2028-03-01')).toEqual([
      '2028-02-28',
      '2028-02-29',
      '2028-03-01',
    ]);
  });

  it('returns no dates for a reversed range', () => {
    expect(enumerateIsoDates('2026-01-02', '2026-01-01')).toEqual([]);
  });
});

function createOpeningHours(): WorkshopOpeningHour[] {
  return [
    {
      id: '1',
      tenant_id: 't1',
      site_id: 's1',
      weekday: 1,
      is_closed: false,
      open_time: '08:00',
      close_time: '17:00',
      break_start: null,
      break_end: null,
    },
    {
      id: '2',
      tenant_id: 't1',
      site_id: 's1',
      weekday: 2,
      is_closed: false,
      open_time: '08:00',
      close_time: '17:00',
      break_start: null,
      break_end: null,
    },
    {
      id: '3',
      tenant_id: 't1',
      site_id: 's1',
      weekday: 3,
      is_closed: false,
      open_time: '08:00',
      close_time: '17:00',
      break_start: null,
      break_end: null,
    },
    {
      id: '4',
      tenant_id: 't1',
      site_id: 's1',
      weekday: 4,
      is_closed: false,
      open_time: '08:00',
      close_time: '17:00',
      break_start: null,
      break_end: null,
    },
    {
      id: '5',
      tenant_id: 't1',
      site_id: 's1',
      weekday: 5,
      is_closed: false,
      open_time: '08:00',
      close_time: '17:00',
      break_start: null,
      break_end: null,
    },
    {
      id: '6',
      tenant_id: 't1',
      site_id: 's1',
      weekday: 6,
      is_closed: true,
      open_time: '07:30',
      close_time: '17:00',
      break_start: null,
      break_end: null,
    },
    {
      id: '7',
      tenant_id: 't1',
      site_id: 's1',
      weekday: 7,
      is_closed: true,
      open_time: '07:30',
      close_time: '17:00',
      break_start: null,
      break_end: null,
    },
  ];
}

function createEmployeeSchedule() {
  return [
    {
      id: 'sched-1',
      tenant_id: 't1',
      employee_id: 'emp-1',
      effective_from: new Date('2020-01-01T00:00:00.000Z'),
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        id: `day-${weekday}`,
        tenant_id: 't1',
        schedule_id: 'sched-1',
        weekday,
        is_working: weekday <= 5,
        start_time: weekday <= 5 ? '08:00' : null,
        end_time: weekday <= 5 ? '17:00' : null,
        break_minutes: 0,
      })),
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];
}

describe('HrWorkdayService', () => {
  let service: HrWorkdayService;
  const mockPrisma = {
    site: { findFirst: vi.fn() },
    workshopOpeningHour: { findMany: vi.fn() },
    workshopHoliday: { findMany: vi.fn() },
    employeeWorkSchedule: { findMany: vi.fn() },
  };
  const mockSettingsService = {
    readSettings: vi.fn(),
  };
  const mockScheduleService = {};

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.workshopOpeningHour.findMany.mockResolvedValue([]);
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([]);
    mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue(
      createEmployeeSchedule(),
    );
    service = new HrWorkdayService(
      mockPrisma as any,
      mockSettingsService as any,
      mockScheduleService as any,
    );
  });

  describe('countChargeableMinutes', () => {
    it('rejects a range without a resolved employee schedule', async () => {
      mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([]);

      await expect(
        service.countChargeableMinutes(
          't1',
          'emp-1',
          '2026-08-24',
          '2026-08-24',
          'Europe/Vienna',
          createOpeningHours(),
          [],
        ),
      ).rejects.toMatchObject({
        response: { code: 'LEAVE_NO_WORK_SCHEDULE', date: '2026-08-24' },
      });
    });

    it('rejects a working schedule day whose end is not after its start', async () => {
      mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([
        {
          ...createEmployeeSchedule()[0],
          days: createEmployeeSchedule()[0].days.map((day) =>
            day.weekday === 1
              ? { ...day, start_time: '17:00', end_time: '08:00' }
              : day,
          ),
        },
      ]);

      await expect(
        service.countChargeableMinutes(
          't1',
          'emp-1',
          '2026-08-24',
          '2026-08-24',
          'Europe/Vienna',
          createOpeningHours(),
          [],
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a schedule that is missing the date weekday row', async () => {
      mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([
        {
          ...createEmployeeSchedule()[0],
          days: createEmployeeSchedule()[0].days.filter(
            (day) => day.weekday !== 1,
          ),
        },
      ]);

      await expect(
        service.countChargeableMinutes(
          't1',
          'emp-1',
          '2026-08-24',
          '2026-08-24',
          'Europe/Vienna',
          createOpeningHours(),
          [],
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects malformed schedule time strings', async () => {
      mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([
        {
          ...createEmployeeSchedule()[0],
          days: createEmployeeSchedule()[0].days.map((day) =>
            day.weekday === 1 ? { ...day, start_time: 'invalid' } : day,
          ),
        },
      ]);

      await expect(
        service.countChargeableMinutes(
          't1',
          'emp-1',
          '2026-08-24',
          '2026-08-24',
          'Europe/Vienna',
          createOpeningHours(),
          [],
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('uses the schedule version effective on each date', async () => {
      const earlierSchedule = createEmployeeSchedule()[0];
      const laterSchedule = {
        ...earlierSchedule,
        id: 'sched-2',
        effective_from: new Date('2026-08-26T00:00:00.000Z'),
        days: earlierSchedule.days.map((day) => ({
          ...day,
          start_time: day.is_working ? '08:00' : null,
          end_time: day.is_working ? '16:00' : null,
        })),
      };
      mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([
        earlierSchedule,
        laterSchedule,
      ]);

      const minutesBeforeChange = await service.countChargeableMinutes(
        't1',
        'emp-1',
        '2026-08-24',
        '2026-08-24',
        'Europe/Vienna',
        createOpeningHours(),
        [],
      );
      const minutesAfterChange = await service.countChargeableMinutes(
        't1',
        'emp-1',
        '2026-08-31',
        '2026-08-31',
        'Europe/Vienna',
        createOpeningHours(),
        [],
      );

      expect(minutesBeforeChange).toBe(540);
      expect(minutesAfterChange).toBe(480);
    });

    it('skips closed Saturday and Sunday', async () => {
      const hours = createOpeningHours();
      // 2026-08-24 is Mon, 2026-08-30 is Sun
      const minutes = await service.countChargeableMinutes(
        't1',
        'emp-1',
        '2026-08-24',
        '2026-08-30',
        'Europe/Vienna',
        hours,
        [],
      );
      expect(minutes).toBe(2700);
    });

    it('skips closed WorkshopHoliday', async () => {
      const hours = createOpeningHours();
      const holidays: WorkshopHoliday[] = [
        {
          id: 'h1',
          tenant_id: 't1',
          site_id: 's1',
          name: 'National Holiday',
          observed_on: new Date('2026-08-26T00:00:00.000Z'),
          repeats_annually: false,
          is_closed: true,
          open_time: null,
          close_time: null,
          source: 'MANUAL',
          external_id: null,
        },
      ];
      // 2026-08-24 (Mon) to 2026-08-28 (Fri)
      const minutes = await service.countChargeableMinutes(
        't1',
        'emp-1',
        '2026-08-24',
        '2026-08-28',
        'Europe/Vienna',
        hours,
        holidays,
      );
      expect(minutes).toBe(2160);
    });

    it('charges 25.12. as leave without holidays and 8 days once it is imported', async () => {
      const hours = createOpeningHours();
      const christmas: WorkshopHoliday = {
        id: 'h-christmas',
        tenant_id: 't1',
        site_id: 's1',
        name: 'Christtag',
        observed_on: new Date('2026-12-25T00:00:00.000Z'),
        repeats_annually: false,
        is_closed: true,
        open_time: null,
        close_time: null,
        source: 'IMPORTED',
        external_id: null,
      };
      const count = (holidays: WorkshopHoliday[]) =>
        service.countChargeableMinutes(
          't1',
          'emp-1',
          '2026-12-21',
          '2026-12-31',
          'Europe/Vienna',
          hours,
          holidays,
        );

      // Mon 21.12. to Thu 31.12.: 9 weekdays x 540 min without holidays
      expect(await count([])).toBe(9 * 540);
      expect(await count([christmas])).toBe(8 * 540);

      const withHoliday = await service.countChargeable(
        't1',
        'emp-1',
        '2026-12-21',
        '2026-12-31',
        'Europe/Vienna',
        hours,
        [christmas],
      );
      expect(withHoliday).toEqual({
        minutes: 8 * 540,
        workdays: 8,
        missingHolidayYear: null,
      });

      const without = await service.countChargeable(
        't1',
        'emp-1',
        '2026-12-21',
        '2026-12-31',
        'Europe/Vienna',
        hours,
        [],
      );
      expect(without.missingHolidayYear).toBe(2026);

      // New Year: 2027 has no holiday, unless one repeats annually.
      const overNewYear = async (holidays: WorkshopHoliday[]) =>
        (
          await service.countChargeable(
            't1',
            'emp-1',
            '2026-12-28',
            '2027-01-08',
            'Europe/Vienna',
            hours,
            holidays,
          )
        ).missingHolidayYear;
      expect(await overNewYear([christmas])).toBe(2027);
      expect(
        await overNewYear([{ ...christmas, repeats_annually: true }]),
      ).toBeNull();
    });

    it('charges a short holiday with reduced hours as full schedule minutes', async () => {
      const hours = createOpeningHours();
      const holidays: WorkshopHoliday[] = [
        {
          id: 'h2',
          tenant_id: 't1',
          site_id: 's1',
          name: 'Christmas Eve Half-Day',
          observed_on: new Date('2026-12-24T00:00:00.000Z'),
          repeats_annually: true,
          is_closed: false,
          open_time: '08:00',
          close_time: '12:00',
          source: 'MANUAL',
          external_id: null,
        },
      ];
      const minutes = await service.countChargeableMinutes(
        't1',
        'emp-1',
        '2026-12-24',
        '2026-12-24',
        'Europe/Vienna',
        hours,
        holidays,
      );
      expect(minutes).toBe(540);
    });

    it('handles annual repeating holiday properly', async () => {
      const hours = createOpeningHours();
      const holidays: WorkshopHoliday[] = [
        {
          id: 'h3',
          tenant_id: 't1',
          site_id: 's1',
          name: 'New Year',
          observed_on: new Date('2020-01-01T00:00:00.000Z'),
          repeats_annually: true,
          is_closed: true,
          open_time: null,
          close_time: null,
          source: 'IMPORTED',
          external_id: null,
        },
      ];
      // 2026-01-01 is a Thursday, 2026-01-02 is a Friday
      const minutes = await service.countChargeableMinutes(
        't1',
        'emp-1',
        '2026-01-01',
        '2026-01-02',
        'Europe/Vienna',
        hours,
        holidays,
      );
      expect(minutes).toBe(540);
    });
  });

  describe('loadTenantCalendar', () => {
    it('loads default site settings and holidays from DB without SiteContextService', async () => {
      const wienHours = createOpeningHours();
      mockSettingsService.readSettings.mockResolvedValue({
        id: 's1',
        timezone: 'Europe/Vienna',
        openingHours: wienHours,
      });
      mockPrisma.workshopHoliday.findMany.mockResolvedValue([]);

      const result = await service.loadTenantCalendar('t1');
      expect(result.timezone).toBe('Europe/Vienna');
      expect(result.openingHours).toHaveLength(7);
      expect(mockPrisma.workshopOpeningHour.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.workshopHoliday.findMany).toHaveBeenCalledWith({
        where: { tenant_id: 't1', site_id: 's1' },
      });
    });
  });

  describe('per-site opening hours (AUT-3082)', () => {
    function hoursForSite(siteId: string, closedWeekdays: number[]) {
      return createOpeningHours().map((row) => ({
        ...row,
        id: `${siteId}-${row.weekday}`,
        site_id: siteId,
        is_closed: closedWeekdays.includes(row.weekday),
      }));
    }

    it.each([
      {
        label:
          'does not shorten Graz leave when Wien (MAIN) is closed on Wednesday',
        employeeSiteId: 'site-graz',
        wienClosed: [3, 6, 7],
        grazClosed: [6, 7],
        expectedWorkdays: 5,
      },
      {
        label: 'shortens Wien leave when Wien (MAIN) is closed on Wednesday',
        employeeSiteId: 'site-wien',
        wienClosed: [3, 6, 7],
        grazClosed: [6, 7],
        expectedWorkdays: 4,
      },
      {
        label:
          'respects a closed Wednesday in Graz even when Wien (MAIN) is open on Wednesday',
        employeeSiteId: 'site-graz',
        wienClosed: [6, 7],
        grazClosed: [3, 6, 7],
        expectedWorkdays: 4,
      },
    ])(
      '$label',
      async ({ employeeSiteId, wienClosed, grazClosed, expectedWorkdays }) => {
        const wienHours = hoursForSite('site-wien', wienClosed);
        const grazHours = hoursForSite('site-graz', grazClosed);
        mockPrisma.workshopOpeningHour.findMany.mockResolvedValue(
          employeeSiteId === 'site-graz' ? grazHours : wienHours,
        );
        mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([
          { ...createEmployeeSchedule()[0], site_id: employeeSiteId },
        ]);

        // Mon 2027-04-12 to Fri 2027-04-16
        const result = await service.countChargeable(
          't1',
          'emp-1',
          '2027-04-12',
          '2027-04-16',
          'Europe/Vienna',
          wienHours,
          [],
        );
        expect(result).toEqual({
          minutes: expectedWorkdays * 540,
          workdays: expectedWorkdays,
          missingHolidayYear: 2027,
        });
      },
    );

    it('loads site opening hours in countChargeable', async () => {
      const wienHours = hoursForSite('site-wien', [3, 6, 7]);
      const grazHours = hoursForSite('site-graz', [6, 7]);

      mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([
        { ...createEmployeeSchedule()[0], site_id: 'site-graz' },
      ]);
      mockPrisma.workshopOpeningHour.findMany.mockResolvedValue(grazHours);

      const result = await service.countChargeable(
        't1',
        'emp-graz',
        '2027-04-12',
        '2027-04-16',
        'Europe/Vienna',
        wienHours,
        [],
      );

      expect(result).toEqual({
        minutes: 5 * 540,
        workdays: 5,
        missingHolidayYear: 2027,
      });
      expect(mockPrisma.workshopOpeningHour.findMany).toHaveBeenCalledWith({
        where: { tenant_id: 't1', site_id: { in: ['site-graz'] } },
        orderBy: { weekday: 'asc' },
      });
    });

    it('uses schedule site opening hours in countChargeableMinutesForTenant even when caller is scoped to Wien', async () => {
      const wienHours = hoursForSite('site-wien', [3, 6, 7]);
      const grazHours = hoursForSite('site-graz', [6, 7]);
      const scopedService = new HrWorkdayService(
        mockPrisma as any,
        mockSettingsService as any,
        mockScheduleService as any,
      );

      mockSettingsService.readSettings.mockResolvedValue({
        timezone: 'Europe/Vienna',
        openingHours: wienHours,
      });
      mockPrisma.workshopHoliday.findMany.mockResolvedValue([]);
      mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([
        { ...createEmployeeSchedule()[0], site_id: 'site-graz' },
      ]);
      mockPrisma.workshopOpeningHour.findMany.mockResolvedValue(grazHours);

      const result = await scopedService.countChargeableMinutesForTenant(
        't1',
        'emp-graz',
        '2027-04-12',
        '2027-04-16',
      );

      expect(result).toEqual({
        minutesCharged: 5 * 540,
        timezone: 'Europe/Vienna',
      });
      expect(mockPrisma.workshopOpeningHour.findMany).toHaveBeenCalledWith({
        where: { tenant_id: 't1', site_id: { in: ['site-graz'] } },
        orderBy: { weekday: 'asc' },
      });
    });

    it('falls back to MAIN opening hours when schedule has no site_id', async () => {
      const wienHours = hoursForSite('site-wien', [3, 6, 7]);
      mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([
        { ...createEmployeeSchedule()[0], site_id: null },
      ]);

      const result = await service.countChargeable(
        't1',
        'emp-legacy',
        '2027-04-12',
        '2027-04-16',
        'Europe/Vienna',
        wienHours,
        [],
      );

      expect(result).toEqual({
        minutes: 4 * 540,
        workdays: 4,
        missingHolidayYear: 2027,
      });
      expect(mockPrisma.workshopOpeningHour.findMany).not.toHaveBeenCalled();
    });
  });

  describe('per-site calendars (AUT-3081)', () => {
    const makeHoliday = (
      id: string,
      siteId: string,
      isoDate: string,
    ): WorkshopHoliday => ({
      id,
      tenant_id: 't1',
      site_id: siteId,
      name: `Holiday ${siteId} ${isoDate}`,
      observed_on: new Date(`${isoDate}T00:00:00.000Z`),
      repeats_annually: false,
      is_closed: true,
      open_time: null,
      close_time: null,
      source: 'MANUAL',
      external_id: null,
    });

    const makeHours = (
      siteId: string,
      closedWeekdays: number[],
    ): WorkshopOpeningHour[] =>
      createOpeningHours().map((h) => ({
        ...h,
        id: `${siteId}-${h.weekday}`,
        site_id: siteId,
        is_closed: closedWeekdays.includes(h.weekday),
      }));

    it('uses only the employee schedule site holidays and opening hours (ignores other sites)', async () => {
      const wienSchedule = {
        ...createEmployeeSchedule()[0],
        site_id: 'site-wien',
      };
      mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([
        wienSchedule,
      ]);
      mockPrisma.workshopOpeningHour.findMany.mockResolvedValue(
        makeHours('site-wien', [6, 7]),
      );
      // 2027-04-05 (Mon) closed in Graz only; 2027-04-06 (Tue) closed in Wien only.
      mockPrisma.workshopHoliday.findMany.mockResolvedValue([
        makeHoliday('h-graz', 'site-graz', '2027-04-05'),
        makeHoliday('h-wien', 'site-wien', '2027-04-06'),
      ]);

      const result = await service.countChargeable(
        't1',
        'emp-1',
        '2027-04-05',
        '2027-04-09',
        'Europe/Vienna',
        makeHours('site-main', [6, 7]),
        [],
      );

      // Mon 05.04. is NOT closed in Wien, Tue 06.04. IS closed in Wien -> 4 workdays (4 * 540 = 2160)
      expect(result).toEqual({
        minutes: 4 * 540,
        workdays: 4,
        missingHolidayYear: null,
      });
      expect(mockPrisma.workshopOpeningHour.findMany).toHaveBeenCalledWith({
        where: { tenant_id: 't1', site_id: { in: ['site-wien'] } },
        orderBy: { weekday: 'asc' },
      });
      expect(mockPrisma.workshopHoliday.findMany).toHaveBeenCalledWith({
        where: { tenant_id: 't1', site_id: { in: ['site-wien'] } },
      });
    });

    it('switches site calendar mid-range when employee work schedule site_id changes', async () => {
      const wienSchedule = {
        ...createEmployeeSchedule()[0],
        id: 'sched-wien',
        site_id: 'site-wien',
        effective_from: new Date('2027-01-01T00:00:00.000Z'),
      };
      const grazSchedule = {
        ...createEmployeeSchedule()[0],
        id: 'sched-graz',
        site_id: 'site-graz',
        effective_from: new Date('2027-04-07T00:00:00.000Z'),
      };
      mockPrisma.employeeWorkSchedule.findMany.mockResolvedValue([
        wienSchedule,
        grazSchedule,
      ]);
      // Wien is open Mon-Fri; Graz is additionally closed on Fridays (weekday 5).
      mockPrisma.workshopOpeningHour.findMany.mockResolvedValue([
        ...makeHours('site-wien', [6, 7]),
        ...makeHours('site-graz', [5, 6, 7]),
      ]);
      // 2027-04-05 (Mon) closed in Graz only; 2027-04-06 (Tue) closed in Wien only;
      // 2027-04-08 (Thu) closed in Graz only.
      mockPrisma.workshopHoliday.findMany.mockResolvedValue([
        makeHoliday('h-graz-mon', 'site-graz', '2027-04-05'),
        makeHoliday('h-wien-tue', 'site-wien', '2027-04-06'),
        makeHoliday('h-graz-thu', 'site-graz', '2027-04-08'),
      ]);

      const result = await service.countChargeable(
        't1',
        'emp-1',
        '2027-04-05',
        '2027-04-09',
        'Europe/Vienna',
        makeHours('site-main', [6, 7]),
        [],
      );

      // Mon 05.04 (Wien, open) -> +540
      // Tue 06.04 (Wien, holiday) -> 0
      // Wed 07.04 (Graz, open) -> +540
      // Thu 08.04 (Graz, holiday) -> 0
      // Fri 09.04 (Graz, closed weekday) -> 0
      expect(result).toEqual({
        minutes: 2 * 540,
        workdays: 2,
        missingHolidayYear: null,
      });
    });
  });
});
