import { Prisma } from '@prisma/client';
import {
  averageDailyStockValue,
  calculateAvailableHours,
  calculatePartsTurnover,
  calculateProductivity,
  calculateRevenuePerClockedHour,
  calculateUtilisation,
  reportPeriodBounds,
  reportPeriodKey,
  splitLaborIntervalByPeriod,
} from './workshop-kpi-reports.math.js';

describe('workshop KPI report math', () => {
  it('deducts approved leave and closed holidays from scheduled capacity', () => {
    const hours = calculateAvailableHours([
      { scheduledMinutes: 480, approvedLeaveMinutes: 120, workshopClosed: false },
      { scheduledMinutes: 450, approvedLeaveMinutes: 0, workshopClosed: true },
    ]);

    expect(hours.toFixed(2)).toBe('6.00');
  });

  it('returns null utilisation when no hours are available', () => {
    expect(calculateUtilisation(new Prisma.Decimal(0), new Prisma.Decimal(0))).toBeNull();
  });

  it('returns null productivity when no labour was clocked', () => {
    expect(calculateProductivity(new Prisma.Decimal(0), new Prisma.Decimal(0))).toBeNull();
  });

  it('calculates utilisation and productivity as percentages', () => {
    expect(calculateUtilisation(new Prisma.Decimal(6), new Prisma.Decimal(8))?.toFixed(2)).toBe('75.00');
    expect(calculateProductivity(new Prisma.Decimal(5), new Prisma.Decimal(8))?.toFixed(2)).toBe('62.50');
  });

  it('returns null productivity and revenue per clocked hour under 1 h clocked (no 11,288 % outlier)', () => {
    const sold = new Prisma.Decimal(3.4);
    const clocked = new Prisma.Decimal('0.03');
    expect(calculateProductivity(sold, clocked)).toBeNull();
    expect(calculateRevenuePerClockedHour(new Prisma.Decimal(355.58), clocked)).toBeNull();
    expect(calculateProductivity(sold, new Prisma.Decimal('0.99'))).toBeNull();
  });

  it('calculates productivity and revenue per clocked hour from exactly 1 h clocked', () => {
    const one = new Prisma.Decimal(1);
    expect(calculateProductivity(new Prisma.Decimal('0.5'), one)?.toFixed(2)).toBe('50.00');
    expect(calculateRevenuePerClockedHour(new Prisma.Decimal(60), one)?.toFixed(2)).toBe('60.00');
  });

  it('labels dates with ISO week-year at the year boundary', () => {
    expect(reportPeriodKey('2026-12-31', 'week')).toBe('2026-W53');
    expect(reportPeriodKey('2027-01-01', 'week')).toBe('2026-W53');
  });

  it('WHEN the range cuts a week or month short THEN the bounds hold the real days and partial is set', () => {
    expect(reportPeriodBounds('2026-W44', '2026-11-01', '2026-11-30')).toEqual({ start: '2026-11-01', end: '2026-11-01', partial: true });
    expect(reportPeriodBounds('2026-W47', '2026-11-01', '2026-11-30')).toEqual({ start: '2026-11-16', end: '2026-11-22', partial: false });
    expect(reportPeriodBounds('2026-W49', '2026-11-01', '2026-11-30')).toEqual({ start: '2026-11-30', end: '2026-11-30', partial: true });
    expect(reportPeriodBounds('2026-11', '2026-11-01', '2026-11-30')).toEqual({ start: '2026-11-01', end: '2026-11-30', partial: false });
    expect(reportPeriodBounds('2026-11', '2026-11-05', '2026-11-20')).toEqual({ start: '2026-11-05', end: '2026-11-20', partial: true });
    expect(reportPeriodBounds('2026-W53', '2026-12-28', '2027-01-03')).toEqual({ start: '2026-12-28', end: '2027-01-03', partial: false });
  });

  it('WHEN the label is the whole range THEN the bounds are the range and not partial', () => {
    expect(reportPeriodBounds('2026-11-01–2026-11-30', '2026-11-01', '2026-11-30')).toEqual({ start: '2026-11-01', end: '2026-11-30', partial: false });
  });

  it('splits a closed labour interval across tenant-local month boundaries', () => {
    const periods = splitLaborIntervalByPeriod(
      new Date('2026-01-31T22:30:00.000Z'),
      new Date('2026-02-01T02:00:00.000Z'),
      'Europe/Vienna',
      'month',
    );

    expect(periods.map(({ period, hours }) => [period, hours.toFixed(2)])).toEqual([
      ['2026-01', '0.50'],
      ['2026-02', '3.00'],
    ]);
  });

  it('averages historical daily stock value without floating point arithmetic', () => {
    const value = averageDailyStockValue([
      new Prisma.Decimal('100.00'),
      new Prisma.Decimal('200.00'),
      new Prisma.Decimal('300.00'),
    ]);

    expect(value?.toFixed(2)).toBe('200.00');
  });

  it('returns null turnover when average site stock value is zero', () => {
    expect(
      calculatePartsTurnover(new Prisma.Decimal(40), new Prisma.Decimal(0)),
    ).toBeNull();
  });

  it('calculates parts turnover from period issue cost over average historical stock', () => {
    const averageValue = averageDailyStockValue([
      new Prisma.Decimal('100.00'),
      new Prisma.Decimal('300.00'),
    ]);

    expect(calculatePartsTurnover(new Prisma.Decimal('80.00'), averageValue!)?.toFixed(2)).toBe('0.40');
  });
});
