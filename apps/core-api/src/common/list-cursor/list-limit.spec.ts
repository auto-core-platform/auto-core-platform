import { parseListLimit, parseListPage } from './list-limit.js';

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

describe('parseListPage (AUT-2538)', () => {
  it.each([
    [undefined, 25, 1],
    ['3', 25, 3],
    ['400', 25, 400],
  ])('WHEN page is %p with limit %d THEN %d', (raw, limit, expected) => {
    expect(parseListPage(raw, limit)).toBe(expected);
  });

  it.each(['0', '-1', 'abc', '', '1.5', '401', '999999999999'])(
    'WHEN page is %p THEN 400 LIST_PAGE_INVALID',
    (raw) => {
      expect(() => parseListPage(raw, 25)).toThrow(
        expect.objectContaining({
          status: 400,
          response: expect.objectContaining({ code: 'LIST_PAGE_INVALID' }),
        }),
      );
    },
  );
});
