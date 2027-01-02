import { describe, expect, it } from 'vitest';
import {
  assertNoVendorOffsetParams,
  buildVendorCursorWhere,
  parseVendorSortDirection,
  resolveVendorCursorLimit,
  resolveVendorCursorSort,
  parseVendorBrandIds,
  vendorListFilterContext,
  vendorBrandWhere,
  vendorOffsetBrandWhere,
} from './vendor-list-cursor.js';
import { vendorSearchMatchWhere } from './vendor-search.js';

describe('supplier list cursor helpers', () => {
  it.each([
    [undefined, undefined, 'name', 'asc'],
    ['name', 'desc', 'name', 'desc'],
    ['createdAt', undefined, 'createdAt', 'asc'],
  ] as const)(
    'WHEN sort is (%s, %s) THEN the cursor sort is %s %s',
    (sortField, sortDirection, field, direction) => {
      expect(resolveVendorCursorSort(sortField, sortDirection)).toMatchObject({
        field,
        direction,
      });
    },
  );

  it.each(['email', 'account_number', 'constructor', '__proto__'])(
    'WHEN sort is %s THEN it is rejected with LIST_CURSOR_SORT_UNSUPPORTED',
    (sortField) => {
      expect(() => resolveVendorCursorSort(sortField)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'LIST_CURSOR_SORT_UNSUPPORTED',
          }),
        }),
      );
    },
  );

  it('WHEN offset paging is mixed in THEN it is rejected', () => {
    expect(() => assertNoVendorOffsetParams({ pageSize: '10' })).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'LIST_CURSOR_PARAM_FORBIDDEN',
        }),
      }),
    );
    expect(() => assertNoVendorOffsetParams({})).not.toThrow();
  });

  it('WHEN input is odd THEN direction and limit are normalized', () => {
    expect(parseVendorSortDirection('sideways')).toBeUndefined();
    expect(parseVendorSortDirection('desc')).toBe('desc');
    expect(resolveVendorCursorLimit()).toBe(50);
    expect(resolveVendorCursorLimit('500')).toBe(100);
  });

  it('WHEN a search is set THEN it covers name, email and account number inside the tenant', () => {
    expect(buildVendorCursorWhere('t', {})).toEqual({
      tenant_id: 't',
      is_active: true,
    });
    expect(buildVendorCursorWhere('t', { includeInactive: true })).toEqual({
      tenant_id: 't',
    });
    const where = buildVendorCursorWhere('t', { search: 'a' });
    expect(where.tenant_id).toBe('t');
    expect(where.AND).toEqual([vendorSearchMatchWhere('a', { iban: false })]);
    expect(vendorListFilterContext({ search: 'a' })).toEqual({
      search: 'a',
      brandIds: [],
      includeInactive: false,
    });
  });

  it.each([
    ['%', '\\%'],
    ['_', '\\_'],
  ])(
    'WHEN search is %s THEN it matches literally inside the tenant',
    (search, escaped) => {
      const where = buildVendorCursorWhere('t', { search });
      expect(where.tenant_id).toBe('t');
      expect(JSON.stringify(where.AND)).toContain(
        JSON.stringify({ search_key: { contains: escaped } }),
      );
      expect(JSON.stringify(where.AND)).not.toContain(
        JSON.stringify({ contains: search }),
      );
    },
  );

  it('WHEN brandIds are set THEN suppliers carrying any of the brands match, inside the tenant', () => {
    expect(buildVendorCursorWhere('t', { brandIds: '7,3' })).toEqual({
      tenant_id: 't',
      is_active: true,
      supportedBrands: { some: { id: { in: [3, 7] } } },
    });
    const both = buildVendorCursorWhere('t', { search: 'a', brandIds: '3' });
    expect(both.tenant_id).toBe('t');
    expect(both.supportedBrands).toEqual({ some: { id: { in: [3] } } });
    expect(both.AND).toHaveLength(1);
  });

  it('WHEN brandIds are junk THEN they are dropped and the filter is not applied', () => {
    expect(parseVendorBrandIds('x,,-1,0,2.5, 4 ,4')).toEqual([4]);
    expect(buildVendorCursorWhere('t', { brandIds: 'x,-1' })).toEqual({
      tenant_id: 't',
      is_active: true,
    });
    expect(vendorListFilterContext({ brandIds: '9,2' })).toEqual({
      search: '',
      brandIds: [2, 9],
      includeInactive: false,
    });
  });
});

describe('vendorOffsetBrandWhere (AUT-2782)', () => {
  const requiredOrUnrestricted = (...ids: number[]) => ({
    OR: [
      { supportedBrands: { none: {} } },
      { AND: ids.map((id) => ({ supportedBrands: { some: { id } } })) },
    ],
  });

  it('requires every one of the required brands, or a supplier without brands (AUT-4351)', () => {
    expect(vendorOffsetBrandWhere(undefined, '7,5')).toEqual(
      requiredOrUnrestricted(5, 7),
    );
  });

  it('keeps the any-of restriction next to it and ignores empty values', () => {
    expect(vendorOffsetBrandWhere('9', '5')).toEqual({
      AND: [
        { supportedBrands: { some: { id: { in: [9] } } } },
        requiredOrUnrestricted(5),
      ],
    });
    expect(vendorOffsetBrandWhere('9', '')).toEqual(vendorBrandWhere('9'));
    expect(vendorOffsetBrandWhere(undefined, undefined)).toBeUndefined();
  });
});
