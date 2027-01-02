import { describe, expect, it } from 'vitest';
import {
  parseApiKeyExpiry,
  resolveApiKeyMaxLifetimeDays,
} from './api-key-expiry.js';

const NOW = new Date('2026-12-14T10:00:00.000Z');

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as { getResponse(): { code: string } }).getResponse().code;
  }
  return null;
};

describe('parseApiKeyExpiry (AUT-2594)', () => {
  it.each(['2027-02-30', '2027-04-31', '2027-02-29'])(
    'rejects the impossible day %s with DATE_INVALID',
    (value) => {
      expect(codeOf(() => parseApiKeyExpiry(value, NOW))).toBe('DATE_INVALID');
    },
  );

  it('takes a plain date as the end of that day in Vienna', () => {
    expect(parseApiKeyExpiry('2027-12-31', NOW, 800)?.toISOString()).toBe(
      '2027-12-31T22:59:59.999Z',
    );
    expect(parseApiKeyExpiry('2027-06-30', NOW, 800)?.toISOString()).toBe(
      '2027-06-30T21:59:59.999Z',
    );
  });

  it('keeps a timestamp unchanged', () => {
    expect(
      parseApiKeyExpiry('2027-03-01T08:30:00.000Z', NOW)?.toISOString(),
    ).toBe('2027-03-01T08:30:00.000Z');
  });

  it('rejects a past date and a past timestamp', () => {
    expect(codeOf(() => parseApiKeyExpiry('2026-12-13', NOW))).toBe(
      'API_KEY_EXPIRY_INVALID',
    );
    expect(
      codeOf(() => parseApiKeyExpiry('2026-12-14T09:00:00.000Z', NOW)),
    ).toBe('API_KEY_EXPIRY_INVALID');
  });

  it('rejects an expiry in two years but allows one inside the limit', () => {
    expect(codeOf(() => parseApiKeyExpiry('2028-12-14', NOW))).toBe(
      'API_KEY_EXPIRY_TOO_LONG',
    );
    expect(parseApiKeyExpiry('2027-12-01', NOW)).toBeInstanceOf(Date);
  });

  it('accepts the UI default "12 Monate" (same day next year, 23:59:59 local)', () => {
    // Vienna 2026-12-16 10:00 -> UI sends 2027-12-16 23:59:59 Vienna = 22:59:59Z, 365 days and 13 hours ahead.
    const now = new Date('2026-12-16T09:00:00.000Z');
    expect(parseApiKeyExpiry('2027-12-16T22:59:59.000Z', now)).toBeInstanceOf(
      Date,
    );
    expect(parseApiKeyExpiry('2027-12-16', now)).toBeInstanceOf(Date);
    expect(codeOf(() => parseApiKeyExpiry('2027-12-17', now))).toBe(
      'API_KEY_EXPIRY_TOO_LONG',
    );
  });

  it('gives a key without expiry the latest allowed expiry instead of unlimited', () => {
    expect(parseApiKeyExpiry(undefined, NOW)?.toISOString()).toBe(
      '2027-12-14T22:59:59.999Z',
    );
    expect(parseApiKeyExpiry(undefined, NOW, 30)?.toISOString()).toBe(
      '2027-01-13T22:59:59.999Z',
    );
  });
});

describe('resolveApiKeyMaxLifetimeDays', () => {
  it('defaults to 365 and follows a valid setting', () => {
    expect(resolveApiKeyMaxLifetimeDays(undefined)).toBe(365);
    expect(resolveApiKeyMaxLifetimeDays('abc')).toBe(365);
    expect(resolveApiKeyMaxLifetimeDays('-3')).toBe(365);
    expect(resolveApiKeyMaxLifetimeDays('90')).toBe(90);
  });
});
