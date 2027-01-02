import { describe, expect, it } from 'vitest';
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

describe('computePickerlNextSuggestion for inspected vehicles from 19.05.2027 (AUT-4238)', () => {
  const suggest = (
    reg: string,
    records: ReturnType<typeof plaque>[],
    on: string,
  ) => computePickerlNextSuggestion(utc(reg), records, utc(on));
  const fourRecords = [
    plaque(2024, 9),
    plaque(2025, 9),
    plaque(2026, 9),
    plaque(2027, 9),
  ];

  it('example 1: four inspections give 09/2029, not 09/2028', () => {
    expect(suggest('2019-09-10', fourRecords, '2027-09-15')).toMatchObject({
      year: 2029,
      month: 9,
      interval_years: 2,
    });
  });

  it('example 2: one inspection gives 09/2029, not 09/2030', () => {
    expect(
      suggest('2019-09-10', [plaque(2028, 9)], '2028-09-15'),
    ).toMatchObject({
      year: 2029,
      month: 9,
      reason: 'CAPPED_AT_TENTH_YEAR',
      annual_from_age_years: 10,
    });
  });

  it.each(['2027-09-15', '2028-09-15', '2029-09-15', '2032-09-15'])(
    'does not depend on the number of recorded inspections (%s)',
    (on) => {
      const latest = plaque(Number(on.slice(0, 4)), 9);
      const one = suggest('2019-09-10', [latest], on);
      const five = suggest('2019-09-10', [...fourRecords, latest], on);

      expect(five).toEqual(one);
      expect(suggest('2019-09-10', [], on)).toMatchObject({
        year: one?.year,
        month: one?.month,
      });
    },
  );

  it('is yearly from the tenth year on', () => {
    expect(
      suggest('2019-09-10', [plaque(2029, 9)], '2029-09-15'),
    ).toMatchObject({ year: 2030, month: 9, interval_years: 1 });
  });

  // First registration 09/2019: the tenth year ends 09/2029, the early window starts 05/2029.
  it.each([
    { old: plaque(2029, 6), on: '2029-06-15' },
    { old: plaque(2029, 8), on: '2029-08-15' },
    { old: plaque(2027, 6), on: '2029-05-15' },
  ])(
    'still ends in the tenth year when inspected shortly before it ($on)',
    ({ old, on }) => {
      expect(suggest('2019-09-10', [old], on)).toMatchObject({
        year: 2029,
        month: 9,
        reason: 'CAPPED_AT_TENTH_YEAR',
      });
    },
  );

  it.each([
    { old: plaque(2029, 9), on: '2029-05-15', year: 2030, month: 9 },
    { old: plaque(2029, 10), on: '2029-08-15', year: 2030, month: 10 },
    { old: plaque(2029, 8), on: '2029-09-15', year: 2030, month: 9 },
  ])(
    'is yearly after the tenth-year plaque or from ten years on ($on)',
    ({ old, on, year, month }) => {
      expect(suggest('2019-09-10', [old], on)).toMatchObject({
        year,
        month,
        interval_years: 1,
      });
    },
  );

  it('keeps 3-2-1 on 18.05.2027 and uses two years on 19.05.2027', () => {
    const records = [plaque(2027, 5)];

    expect(suggest('2021-05-10', records, '2027-05-18')).toMatchObject({
      year: 2028,
      interval_years: 1,
    });
    expect(suggest('2021-05-10', records, '2027-05-19')).toMatchObject({
      year: 2029,
      interval_years: 2,
    });
  });

  it('leaves annual vehicles yearly', () => {
    expect(
      computePickerlNextSuggestion(
        utc('2024-09-10'),
        [plaque(2027, 9)],
        utc('2027-09-15'),
        null,
        true,
      ),
    ).toMatchObject({ year: 2028, month: 9, interval_years: 1 });
  });
});
