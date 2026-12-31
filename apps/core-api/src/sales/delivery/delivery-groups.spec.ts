import { describe, expect, it } from '@jest/globals';
import { monthRange, pageAt, pagesOf } from './delivery-groups.js';

const groups = (...counts: number[]) =>
  counts.map((deliveryCount, id) => ({ id, deliveryCount }));

const sizes = (counts: number[], maxGroups: number) =>
  pagesOf(groups(...counts), maxGroups).map((page) =>
    page.map((group) => group.deliveryCount),
  );

describe('pages of delivery groups (AUT-4540)', () => {
  it('holds every group exactly once, in its order', () => {
    const all = groups(...Array.from({ length: 123 }, (_, id) => id * 10));
    expect(pagesOf(all, 50).flat()).toEqual(all);
  });

  it('starts a new page at the limit of groups', () => {
    expect(sizes([1, 1, 1], 2)).toEqual([[1, 1], [1]]);
  });

  it('starts a new page at 2,000 deliveries and never divides a group', () => {
    expect(sizes([1500, 500, 1], 50)).toEqual([[1500, 500], [1]]);
    expect(sizes([1, 2500, 1], 50)).toEqual([[1], [2500], [1]]);
  });

  it('answers with the last page when a later one is wanted', () => {
    const pages = pagesOf(groups(1, 2, 3), 2);
    expect(pageAt(pages, 1).groups).toHaveLength(2);
    expect(pageAt(pages, 9)).toEqual({
      page: 2,
      pageCount: 2,
      groups: [{ id: 2, deliveryCount: 3 }],
    });
  });

  it('has one empty page without groups', () => {
    expect(pageAt(pagesOf([], 50), 3)).toEqual({
      page: 1,
      pageCount: 1,
      groups: [],
    });
  });

  it('ends a month on the first day of the next one', () => {
    expect(monthRange('2026-12')).toEqual({
      gte: new Date('2026-12-01T00:00:00.000Z'),
      lt: new Date('2027-01-01T00:00:00.000Z'),
    });
  });
});
