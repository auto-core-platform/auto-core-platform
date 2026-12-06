import { computePickerlNextSuggestion } from './compute-pickerl-next-suggestion.js';

const utc = (value: string) => new Date(`${value}T00:00:00.000Z`);
const plaque = (year: number, month: number) => ({
  plaketten_valid_until_year: year,
  plaketten_valid_until_month: month,
});

describe('computePickerlNextSuggestion', () => {
  it('returns null without first registration', () => {
    expect(
      computePickerlNextSuggestion(null, [], utc('2026-12-06')),
    ).toBeNull();
  });

  it.each([
    {
      name: '11 year old vehicle without records: inspection year + 1 (3-2-1)',
      reg: '2015-06-10',
      records: [],
      on: '2026-12-06',
      expected: {
        year: 2027,
        month: 12,
        reason: 'ANNUAL_BY_VEHICLE_AGE',
        interval_years: 1,
        annual_from_age_years: 5,
        inspected_on: '2026-12-06',
      },
    },
    {
      name: 'inside +4 months tolerance keeps the plaque month',
      reg: '2015-06-10',
      records: [plaque(2026, 8)],
      on: '2026-12-06',
      expected: {
        year: 2027,
        month: 8,
        reason: 'TOLERANCE_MONTH_KEPT',
        interval_years: 1,
      },
    },
    {
      name: 'one month before the due month keeps the month',
      reg: '2015-06-10',
      records: [plaque(2027, 1)],
      on: '2026-12-20',
      expected: { year: 2028, month: 1 },
    },
    {
      name: 'after the tolerance the inspection month is used',
      reg: '2015-06-10',
      records: [plaque(2026, 7)],
      on: '2026-12-06',
      expected: { year: 2027, month: 12, reason: 'ANNUAL_BY_VEHICLE_AGE' },
    },
    {
      name: '3-2-1 first inspection after the anniversary day',
      reg: '2020-03-15',
      records: [],
      on: '2023-03-20',
      expected: {
        year: 2025,
        month: 3,
        reason: 'TOLERANCE_MONTH_KEPT',
        interval_years: 2,
      },
    },
    {
      name: '3-2-1 first inspection early inside the -1 month tolerance',
      reg: '2020-03-15',
      records: [],
      on: '2023-02-20',
      expected: { year: 2025, month: 3, interval_years: 2 },
    },
    {
      name: '3-2-1 early first inspection outside the tolerance window',
      reg: '2020-03-15',
      records: [],
      on: '2023-01-10',
      expected: {
        year: 2025,
        month: 1,
        reason: 'INTERVAL_FROM_INSPECTION',
        interval_years: 2,
      },
    },
    {
      name: 'KFG 42 early first inspection outside the tolerance window',
      reg: '2027-06-10',
      records: [],
      on: '2031-01-10',
      expected: {
        year: 2033,
        month: 1,
        reason: 'INTERVAL_FROM_INSPECTION',
        interval_years: 2,
      },
    },
    {
      name: '3-2-1 second inspection is followed by the annual interval',
      reg: '2020-03-15',
      records: [plaque(2025, 3)],
      on: '2025-03-10',
      expected: { year: 2026, month: 3, interval_years: 1 },
    },
    {
      name: '3-2-1 outside tolerance uses the inspection month',
      reg: '2023-03-15',
      records: [],
      on: '2026-10-01',
      expected: {
        year: 2028,
        month: 10,
        reason: 'INTERVAL_FROM_INSPECTION',
        interval_years: 2,
      },
    },
    {
      name: 'KFG 42 first inspection after the registration day',
      reg: '2027-06-10',
      records: [],
      on: '2031-06-12',
      expected: {
        year: 2033,
        month: 6,
        interval_years: 2,
        reason: 'TOLERANCE_MONTH_KEPT',
      },
    },
    {
      name: 'KFG 42 old vehicle inside tolerance keeps the month',
      reg: '2015-06-10',
      records: [plaque(2027, 12)],
      on: '2027-09-01',
      expected: {
        year: 2028,
        month: 12,
        reason: 'TOLERANCE_MONTH_KEPT',
        interval_years: 1,
      },
    },
    {
      name: 'KFG 42 old vehicle outside tolerance uses the inspection month',
      reg: '2015-06-10',
      records: [plaque(2027, 12)],
      on: '2027-07-01',
      expected: {
        year: 2028,
        month: 7,
        reason: 'ANNUAL_BY_VEHICLE_AGE',
        annual_from_age_years: 10,
      },
    },
  ])('$name', ({ reg, records, on, expected }) => {
    expect(
      computePickerlNextSuggestion(utc(reg), records, utc(on)),
    ).toMatchObject(expected);
  });

  it('3-2-1 first inspection in the due month before the anniversary day', () => {
    expect(
      computePickerlNextSuggestion(utc('2020-03-15'), [], utc('2023-03-10')),
    ).toMatchObject({ year: 2025, month: 3, interval_years: 2 });
  });

  it('KFG 42 first inspection early inside the -4 months tolerance', () => {
    expect(
      computePickerlNextSuggestion(utc('2027-06-10'), [], utc('2031-06-05')),
    ).toMatchObject({ year: 2033, month: 6, interval_years: 2 });
  });

  it('2027 transition: late end capped at November 2027 (due 08/2027, inspected 12/2027)', () => {
    expect(
      computePickerlNextSuggestion(utc('2015-06-10'), [plaque(2027, 8)], utc('2027-12-15')),
    ).toMatchObject({
        year: 2028,
        month: 12,
        reason: 'ANNUAL_BY_VEHICLE_AGE',
      });
  });

  it('2027 transition: still inside tolerance in November 2027', () => {
    expect(
      computePickerlNextSuggestion(utc('2015-06-10'), [plaque(2027, 8)], utc('2027-11-20')),
    ).toMatchObject({
        year: 2028,
        month: 8,
        reason: 'TOLERANCE_MONTH_KEPT',
      });
  });
});
