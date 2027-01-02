import { describe, expect, it } from 'vitest';
import {
  assertClosedExportPeriod,
  assertValidExportDateRange,
  buildExportDocumentDateFilter,
  buildExportInstantFilter,
  exclusiveUtcEndOfDateOnly,
  isExportPeriodClosed,
  resolveFiscalYearStartMonth,
} from './accounting-export-period.js';

describe('resolveFiscalYearStartMonth', () => {
  it.each([
    { profile: 4, settings: 7, expected: 4 },
    { profile: null, settings: 7, expected: 7 },
    { profile: undefined, settings: 7, expected: 7 },
    { profile: null, settings: null, expected: 1 },
    { profile: undefined, settings: undefined, expected: 1 },
  ])(
    'profile $profile, settings $settings -> $expected',
    ({ profile, settings, expected }) => {
      expect(resolveFiscalYearStartMonth(profile, settings)).toBe(expected);
    },
  );
});

describe('accounting-export-period', () => {
  it.each(['2026-02-30', '2026-04-31', '2027-02-29'])(
    'rejects the impossible day %s instead of rolling it over',
    (value) => {
      expect(() => assertValidExportDateRange(value, '2027-12-31')).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({ code: 'EXPORT_INVALID_RANGE' }),
        }),
      );
    },
  );

  it('keeps 29.02. in a leap year valid', () => {
    expect(
      assertValidExportDateRange('2028-02-29', '2028-03-01').dateFrom,
    ).toEqual(new Date('2028-02-29T00:00:00.000Z'));
  });

  it('rejects reversed and cross-year ranges', () => {
    expect(() =>
      assertValidExportDateRange('2026-02-01', '2026-01-31'),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'EXPORT_RANGE_REVERSED' }),
      }),
    );
    expect(() =>
      assertValidExportDateRange('2026-12-01', '2027-01-31'),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'EXPORT_RANGE_CROSSES_FISCAL_YEAR',
          fiscalYearStartMonth: '1',
        }),
      }),
    );
    expect(() =>
      assertValidExportDateRange('2026-06-30', '2026-07-01', 7),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ fiscalYearStartMonth: '7' }),
      }),
    );
  });

  it('uses exclusive UTC end for inclusive date-only ranges', () => {
    const dateTo = new Date('2026-01-31T00:00:00.000Z');
    const filter = buildExportDocumentDateFilter(
      new Date('2026-01-01T00:00:00.000Z'),
      dateTo,
    );

    expect(filter.lt).toEqual(exclusiveUtcEndOfDateOnly(dateTo));
    expect(
      new Date('2026-01-31T12:00:00.000Z') >= filter.gte &&
        new Date('2026-01-31T12:00:00.000Z') < filter.lt,
    ).toBe(true);
    expect(new Date('2026-02-01T00:00:00.000Z') < filter.lt).toBe(false);
  });

  it('requires a closed period through lock date', () => {
    expect(() =>
      assertClosedExportPeriod(new Date('2026-01-31T00:00:00.000Z'), null),
    ).toThrow();
    expect(() =>
      assertClosedExportPeriod(
        new Date('2026-02-01T00:00:00.000Z'),
        new Date('2026-01-31T00:00:00.000Z'),
      ),
    ).toThrow();
    expect(() =>
      assertClosedExportPeriod(
        new Date('2026-01-31T00:00:00.000Z'),
        new Date('2026-01-31T00:00:00.000Z'),
      ),
    ).not.toThrow();
  });

  it('reports whether a period is closed without throwing', () => {
    const lockDate = new Date('2026-01-31T00:00:00.000Z');

    expect(
      isExportPeriodClosed(new Date('2026-01-31T00:00:00.000Z'), null),
    ).toBe(false);
    expect(
      isExportPeriodClosed(new Date('2026-01-31T00:00:00.000Z'), lockDate),
    ).toBe(true);
    expect(
      isExportPeriodClosed(new Date('2026-02-01T00:00:00.000Z'), lockDate),
    ).toBe(false);
  });
});

describe('AUT-2895: buildExportInstantFilter uses Europe/Vienna days', () => {
  it.each([
    [
      'winter month',
      '2026-12-01',
      '2026-12-31',
      '2026-11-30T23:00:00.000Z',
      '2026-12-31T23:00:00.000Z',
    ],
    [
      'summer month',
      '2026-07-01',
      '2026-07-31',
      '2026-06-30T22:00:00.000Z',
      '2026-07-31T22:00:00.000Z',
    ],
    [
      'spring clock change',
      '2026-03-29',
      '2026-03-29',
      '2026-03-28T23:00:00.000Z',
      '2026-03-29T22:00:00.000Z',
    ],
    [
      'autumn clock change',
      '2026-10-25',
      '2026-10-25',
      '2026-10-24T22:00:00.000Z',
      '2026-10-25T23:00:00.000Z',
    ],
  ])('%s', (_label, from, to, gte, lt) => {
    const { dateFrom, dateTo } = assertValidExportDateRange(from, to);

    expect(buildExportInstantFilter(dateFrom, dateTo)).toEqual({
      gte: new Date(gte),
      lt: new Date(lt),
    });
  });
});
