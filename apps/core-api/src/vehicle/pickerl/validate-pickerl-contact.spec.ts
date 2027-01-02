import { describe, expect, it } from 'vitest';
import {
  assertPickerlContactDueMonth,
  assertPickerlContactTimestamp,
  resolvePreviousPickerlDueMonth,
} from './validate-pickerl-contact.js';

describe('validate-pickerl-contact', () => {
  const now = new Date('2026-10-13T12:00:00.000Z');

  const codeOf = (fn: () => void) => {
    try {
      fn();
    } catch (error) {
      return (error as { getResponse: () => { code: string } }).getResponse()
        .code;
    }
    return null;
  };

  describe('assertPickerlContactTimestamp', () => {
    it.each([0, 60_000])('accepts now plus %i ms of clock skew', (offsetMs) => {
      expect(
        codeOf(() =>
          assertPickerlContactTimestamp({
            contactedAt: new Date(now.getTime() + offsetMs),
            now,
            currentDueMonth: '2026-10',
          }),
        ),
      ).toBeNull();
    });

    it('accepts a recent contact when the due month is more than 12 months ahead', () => {
      expect(
        codeOf(() =>
          assertPickerlContactTimestamp({
            contactedAt: new Date('2026-10-01T00:00:00Z'),
            now,
            currentDueMonth: '2028-11',
          }),
        ),
      ).toBeNull();
    });

    it('anchors the lower bound at the current month for a far due month', () => {
      const check = (iso: string) =>
        codeOf(() =>
          assertPickerlContactTimestamp({
            contactedAt: new Date(iso),
            now,
            currentDueMonth: '2028-11',
          }),
        );
      expect(check('2025-09-30T23:59:59Z')).toBe('PICKERL_CONTACT_TOO_OLD');
      expect(check('2025-10-01T00:00:00Z')).toBeNull();
    });

    it('rejects a future time', () => {
      expect(
        codeOf(() =>
          assertPickerlContactTimestamp({
            contactedAt: new Date('2030-01-01T10:00:00Z'),
            now,
            currentDueMonth: '2026-10',
          }),
        ),
      ).toBe('PICKERL_CONTACT_IN_FUTURE');
    });

    it('rejects more than 12 months before the due month, accepts the boundary', () => {
      const check = (iso: string) =>
        codeOf(() =>
          assertPickerlContactTimestamp({
            contactedAt: new Date(iso),
            now,
            currentDueMonth: '2026-10',
          }),
        );
      expect(check('2025-09-30T23:59:59Z')).toBe('PICKERL_CONTACT_TOO_OLD');
      expect(check('2025-10-01T00:00:00Z')).toBeNull();
    });

    it('skips the lower bound without a due month', () => {
      expect(
        codeOf(() =>
          assertPickerlContactTimestamp({
            contactedAt: new Date('1999-01-01T00:00:00Z'),
            now,
            currentDueMonth: null,
          }),
        ),
      ).toBeNull();
    });
  });

  describe('assertPickerlContactDueMonth', () => {
    it.each(['2026-13', '1999-01', '2026-00', '2027-10', 'abcd-ef'])(
      'rejects %s',
      (value) => {
        expect(
          codeOf(() => assertPickerlContactDueMonth(value, '2026-10')),
        ).toBe('PICKERL_DUE_MONTH_INVALID');
      },
    );

    it.each(['2026-10', '2024-10', null])(
      'accepts %s with a 2-year previous due month',
      (value) => {
        expect(
          codeOf(() =>
            assertPickerlContactDueMonth(value, '2026-10', '2024-10'),
          ),
        ).toBeNull();
      },
    );

    it('rejects the month 12 months earlier when it is not the previous due month', () => {
      expect(
        codeOf(() =>
          assertPickerlContactDueMonth('2025-10', '2026-10', '2024-10'),
        ),
      ).toBe('PICKERL_DUE_MONTH_INVALID');
    });

    it('allows only the current due month without a previous one', () => {
      expect(
        codeOf(() => assertPickerlContactDueMonth('2026-10', '2026-10', null)),
      ).toBeNull();
      expect(
        codeOf(() => assertPickerlContactDueMonth('2025-10', '2026-10', null)),
      ).toBe('PICKERL_DUE_MONTH_INVALID');
    });

    it('wraps the year for January', () => {
      expect(
        codeOf(() =>
          assertPickerlContactDueMonth('2025-01', '2026-01', '2025-01'),
        ),
      ).toBeNull();
    });

    it('rejects any month when the vehicle has no due month', () => {
      expect(codeOf(() => assertPickerlContactDueMonth('2026-10', null))).toBe(
        'PICKERL_DUE_MONTH_INVALID',
      );
    });
  });

  describe('resolvePreviousPickerlDueMonth', () => {
    const record = (inspectedOn: string, year: number, month: number) => ({
      inspected_on: inspectedOn,
      plaketten_valid_until_year: year,
      plaketten_valid_until_month: month,
    });

    it('returns the validity of the second-latest record regardless of order', () => {
      expect(
        resolvePreviousPickerlDueMonth([
          record('2026-06-15', 2028, 6),
          record('2024-06-15', 2026, 6),
        ]),
      ).toBe('2026-06');
    });

    it('returns null with fewer than two records', () => {
      expect(resolvePreviousPickerlDueMonth([])).toBeNull();
      expect(
        resolvePreviousPickerlDueMonth([record('2026-06-15', 2028, 6)]),
      ).toBeNull();
    });
  });
});
