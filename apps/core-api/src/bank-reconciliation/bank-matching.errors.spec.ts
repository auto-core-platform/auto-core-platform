import { assertBankBookingNotFuture } from './bank-matching.errors.js';

const NOW = new Date('2026-12-14T23:30:00.000Z'); // 00:30 on 15.12. in Vienna

describe('assertBankBookingNotFuture (AUT-2594)', () => {
  it.each(['2026-12-15', '2026-12-14', '2026-01-01'])(
    'allows a booking dated %s (today in Vienna or earlier)',
    (day) => {
      expect(() =>
        assertBankBookingNotFuture(new Date(`${day}T00:00:00.000Z`), NOW),
      ).not.toThrow();
    },
  );

  it('refuses a booking dated after today with BANK_BOOKING_DATE_IN_FUTURE', () => {
    expect(() =>
      assertBankBookingNotFuture(new Date('2026-12-16T00:00:00.000Z'), NOW),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'BANK_BOOKING_DATE_IN_FUTURE',
        }),
      }),
    );
  });
});
