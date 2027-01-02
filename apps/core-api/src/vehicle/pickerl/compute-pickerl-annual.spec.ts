import { describe, expect, it } from 'vitest';
import { computePickerlDue } from './compute-pickerl-due.js';
import { computePickerlNextSuggestion } from './compute-pickerl-next-suggestion.js';

const at = (iso: string) => new Date(`${iso}T12:00:00.000Z`);
const taxi = {
  first_registration_date: '2025-12-05',
  pickerl_annual: true,
};
const record = (year: number, month: number) => ({
  inspected_on: `${year - 1}-${String(month).padStart(2, '0')}-10`,
  plaketten_valid_until_year: year,
  plaketten_valid_until_month: month,
});

describe('annual Pickerl vehicles (AUT-3664)', () => {
  it.each([
    ['2026-08-31', 'OK'],
    ['2026-09-01', 'DUE_SOON'],
    ['2026-12-31', 'DUE_SOON'],
    ['2027-01-01', 'OVERDUE'],
  ])('is due 12/2026 and on %s has status %s', (day, status) => {
    const result = computePickerlDue(taxi, [], at(day));

    expect(result.due_month).toBe('2026-12');
    expect(result.status).toBe(status);
    expect(result.latest_valid_until).toBe('2026-12-31');
  });

  it('allows four months before and none after from 19.05.2027', () => {
    const records = [record(2027, 12)];

    expect(computePickerlDue(taxi, records, at('2027-07-31')).status).toBe(
      'OK',
    );
    expect(computePickerlDue(taxi, records, at('2027-08-01')).status).toBe(
      'DUE_SOON',
    );
    expect(computePickerlDue(taxi, records, at('2028-01-01')).status).toBe(
      'OVERDUE',
    );
  });

  it('does not get the 2027 transition extension', () => {
    const records = [record(2027, 3)];
    const annual = computePickerlDue(taxi, records, at('2027-04-01'));

    expect(annual.status).toBe('OVERDUE');
    expect(annual.latest_valid_until).toBe('2027-03-31');
    expect(annual.warnings.map((warning) => warning.code)).toEqual([
      'WKO_GUIDANCE_NOT_RIS_VERIFIED',
    ]);
  });

  it('turns UNKNOWN without a record once the second due month is over', () => {
    expect(computePickerlDue(taxi, [], at('2027-12-31')).status).toBe(
      'OVERDUE',
    );
    const later = computePickerlDue(taxi, [], at('2028-01-01'));
    expect(later.status).toBe('UNKNOWN');
    expect(later.due_month).toBeNull();
  });

  it('leaves an ordinary car unchanged', () => {
    const car = { first_registration_date: '2025-12-05' };
    const result = computePickerlDue(car, [], at('2026-12-31'));

    expect(result.due_month).toBe('2028-12');
    expect(result.status).toBe('OK');
  });

  it('suggests one year, keeping the month inside the window', () => {
    const inside = computePickerlNextSuggestion(
      at('2025-12-05'),
      [],
      at('2026-10-15'),
      null,
      true,
    );
    expect(inside).toMatchObject({
      year: 2027,
      month: 12,
      interval_years: 1,
      reason: 'TOLERANCE_MONTH_KEPT',
    });

    const late = computePickerlNextSuggestion(
      at('2025-12-05'),
      [],
      at('2027-02-10'),
      null,
      true,
    );
    expect(late).toMatchObject({
      year: 2028,
      month: 2,
      interval_years: 1,
      reason: 'ANNUAL_VEHICLE',
      annual_from_age_years: null,
    });
  });
});
