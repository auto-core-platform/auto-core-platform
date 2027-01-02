import { describe, expect, it } from 'vitest';
import {
  assertNoInventoryCountOffsetParams,
  buildInventoryCountCursorWhere,
  inventoryCountListFilterContext,
  resolveInventoryCountCursorLimit,
  resolveInventoryCountCursorSort,
} from './inventory-count-list-cursor.js';

const rejected = (code: string) =>
  expect.objectContaining({ response: expect.objectContaining({ code }) });

describe('inventory count list cursor helpers (AUT-2135)', () => {
  it.each([
    [undefined, 'desc'],
    ['asc', 'asc'],
  ] as const)(
    'WHEN the sort direction is %s THEN the cursor sort is createdAt %s',
    (sortDirection, direction) => {
      expect(
        resolveInventoryCountCursorSort(undefined, sortDirection),
      ).toMatchObject({ field: 'createdAt', direction });
    },
  );

  it.each(['count_number', 'effective_date', 'constructor', '__proto__'])(
    'WHEN sort is %s THEN it is rejected with LIST_CURSOR_SORT_UNSUPPORTED',
    (sortField) => {
      expect(() => resolveInventoryCountCursorSort(sortField)).toThrow(
        rejected('LIST_CURSOR_SORT_UNSUPPORTED'),
      );
    },
  );

  it('WHEN offset paging is mixed in THEN it is rejected', () => {
    expect(() => assertNoInventoryCountOffsetParams({ pageSize: 10 })).toThrow(
      rejected('LIST_CURSOR_PARAM_FORBIDDEN'),
    );
    expect(() => assertNoInventoryCountOffsetParams({})).not.toThrow();
  });

  it('WHEN the limit is missing or out of range THEN it defaults to 50 and rejects invalid values and caps at 100', () => {
    expect(resolveInventoryCountCursorLimit()).toBe(50);
    expect(() => resolveInventoryCountCursorLimit('0')).toThrow();
    expect(resolveInventoryCountCursorLimit('1000')).toBe(100);
  });

  it('WHEN a filter changes THEN the filter context changes (fresh cursor chain)', () => {
    expect(inventoryCountListFilterContext({ search: ' IV-2025 ' })).toEqual(
      inventoryCountListFilterContext({ search: 'IV-2025' }),
    );
    expect(
      inventoryCountListFilterContext({ status: 'COMPLETED' }),
    ).not.toEqual(inventoryCountListFilterContext({}));
  });

  it('WHEN no filter is set THEN the where is tenant and site only', () => {
    expect(buildInventoryCountCursorWhere('t1', 's1', {})).toEqual({
      tenant_id: 't1',
      site_id: 's1',
    });
  });

  it('WHEN search, status and a date range are set THEN all narrow the where', () => {
    expect(
      buildInventoryCountCursorWhere('t1', 's1', {
        search: ' iv-2025 ',
        status: 'COMPLETED',
        effectiveFrom: '2025-01-01',
        effectiveTo: '2025-12-31',
      }),
    ).toEqual({
      tenant_id: 't1',
      site_id: 's1',
      status: 'COMPLETED',
      effective_date: {
        gte: new Date('2025-01-01T00:00:00.000Z'),
        lte: new Date('2025-12-31T00:00:00.000Z'),
      },
      OR: [
        { count_number: { contains: 'iv-2025', mode: 'insensitive' } },
        { description: { contains: 'iv-2025', mode: 'insensitive' } },
      ],
    });
  });
});
