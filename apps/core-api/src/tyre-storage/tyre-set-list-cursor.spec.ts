import { describe, expect, it } from 'vitest';
import {
  assertNoTyreSetOffsetParams,
  buildTyreSetCursorWhere,
  resolveTyreSetCursorLimit,
  resolveTyreSetCursorSort,
  tyreSetListFilterContext,
} from './tyre-set-list-cursor.js';

describe('tyre set list cursor helpers', () => {
  it.each([
    [undefined, undefined, 'desc'],
    ['updatedAt', undefined, 'desc'],
    ['updatedAt', 'asc', 'asc'],
  ] as const)(
    'WHEN sort is (%s, %s) THEN the cursor sort is updatedAt %s',
    (sortField, sortDirection, direction) => {
      expect(resolveTyreSetCursorSort(sortField, sortDirection)).toMatchObject({
        field: 'updatedAt',
        direction,
      });
    },
  );

  it.each(['label', 'season', 'customerName', 'constructor', '__proto__'])(
    'WHEN sort is %s THEN it is rejected with LIST_CURSOR_SORT_UNSUPPORTED',
    (sortField) => {
      expect(() => resolveTyreSetCursorSort(sortField)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'LIST_CURSOR_SORT_UNSUPPORTED',
          }),
        }),
      );
    },
  );

  it('WHEN offset paging is mixed in THEN it is rejected', () => {
    expect(() => assertNoTyreSetOffsetParams({ page: 2 })).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'LIST_CURSOR_PARAM_FORBIDDEN',
        }),
      }),
    );
    expect(() => assertNoTyreSetOffsetParams({})).not.toThrow();
  });

  it('WHEN the limit is missing or out of range THEN it defaults to 50 and rejects invalid values and caps at 100', () => {
    expect(resolveTyreSetCursorLimit()).toBe(50);
    expect(() => resolveTyreSetCursorLimit('0')).toThrow();
    expect(resolveTyreSetCursorLimit('500')).toBe(100);
  });

  it('WHEN filters are built THEN visibility is tenant and site and every filter binds the cursor', () => {
    expect(buildTyreSetCursorWhere('t', 's', {})).toEqual({
      tenant_id: 't',
      site_id: 's',
    });
    expect(
      buildTyreSetCursorWhere('t', 's', {
        season: 'WINTER',
        status: 'ON_VEHICLE',
      }),
    ).toMatchObject({
      season: 'WINTER',
      status: { in: ['ON_VEHICLE', 'RETURNED'] },
    });
    expect(tyreSetListFilterContext({ season: 'WINTER' })).toEqual({
      customerId: '',
      vehicleSearch: '',
      search: '',
      locationId: '',
      season: 'WINTER',
      status: '',
      dueFrom: '',
      dueTo: '',
    });
  });
});
