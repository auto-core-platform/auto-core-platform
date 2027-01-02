import { describe, expect, it } from 'vitest';
import { siteDay } from '../common/i18n/vienna-date-time.js';
import {
  buildLoanerDriverRows,
  loanerAbroadColumns,
} from './loaner-drivers.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const now = new Date();
const day = (offset: number) =>
  siteDay(new Date(now.getTime() + offset * DAY_MS));

const daughter = {
  name: 'Anna Beispiel',
  addressStreet: 'Ringstraße 1',
  addressZip: '1010',
  addressCity: 'Wien',
  licenceClass: 'B',
  licenceValidUntil: day(30),
};

const codeOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as { getResponse(): { code: string } }).getResponse().code;
  }
  return null;
};

describe('buildLoanerDriverRows (AUT-3990)', () => {
  it('stores no name or address for the customer', () => {
    const [row] = buildLoanerDriverRows(
      [{ ...daughter, isCustomer: true }],
      now,
    );
    expect(row).toMatchObject({
      position: 0,
      is_customer: true,
      name: null,
      address_street: null,
      address_city: null,
      licence_class: 'B',
    });
  });

  it('keeps name, address, class and validity of another driver and of further drivers', () => {
    const rows = buildLoanerDriverRows(
      [daughter, { ...daughter, name: 'Ben Beispiel' }],
      now,
    );
    expect(rows.map((r) => [r.position, r.is_customer, r.name])).toEqual([
      [0, false, 'Anna Beispiel'],
      [1, false, 'Ben Beispiel'],
    ]);
    expect(rows[0]).toMatchObject({
      address_street: 'Ringstraße 1',
      address_zip: '1010',
      address_city: 'Wien',
      licence_valid_until: new Date(`${day(30)}T00:00:00.000Z`),
      licence_no_expiry: false,
    });
  });

  it.each(['name', 'addressStreet', 'addressZip', 'addressCity'] as const)(
    'refuses a driver other than the customer without %s',
    (field) => {
      expect(
        codeOf(() =>
          buildLoanerDriverRows([{ ...daughter, [field]: '' }], now),
        ),
      ).toBe('LOANER_DRIVER_DETAILS_REQUIRED');
    },
  );

  it('does not accept a further driver as "the customer" to skip name and address', () => {
    expect(
      codeOf(() =>
        buildLoanerDriverRows(
          [daughter, { isCustomer: true, licenceNoExpiry: true }],
          now,
        ),
      ),
    ).toBe('LOANER_DRIVER_DETAILS_REQUIRED');
  });

  it('refuses an expired licence, also of a further driver', () => {
    expect(
      codeOf(() =>
        buildLoanerDriverRows(
          [daughter, { ...daughter, licenceValidUntil: day(-1) }],
          now,
        ),
      ),
    ).toBe('LOANER_LICENCE_EXPIRED');
  });

  it('accepts a licence on its expiry day', () => {
    expect(
      buildLoanerDriverRows([{ ...daughter, licenceValidUntil: day(0) }], now),
    ).toHaveLength(1);
  });

  it('accepts "no expiry" and ignores a date sent with it', () => {
    const [row] = buildLoanerDriverRows(
      [{ ...daughter, licenceNoExpiry: true, licenceValidUntil: day(-400) }],
      now,
    );
    expect(row).toMatchObject({
      licence_no_expiry: true,
      licence_valid_until: null,
    });
  });

  it('refuses a driver with neither expiry date nor "no expiry"', () => {
    expect(
      codeOf(() =>
        buildLoanerDriverRows(
          [{ ...daughter, licenceValidUntil: undefined }],
          now,
        ),
      ),
    ).toBe('LOANER_LICENCE_VALIDITY_REQUIRED');
  });
});

describe('loanerAbroadColumns (AUT-3990)', () => {
  it('stores the countries only when the trip is permitted', () => {
    expect(
      loanerAbroadColumns({ abroadAllowed: true, abroadCountries: 'Kroatien' }),
    ).toEqual({ abroad_allowed: true, abroad_countries: 'Kroatien' });
    expect(loanerAbroadColumns({ abroadCountries: 'Kroatien' })).toEqual({
      abroad_allowed: false,
      abroad_countries: null,
    });
  });

  it('refuses a permitted trip without countries', () => {
    expect(codeOf(() => loanerAbroadColumns({ abroadAllowed: true }))).toBe(
      'LOANER_ABROAD_COUNTRIES_REQUIRED',
    );
  });
});
