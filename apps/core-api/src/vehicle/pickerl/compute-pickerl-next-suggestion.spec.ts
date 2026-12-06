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

  it('suggests inspection year + 1 for an 11 year old vehicle (3-2-1)', () => {
    const result = computePickerlNextSuggestion(
      utc('2015-06-10'),
      [],
      utc('2026-12-06'),
    );
    expect(result).toMatchObject({
      year: 2027,
      month: 12,
      reason: 'ANNUAL_BY_VEHICLE_AGE',
      interval_years: 1,
      annual_from_age_years: 5,
      inspected_on: '2026-12-06',
    });
  });

  it('keeps the plaque month when inspected inside the +4 months tolerance', () => {
    const result = computePickerlNextSuggestion(
      utc('2015-06-10'),
      [plaque(2026, 8)],
      utc('2026-12-06'),
    );
    expect(result).toMatchObject({
      year: 2027,
      month: 8,
      reason: 'TOLERANCE_MONTH_KEPT',
      interval_years: 1,
    });
  });

  it('keeps the month when inspected one month before the due month', () => {
    const result = computePickerlNextSuggestion(
      utc('2015-06-10'),
      [plaque(2027, 1)],
      utc('2026-12-20'),
    );
    expect(result).toMatchObject({ year: 2028, month: 1 });
  });

  it('uses the inspection month once the tolerance has passed', () => {
    const result = computePickerlNextSuggestion(
      utc('2015-06-10'),
      [plaque(2026, 7)],
      utc('2026-12-06'),
    );
    expect(result).toMatchObject({
      year: 2027,
      month: 12,
      reason: 'ANNUAL_BY_VEHICLE_AGE',
    });
  });

  it('follows 3-2-1 for a young vehicle by number of inspections', () => {
    const first = computePickerlNextSuggestion(
      utc('2020-03-15'),
      [],
      utc('2023-03-20'),
    );
    expect(first).toMatchObject({
      year: 2025,
      month: 3,
      reason: 'TOLERANCE_MONTH_KEPT',
      interval_years: 2,
    });

    const second = computePickerlNextSuggestion(
      utc('2020-03-15'),
      [plaque(2025, 3)],
      utc('2025-03-10'),
    );
    expect(second).toMatchObject({ year: 2026, month: 3, interval_years: 1 });
  });

  it('uses the interval from the inspection date outside tolerance for a young vehicle', () => {
    const result = computePickerlNextSuggestion(
      utc('2023-03-15'),
      [],
      utc('2026-10-01'),
    );
    expect(result).toMatchObject({
      year: 2028,
      month: 10,
      reason: 'INTERVAL_FROM_INSPECTION',
      interval_years: 2,
    });
  });

  it('applies the KFG 42 rule set (4-2-2-2-1, -4/0 tolerance) from 2027-05-19', () => {
    const young = computePickerlNextSuggestion(
      utc('2027-06-10'),
      [],
      utc('2031-06-12'),
    );
    expect(young).toMatchObject({
      year: 2033,
      month: 6,
      interval_years: 2,
      reason: 'TOLERANCE_MONTH_KEPT',
    });

    const old = computePickerlNextSuggestion(
      utc('2015-06-10'),
      [plaque(2027, 12)],
      utc('2027-09-01'),
    );
    expect(old).toMatchObject({
      year: 2028,
      month: 12,
      reason: 'TOLERANCE_MONTH_KEPT',
      interval_years: 1,
    });

    const outside = computePickerlNextSuggestion(
      utc('2015-06-10'),
      [plaque(2027, 12)],
      utc('2027-07-01'),
    );
    expect(outside).toMatchObject({
      year: 2028,
      month: 7,
      reason: 'ANNUAL_BY_VEHICLE_AGE',
      annual_from_age_years: 10,
    });
  });
});
