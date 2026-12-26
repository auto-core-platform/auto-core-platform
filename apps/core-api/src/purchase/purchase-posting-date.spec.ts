import {
  resolvePostingDate,
  savedPostingDate,
} from './purchase-posting-date.js';

/** AUT-4613: which day a supplier bill or credit is booked on. */
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const LOCK = day('2026-01-31');

describe('resolvePostingDate', () => {
  it('books an open document date as it is', () => {
    expect(resolvePostingDate(day('2026-02-03'), null, LOCK)).toEqual(
      day('2026-02-03'),
    );
  });

  it('moves a locked document date to the first open day', () => {
    expect(resolvePostingDate(day('2026-01-28'), null, LOCK)).toEqual(
      day('2026-02-01'),
    );
  });

  it('refuses a chosen day in the locked period', () => {
    expect(() =>
      resolvePostingDate(day('2026-01-28'), day('2026-01-31'), LOCK),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'FISCAL_PERIOD_LOCKED' }),
      }),
    );
  });

  it('refuses a chosen day before the document date', () => {
    expect(() =>
      resolvePostingDate(day('2026-02-10'), day('2026-02-09'), null),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'PURCHASE_POSTING_DATE_BEFORE_DOCUMENT_DATE',
        }),
      }),
    );
  });
});

describe('savedPostingDate', () => {
  const stored = day('2026-02-05');

  it('stores a chosen day', () => {
    expect(savedPostingDate('2026-02-10', stored, day('2026-01-28'))).toEqual(
      day('2026-02-10'),
    );
  });

  it('keeps the stored day when the save does not name one', () => {
    expect(savedPostingDate(undefined, stored, day('2026-01-28'))).toEqual(
      stored,
    );
  });

  it('drops the stored day once the bill date moved past it, or on null', () => {
    expect(savedPostingDate(undefined, stored, day('2026-02-06'))).toBeNull();
    expect(savedPostingDate(null, stored, day('2026-01-28'))).toBeNull();
  });
});
