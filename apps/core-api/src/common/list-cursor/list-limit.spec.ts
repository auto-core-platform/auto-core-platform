import { describe, expect, it } from 'vitest';
import { parseListPage } from './list-limit.js';

describe('parseListPage (AUT-2538)', () => {
  it.each([
    [undefined, 25, 1],
    ['3', 25, 3],
    ['400', 25, 400],
  ])('WHEN page is %o with limit %d THEN %d', (raw, limit, expected) => {
    expect(parseListPage(raw, limit)).toBe(expected);
  });

  it.each(['0', '-1', 'abc', '1.5', '401', '999999999999'])(
    'WHEN page is %o THEN 400 INVALID_PAGINATION',
    (raw) => {
      expect(() => parseListPage(raw, 25)).toThrow(
        expect.objectContaining({
          status: 400,
          response: expect.objectContaining({ code: 'INVALID_PAGINATION' }),
        }),
      );
    },
  );
});
