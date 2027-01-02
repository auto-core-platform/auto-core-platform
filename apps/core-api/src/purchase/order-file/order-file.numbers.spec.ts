import { describe, expect, it } from 'vitest';
import {
  nextShortNumber,
  numbersFor,
  storedNumbers,
  type ShortRange,
} from './order-file.numbers.js';

const range = (patch: Partial<ShortRange> = {}): ShortRange => ({
  short_number_from: 500,
  short_number_to: 501,
  last_short_number: null,
  used_short_number: null,
  ...patch,
});
const file = (short_number: number | null, file_counter = 3) => ({
  setting_id: 's',
  file_counter,
  short_number,
});

describe('order file numbers', () => {
  it.each([
    ['a new range starts at its beginning', range(), 500],
    ['a used up range gives none', range({ last_short_number: 501 }), null],
    [
      'a raised end continues after the last number',
      range({ short_number_to: 600, last_short_number: 501 }),
      502,
    ],
    [
      'numbers of stored files are skipped without a last number',
      range({ short_number_to: 600, used_short_number: 501 }),
      502,
    ],
    [
      'a range that does not contain the last number restarts',
      range({
        short_number_from: 100,
        short_number_to: 200,
        last_short_number: 501,
      }),
      100,
    ],
    ['no range', range({ short_number_from: null }), null],
  ])('%s', (_name, input, expected) => {
    expect(nextShortNumber(input)).toBe(expected);
  });

  it('keeps the counter and the short number of an earlier file of the order', () => {
    expect(storedNumbers([file(null), file(500)], 's')).toEqual({
      fileCounter: 3,
      shortNumber: 500,
    });
    expect(storedNumbers([file(500)], 'other')).toBeUndefined();
  });

  it('shows the next short number to an order whose file has none yet', () => {
    const setting = { ...range(), id: 's', last_file_counter: 9 };
    expect(numbersFor([file(null)], setting)).toEqual({
      fileCounter: 3,
      shortNumber: 500,
    });
    expect(numbersFor([], setting)).toEqual({
      fileCounter: 10,
      shortNumber: 500,
    });
  });
});
