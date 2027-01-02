import { describe, expect, it } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import { laborMakeKey } from './labor-operation-make.js';
import {
  normalizeStandardTimeRow,
  planStandardTimeDryRunRow,
  standardTimeKey,
  type StandardTimeMatchContext,
} from './labor-standard-time-import.logic.js';

const MAPPING = {
  external_id: 'external_id',
  make: 'make',
  code: 'code',
  model: 'model',
  year_from: 'year_from',
  year_to: 'year_to',
  engine_code: 'engine_code',
  standard_aw: 'standard_aw',
};

function record(overrides: Record<string, string> = {}) {
  return {
    external_id: 'ST-1',
    make: 'Example Make',
    code: '001',
    model: 'Model A',
    year_from: '2010',
    year_to: '2015',
    engine_code: '',
    standard_aw: '1,50',
    ...overrides,
  };
}

function context(
  overrides: Partial<StandardTimeMatchContext> = {},
): StandardTimeMatchContext {
  return {
    mappingByExternalId: new Map(),
    operationByCode: new Map([['ex-001', { id: 'op-1', make_brand_id: 1 }]]),
    brandIdByMake: new Map([[laborMakeKey('Example Make'), 1]]),
    fitmentByKey: new Map(),
    fitmentIds: new Set(),
    canonicalMakeByKey: new Map(),
    makePrefixes: undefined,
    externalIdSeenInFile: new Map(),
    keySeenInFile: new Map(),
    awMinutesFor: () => 6,
    qualifiersByOperation: new Map(),
    ...overrides,
  };
}

function plan(
  rowNo: number,
  rec: Record<string, string>,
  ctx: StandardTimeMatchContext,
  options = {},
) {
  const { row } = normalizeStandardTimeRow(rec, MAPPING);
  if (!row) {
    throw new Error('row should normalize');
  }
  return planStandardTimeDryRunRow(rowNo, row, ctx, options);
}

