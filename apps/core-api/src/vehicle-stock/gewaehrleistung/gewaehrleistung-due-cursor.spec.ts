import { describe, expect, it } from 'vitest';
import {
  assertNoGewaehrleistungDueOffsetParams,
  buildGewaehrleistungDueCursorWhere,
  gewaehrleistungDueFilterContext,
  resolveGewaehrleistungDueCursorLimit,
  resolveGewaehrleistungDueCursorSort,
} from './gewaehrleistung-due-cursor.js';

describe('Gewährleistung-due cursor helpers', () => {
  it.each([
    [undefined, undefined, 'asc'],
    ['gewaehrleistung_ends_on', undefined, 'asc'],
    ['gewaehrleistung_ends_on', 'desc', 'desc'],
  ] as const)(
    'WHEN sort is (%s, %s) THEN the cursor sort is gewaehrleistung_ends_on %s',
    (sortField, sortDirection, direction) => {
      expect(
        resolveGewaehrleistungDueCursorSort(sortField, sortDirection),
      ).toMatchObject({ field: 'gewaehrleistung_ends_on', direction });
    },
  );

  it.each(['sale_number', 'customer', 'vehicle', 'constructor', '__proto__'])(
    'WHEN sort is %s THEN it is rejected with LIST_CURSOR_SORT_UNSUPPORTED',
    (sortField) => {
      expect(() => resolveGewaehrleistungDueCursorSort(sortField)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'LIST_CURSOR_SORT_UNSUPPORTED',
          }),
        }),
      );
    },
  );

  it('WHEN offset paging is mixed in THEN it is rejected', () => {
    for (const query of [{ page: 2 }, { pageSize: 10 }]) {
      expect(() => assertNoGewaehrleistungDueOffsetParams(query)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'LIST_CURSOR_PARAM_FORBIDDEN',
          }),
        }),
      );
    }
    expect(() => assertNoGewaehrleistungDueOffsetParams({})).not.toThrow();
  });

  it('WHEN the limit is missing or out of range THEN it defaults to 50 and rejects invalid values and caps at 100', () => {
    expect(resolveGewaehrleistungDueCursorLimit()).toBe(50);
    expect(() => resolveGewaehrleistungDueCursorLimit('0')).toThrow();
    expect(resolveGewaehrleistungDueCursorLimit('7')).toBe(7);
    expect(resolveGewaehrleistungDueCursorLimit('500')).toBe(100);
    expect(() => resolveGewaehrleistungDueCursorLimit('abc')).toThrow();
  });

  it('WHEN the window changes THEN the filter context changes', () => {
    expect(
      gewaehrleistungDueFilterContext({ endsWithinDays: 30 }, ['s-1']),
    ).not.toEqual(
      gewaehrleistungDueFilterContext({ endsWithinDays: 60 }, ['s-1']),
    );
  });

  it('WHEN the where is built THEN it is tenant, site and the Vienna-day window of the unpaged list', () => {
    // 23:30 UTC on 2026-12-31 is already 2027-01-01 in Vienna.
    const where = buildGewaehrleistungDueCursorWhere(
      't-1',
      ['s-1'],
      { endsWithinDays: 30 },
      new Date('2026-12-31T23:30:00.000Z'),
    );
    expect(where).toMatchObject({
      tenant_id: 't-1',
      site_id: { in: ['s-1'] },
      status: 'INVOICED',
      buyer_is_consumer: true,
      gewaehrleistung_ends_on: {
        gte: new Date('2027-01-01T00:00:00.000Z'),
        lte: new Date('2027-01-31T23:59:59.999Z'),
      },
    });
  });

  it('WHEN the expired view is selected THEN the where covers the last 30 days up to yesterday', () => {
    const where = buildGewaehrleistungDueCursorWhere(
      't-1',
      ['s-1'],
      { expiredWithinDays: 30 },
      new Date('2026-12-06T10:00:00.000Z'),
    );
    expect(where).toMatchObject({
      gewaehrleistung_ends_on: {
        gte: new Date('2026-11-06T00:00:00.000Z'),
        lte: new Date('2026-12-05T23:59:59.999Z'),
      },
    });
    expect(
      gewaehrleistungDueFilterContext({ expiredWithinDays: 30 }, ['s-1']),
    ).not.toEqual(
      gewaehrleistungDueFilterContext({ endsWithinDays: 30 }, ['s-1']),
    );
  });

  it('WHEN the site filter changes THEN the filter context changes and a sale site is the only site rule', () => {
    expect(
      gewaehrleistungDueFilterContext({ endsWithinDays: 30 }, ['s-1']),
    ).not.toEqual(
      gewaehrleistungDueFilterContext({ endsWithinDays: 30 }, ['s-1', 's-2']),
    );
    const where = buildGewaehrleistungDueCursorWhere('t-1', ['s-1', 's-2'], {
      endsWithinDays: 30,
    });
    expect(where.site_id).toEqual({ in: ['s-1', 's-2'] });
    expect(where.vehicle).toEqual({
      is: { tenant_id: 't-1', decommissioned_at: null },
    });
  });
});
