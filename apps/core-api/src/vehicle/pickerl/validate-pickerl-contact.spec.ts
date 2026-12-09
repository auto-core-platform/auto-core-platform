import {
  assertPickerlContactDueMonth,
  assertPickerlContactTimestamp,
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
    it('accepts now and a small clock skew', () => {
      for (const offsetMs of [0, 60_000]) {
        expect(
          codeOf(() =>
            assertPickerlContactTimestamp({
              contactedAt: new Date(now.getTime() + offsetMs),
              now,
              currentDueMonth: '2026-10',
            }),
          ),
        ).toBeNull();
      }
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

    it('accepts current, previous (12 months earlier) and null', () => {
      for (const value of ['2026-10', '2025-10', null]) {
        expect(
          codeOf(() => assertPickerlContactDueMonth(value, '2026-10')),
        ).toBeNull();
      }
    });

    it('wraps the year for January', () => {
      expect(
        codeOf(() => assertPickerlContactDueMonth('2025-01', '2026-01')),
      ).toBeNull();
    });

    it('rejects any month when the vehicle has no due month', () => {
      expect(codeOf(() => assertPickerlContactDueMonth('2026-10', null))).toBe(
        'PICKERL_DUE_MONTH_INVALID',
      );
    });
  });
});