describe('labor standard time import logic', () => {
  it('plans a CREATE for a valid row of a known operation', () => {
    const result = plan(1, record(), context());
    expect(result.action).toBe(ImportRowAction.CREATE);
    expect(result.normalized).toMatchObject({
      labor_operation_id: 'op-1',
      model: 'Model A',
      year_from: 2010,
      year_to: 2015,
      standard_hours: 1.5,
      standard_aw: 15,
    });
  });

  it('resolves the operation with a configured make prefix', () => {
    const ctx = context({
      operationByCode: new Map([['xm-001', { id: 'op-9', make_brand_id: 1 }]]),
      makePrefixes: { [laborMakeKey('Example Make')]: 'XM-' },
    });
    expect(plan(1, record(), ctx).normalized).toMatchObject({
      labor_operation_id: 'op-9',
    });
  });

  it('rejects an unknown operation as a row error', () => {
    const result = plan(1, record({ code: '999' }), context());
    expect(result.action).toBe(ImportRowAction.ERROR);
    expect(result.errors[0]).toMatchObject({ code: 'LABOR_OPERATION_UNKNOWN' });
  });

  it('rejects an operation of another make that shares the prefix', () => {
    const result = plan(1, record({ make: 'Example Motor' }), context());
    expect(result.action).toBe(ImportRowAction.ERROR);
    expect(result.errors[0].code).toBe('IMPORT_LABOR_CODE_OTHER_MAKE');
  });

  it('accepts an operation without make brand', () => {
    const ctx = context({
      operationByCode: new Map([
        ['ex-001', { id: 'op-1', make_brand_id: null }],
      ]),
    });
    expect(plan(1, record(), ctx).action).toBe(ImportRowAction.CREATE);
  });

  it('rejects year_from after year_to', () => {
    const { row, issues } = normalizeStandardTimeRow(
      record({ year_from: '2020', year_to: '2015' }),
      MAPPING,
    );
    expect(row).toBeNull();
    expect(issues[0]).toMatchObject({ field: 'year_to' });
  });

  it.each(['0', '-1', 'abc', '', '1,555'])(
    'rejects standard_aw %o as a row error',
    (value) => {
      const { row, issues } = normalizeStandardTimeRow(
        record({ standard_aw: value }),
        MAPPING,
      );
      expect(row).toBeNull();
      expect(issues[0]).toMatchObject({ field: 'standard_aw' });
    },
  );

  it.each(['abc', '1800', '12345'])('rejects year %o', (value) => {
    const { row } = normalizeStandardTimeRow(
      record({ year_from: value }),
      MAPPING,
    );
    expect(row).toBeNull();
  });

  it('accepts blank years and keeps them unbounded', () => {
    const { row } = normalizeStandardTimeRow(
      record({ year_from: '', year_to: '' }),
      MAPPING,
    );
    expect(row).toMatchObject({ year_from: null, year_to: null });
  });

  it('rejects a second row with the same key', () => {
    const ctx = context();
    expect(plan(1, record(), ctx).action).toBe(ImportRowAction.CREATE);
    const second = plan(
      2,
      record({ external_id: 'ST-2', make: 'EXAMPLE MAKE', model: 'model a' }),
      ctx,
    );
    expect(second.action).toBe(ImportRowAction.ERROR);
    expect(second.errors[0].code).toBe('IMPORT_NATURAL_KEY_CONFLICT');
  });

  it('allows the same model with another year range, and another model', () => {
    const ctx = context();
    plan(1, record(), ctx);
    expect(
      plan(
        2,
        record({ external_id: 'ST-2', year_from: '2016', year_to: '2018' }),
        ctx,
      ).action,
    ).toBe(ImportRowAction.CREATE);
    expect(
      plan(3, record({ external_id: 'ST-3', model: 'Model B' }), ctx).action,
    ).toBe(ImportRowAction.CREATE);
  });

  it('rejects a repeated external_id', () => {
    const ctx = context();
    plan(1, record(), ctx);
    const second = plan(2, record({ model: 'Model B' }), ctx);
    expect(second.errors[0].code).toBe('IMPORT_DUPLICATE_EXTERNAL_ID_IN_FILE');
  });

  describe('against existing fitments', () => {
    const key = standardTimeKey(
      'op-1',
      {
        make: 'Example Make',
        model: 'Model A',
        year_from: 2010,
        year_to: 2015,
        engine_code: null,
      },
      new Map(),
    );
    const existing = (aw: number | null) =>
      context({
        fitmentByKey: new Map([[key, { id: 'f1', standard_aw: aw }]]),
        fitmentIds: new Set(['f1']),
      });

    it('skips an equal fitment', () => {
      const result = plan(1, record(), existing(15), {
        update_existing: true,
      });
      expect(result).toMatchObject({
        action: ImportRowAction.SKIP,
        entity_id: 'f1',
      });
    });

    it('updates a changed time only with update_existing', () => {
      expect(
        plan(1, record(), existing(20), { update_existing: true }).action,
      ).toBe(ImportRowAction.UPDATE);
      const skipped = plan(1, record(), existing(20));
      expect(skipped.action).toBe(ImportRowAction.SKIP);
      expect(skipped.warnings).toHaveLength(1);
    });

    it('keeps a filled time with fill_empty_only and fills an empty one', () => {
      const options = { update_existing: true, fill_empty_only: true };
      expect(plan(1, record(), existing(20), options).action).toBe(
        ImportRowAction.SKIP,
      );
      expect(plan(1, record(), existing(null), options).action).toBe(
        ImportRowAction.UPDATE,
      );
    });

    it('rejects an external_id mapped to a fitment with another key', () => {
      const ctx = existing(15);
      ctx.mappingByExternalId.set('ST-1', 'f-other');
      ctx.fitmentIds.add('f-other');
      expect(plan(1, record(), ctx).action).toBe(ImportRowAction.ERROR);
    });

    it('ignores a mapping whose fitment no longer exists', () => {
      const ctx = context();
      ctx.mappingByExternalId.set('ST-1', 'gone');
      expect(plan(1, record(), ctx).action).toBe(ImportRowAction.CREATE);
    });
  });

  it('converts hours with the minutes per AW of the row make', () => {
    const result = plan(
      1,
      record({ standard_aw: '1,00' }),
      context({ awMinutesFor: (brandId) => (brandId === 1 ? 5 : 6) }),
    );
    expect(result.normalized).toMatchObject({ standard_aw: 12 });
    expect(result.warnings).toEqual([]);
  });

  it('warns about a time above 20 hours', () => {
    const result = plan(1, record({ standard_aw: '25' }), context());
    expect(result.warnings).toEqual([
      expect.objectContaining({ code: 'LABOR_TIME_UNLIKELY' }),
    ]);
  });

  it('rejects a time whose AW value does not fit the column', () => {
    const result = plan(1, record({ standard_aw: '99999999' }), context());
    expect(result.errors[0].code).toBe('LABOR_FITMENT_STANDARD_AW_INVALID');
  });
});

