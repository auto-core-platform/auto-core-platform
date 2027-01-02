import { describe, expect, it } from 'vitest';
import {
  statutoryRetainUntil,
  statutoryRetentionYears,
} from './statutory-retention.js';

describe('statutory retention', () => {
  it.each([
    ['AT', 'BOOKS_AND_ACCOUNTS', 7],
    ['AT', 'BOOKING_VOUCHER', 7],
    ['AT', 'BUSINESS_LETTER', 7],
    ['DE', 'BOOKS_AND_ACCOUNTS', 10],
    ['DE', 'BOOKING_VOUCHER', 8],
    ['DE', 'BUSINESS_LETTER', 6],
  ] as const)('keeps %s %s for %i years', (country, category, years) => {
    expect(statutoryRetentionYears(category, country)).toBe(years);
  });

  it('takes the longest period when the country is unknown', () => {
    expect(statutoryRetentionYears('BOOKS_AND_ACCOUNTS', null)).toBe(10);
    expect(statutoryRetentionYears('BOOKING_VOUCHER', null)).toBe(8);
    expect(statutoryRetentionYears('BUSINESS_LETTER', null)).toBe(7);
  });

  it('starts with the end of the document year', () => {
    expect(statutoryRetainUntil('2017-01-01', 'BOOKING_VOUCHER', 'DE')).toBe(
      '2025-12-31',
    );
    expect(statutoryRetainUntil('2017-12-31', 'BOOKING_VOUCHER', 'DE')).toBe(
      '2025-12-31',
    );
  });
});
