import { describe, expect, it } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import {
  partSiteKey,
  planPartSiteSettingRow,
  type PartSiteSettingPlanContext,
} from './part-site-setting-import.logic.js';

const MAPPING = {
  part_number: 'part_number',
  site_code: 'site_code',
  min_stock: 'min_stock',
  refill_to: 'refill_to',
};

function context(
  stored?: { min_stock: number | null; refill_to: number | null },
  part: { unit?: string; deactivated_at?: Date | null } = {},
): PartSiteSettingPlanContext {
  return {
    partBySku: new Map([
      ['MU-100', { id: 'part-1', unit: 'pcs', deactivated_at: null, ...part }],
    ]),
    siteIdByCode: new Map([
      ['MAIN', 'site-1'],
      ['NORD', 'site-2'],
    ]),
    levelByKey: new Map(
      stored ? [[partSiteKey('part-1', 'site-1'), stored]] : [],
    ),
    seenInFile: new Map(),
  };
}

function plan(
  cells: Partial<Record<keyof typeof MAPPING, string>>,
  ctx = context(),
  rowNo = 1,
) {
  return planPartSiteSettingRow(
    rowNo,
    {
      part_number: 'MU-100',
      site_code: 'MAIN',
      min_stock: '',
      refill_to: '',
      ...cells,
    },
    MAPPING,
    ctx,
  );
}

const codes = (row: ReturnType<typeof plan>) =>
  row.errors.map((issue) => issue.code);

describe('part site setting import logic (AUT-4903)', () => {
  it('plans new limits, finding the part regardless of case', () => {
    const row = plan({
      part_number: 'mu-100',
      min_stock: '4',
      refill_to: '10',
    });
    expect(row).toMatchObject({
      action: ImportRowAction.CREATE,
      entity_id: 'part-1',
      external_id: 'MU-100|MAIN',
      errors: [],
      normalized: {
        external_id: 'MU-100|MAIN',
        part_id: 'part-1',
        site_id: 'site-1',
        min_stock: 4,
        refill_to: 10,
        existing_min_stock: null,
        existing_refill_to: null,
      },
    });
  });

  it('changes only the filled cell', () => {
    const row = plan(
      { refill_to: '12' },
      context({ min_stock: 4, refill_to: 10 }),
    );
    expect(row).toMatchObject({
      action: ImportRowAction.UPDATE,
      entity_id: 'part-1',
      normalized: {
        min_stock: 4,
        refill_to: 12,
        existing_min_stock: 4,
        existing_refill_to: 10,
      },
    });
  });

  it.each([
    ['equal values', { min_stock: '4', refill_to: '10' }],
    ['two empty cells', {}],
  ])('skips a row with %s', (_case, cells) => {
    const row = plan(cells, context({ min_stock: 4, refill_to: 10 }));
    expect(row.action).toBe(ImportRowAction.SKIP);
  });

  it('skips an empty row although a fraction is stored on a piece item', () => {
    const row = plan({}, context({ min_stock: 1.5, refill_to: null }));
    expect(row).toMatchObject({ action: ImportRowAction.SKIP, errors: [] });
  });

  it.each(['löschen', 'LÖSCHEN', 'lo\u0308schen', 'Delete'])(
    'removes both values when the minimum is marked with %s',
    (mark) => {
      const row = plan(
        { min_stock: mark },
        context({ min_stock: 4, refill_to: 10 }),
      );
      expect(row).toMatchObject({
        action: ImportRowAction.UPDATE,
        normalized: { min_stock: null, refill_to: null },
      });
    },
  );

  it('removes only the refill quantity when only that is marked', () => {
    const row = plan(
      { refill_to: 'löschen' },
      context({ min_stock: 4, refill_to: 10 }),
    );
    expect(row.normalized).toMatchObject({ min_stock: 4, refill_to: null });
  });

  it('skips a removal when nothing is stored', () => {
    expect(plan({ min_stock: 'löschen' }).action).toBe(ImportRowAction.SKIP);
  });

  it.each([
    ['refill below minimum', { min_stock: '5', refill_to: '4' }],
    ['refill without minimum', { refill_to: '4' }],
  ])('refuses %s', (_case, cells) => {
    const row = plan(cells);
    expect(row.action).toBe(ImportRowAction.ERROR);
    expect(codes(row)).toEqual(['INVENTORY_STOCK_LEVEL_INVALID']);
  });

  it('refuses a fraction for a piece item and takes it for litres', () => {
    expect(codes(plan({ min_stock: '1,5' }))).toEqual([
      'STOCK_QUANTITY_NOT_WHOLE',
    ]);
    expect(
      plan({ min_stock: '1,5' }, context(undefined, { unit: 'l' })).normalized,
    ).toMatchObject({ min_stock: 1.5 });
  });

  it.each(['viel', '-1', '1000001', '1,2345'])(
    'refuses the quantity %s',
    (raw) => {
      const row = plan({ min_stock: raw }, context(undefined, { unit: 'l' }));
      expect(row.errors).toEqual([
        expect.objectContaining({
          code: 'IMPORT_VALUE_INVALID',
          field: 'min_stock',
        }),
      ]);
    },
  );

  it('gives a deactivated part no new number, but lets its limits be removed', () => {
    const ctx = () =>
      context(
        { min_stock: 4, refill_to: 10 },
        { deactivated_at: new Date('2026-12-01T00:00:00.000Z') },
      );
    expect(codes(plan({ min_stock: '5' }, ctx()))).toEqual([
      'CATALOG_ITEM_INACTIVE',
    ]);
    expect(plan({ min_stock: '4' }, ctx()).action).toBe(ImportRowAction.SKIP);
    expect(plan({ min_stock: 'löschen' }, ctx()).action).toBe(
      ImportRowAction.UPDATE,
    );
  });

  it('reports an unknown part, an unknown site and missing cells', () => {
    expect(codes(plan({ part_number: 'XX', min_stock: '1' }))).toEqual([
      'CATALOG_ITEM_NOT_FOUND',
    ]);
    expect(codes(plan({ site_code: 'main', min_stock: '1' }))).toEqual([
      'IMPORT_PART_SITE_UNKNOWN_SITE',
    ]);
    const empty = plan({ part_number: '', site_code: '' });
    expect(empty.external_id).toBeNull();
    expect(codes(empty)).toEqual([
      'IMPORT_VALUE_REQUIRED',
      'IMPORT_VALUE_REQUIRED',
    ]);
  });

  it('refuses the same part and site again, but not the part at another site', () => {
    const ctx = context();
    expect(plan({ min_stock: '4' }, ctx, 1).errors).toEqual([]);
    expect(
      codes(plan({ part_number: 'mu-100', min_stock: '5' }, ctx, 2)),
    ).toEqual(['IMPORT_PART_SITE_DUPLICATE']);
    expect(plan({ site_code: 'NORD', min_stock: '5' }, ctx, 3).errors).toEqual(
      [],
    );
  });
});
