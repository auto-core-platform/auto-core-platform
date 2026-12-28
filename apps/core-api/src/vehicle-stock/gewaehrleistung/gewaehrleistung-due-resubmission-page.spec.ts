import { describe, expect, it } from '@jest/globals';
import {
  fetchResubmissionOrderedPage,
  type DuePageRequest,
} from './gewaehrleistung-due-resubmission-page.js';

const laterWhere = { sale_number: 'later' };

/** Two segments of ids; a cursor is the number of rows already served of its segment. */
function segments(now: string[], later: string[]) {
  const requests: DuePageRequest[] = [];
  const fetchPage = (request: DuePageRequest) => {
    requests.push(request);
    const all = request.segment === 'later' ? later : now;
    const from = Number(request.cursor ?? 0);
    const to = from + request.limit;
    return Promise.resolve({
      data: all.slice(from, to),
      meta: {
        limit: request.limit,
        hasNextPage: to < all.length,
        nextCursor: to < all.length ? String(to) : null,
      },
    });
  };
  return { fetchPage, requests };
}

async function pageAll(now: string[], later: string[], limit: number) {
  const { fetchPage } = segments(now, later);
  const pages: string[][] = [];
  let cursor: string | undefined;
  do {
    const page = await fetchResubmissionOrderedPage(fetchPage, {
      baseWhere: {},
      laterWhere,
      cursor,
      limit,
    });
    expect(page.meta.limit).toBe(limit);
    expect(page.meta.hasNextPage).toBe(page.meta.nextCursor !== null);
    pages.push(page.data);
    cursor = page.meta.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return pages;
}

describe('fetchResubmissionOrderedPage (AUT-3672)', () => {
  it.each([1, 2, 3, 4, 10])(
    'serves the waiting cases last, each once, with page size %i',
    async (limit) => {
      const pages = await pageAll(['a', 'b', 'c'], ['x', 'y'], limit);
      expect(pages.flat()).toEqual(['a', 'b', 'c', 'x', 'y']);
      expect(pages.every((page) => page.length <= limit)).toBe(true);
    },
  );

  it('needs no second page without waiting cases', async () => {
    expect(await pageAll(['a', 'b'], [], 2)).toEqual([['a', 'b']]);
    expect(await pageAll([], [], 2)).toEqual([[]]);
    expect(await pageAll([], ['x'], 2)).toEqual([['x']]);
  });

  it('keeps the given order as one plain page without a waiting filter', async () => {
    const { fetchPage, requests } = segments(['a'], ['x']);
    const page = await fetchResubmissionOrderedPage(fetchPage, {
      baseWhere: {},
      laterWhere: undefined,
      cursor: undefined,
      limit: 5,
    });
    expect(page.data).toEqual(['a']);
    expect(requests).toEqual([{ where: {}, cursor: undefined, limit: 5 }]);
  });
});
