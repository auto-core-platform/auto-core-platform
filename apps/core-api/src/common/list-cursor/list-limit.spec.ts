import { parseListLimit } from './list-limit.js';

const OPTIONS = { defaultLimit: 25, max: 100 };

describe('parseListLimit (AUT-2538)', () => {
  it.each([
    [undefined, 25],
    ['1', 1],
    ['40', 40],
    ['100', 100],
    [7, 7],
  ])('WHEN limit is %p THEN %d', (raw, expected) => {
    expect(parseListLimit(raw, OPTIONS)).toBe(expected);
  });

  it.each(['abc', '0', '-5', '101', '100000', '', ' ', '1.5', '1e2', 'NaN'])(
    'WHEN limit is %p THEN 400 LIST_LIMIT_INVALID, never a silent 200',
    (raw) => {
      expect(() => parseListLimit(raw, OPTIONS)).toThrow(
        expect.objectContaining({
          status: 400,
          response: expect.objectContaining({ code: 'LIST_LIMIT_INVALID' }),
        }),
      );
    },
  );
});