describe('labor standard time overlaps (AUT-4329)', () => {
  const stored = {
    make: 'Example Make',
    model: 'Model A',
    year_from: 2010,
    year_to: 2015,
    engine_code: null,
  };
  const withStored = (over = {}) =>
    context({
      qualifiersByOperation: new Map([['op-1', [{ ...stored, ...over }]]]),
    });
  const overlapRow = (over: Record<string, string>) =>
    record({ external_id: 'ST-9', ...over });

  it.each([
    [{ year_from: '2015', year_to: '2018' }, {}],
    [{ year_from: '', year_to: '' }, {}],
    [{ year_from: '2012', year_to: '2013', engine_code: 'CJSA' }, {}],
    [{ year_from: '2012', year_to: '2013' }, { engine_code: 'CJSA' }],
  ])('rejects %j against stored %j', (row, over) => {
    const result = plan(1, overlapRow(row), withStored(over));
    expect(result.errors.map((issue) => issue.code)).toEqual([
      'IMPORT_LABOR_FITMENT_OVERLAP',
    ]);
  });

  it.each([
    [{ year_from: '2016', year_to: '2018' }, {}],
    [{ year_from: '2012', engine_code: 'CJSA' }, { engine_code: 'CAYC' }],
    [{ model: 'Model B' }, {}],
  ])('accepts %j next to stored %j', (row, over) => {
    const result = plan(1, overlapRow(row), withStored(over));
    expect(result.errors).toEqual([]);
  });

  it('rejects the second of two overlapping rows of one file', () => {
    const ctx = context();
    const first = plan(
      1,
      overlapRow({ year_from: '2010', year_to: '2015' }),
      ctx,
    );
    const second = plan(
      2,
      record({ external_id: 'ST-10', year_from: '2014', year_to: '2020' }),
      ctx,
    );
    expect(first.errors).toEqual([]);
    expect(second.errors[0].code).toBe('IMPORT_LABOR_FITMENT_OVERLAP');
  });
});

describe('filling a fitment without a time (AUT-4329)', () => {
  const qualifier = (year_from: number, year_to: number) => ({
    make: 'Example Make',
    model: 'Model A',
    year_from,
    year_to,
    engine_code: null,
  });
  const keyOf = (from: number, to: number) =>
    standardTimeKey('op-1', qualifier(from, to), new Map());
  const timeless = (...ranges: [number, number][]) =>
    new Map(
      ranges.map(([from, to]) => [
        keyOf(from, to),
        { id: `fit-${from}`, standard_aw: null },
      ]),
    );
  const fill = (id: string, from: number, to: number) =>
    record({ external_id: id, year_from: `${from}`, year_to: `${to}` });
  const update = { update_existing: true };

  it('rejects a fill that overlaps a stored time', () => {
    const ctx = context({
      fitmentByKey: timeless([2014, 2018]),
      qualifiersByOperation: new Map([['op-1', [qualifier(2010, 2015)]]]),
    });
    const result = plan(1, fill('F-1', 2014, 2018), ctx, update);
    expect(result.errors[0]?.code).toBe('IMPORT_LABOR_FITMENT_OVERLAP');
  });

  it('rejects the second of two overlapping fills, and a create after a fill', () => {
    const ctx = context({
      fitmentByKey: timeless([2010, 2015], [2014, 2018]),
    });
    expect(plan(1, fill('F-1', 2010, 2015), ctx, update).action).toBe(
      ImportRowAction.UPDATE,
    );
    for (const row of [fill('F-2', 2014, 2018), fill('F-3', 2012, 2013)]) {
      expect(plan(2, row, ctx, update).errors[0]?.code).toBe(
        'IMPORT_LABOR_FITMENT_OVERLAP',
      );
    }
  });

  it('skips without an error when existing fitments are not updated', () => {
    const ctx = context({
      fitmentByKey: timeless([2014, 2018]),
      qualifiersByOperation: new Map([['op-1', [qualifier(2010, 2015)]]]),
    });
    const result = plan(1, fill('F-1', 2014, 2018), ctx);
    expect(result).toMatchObject({ action: ImportRowAction.SKIP, errors: [] });
  });
});
