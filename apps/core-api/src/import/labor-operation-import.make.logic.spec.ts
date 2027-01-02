import { describe, expect, it } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import {
  normalizeLaborOperationRow,
  planLaborOperationDryRunRow,
  type LaborMatchContext,
} from './labor-operation-import.logic.js';
import { normalizeImportOptions } from './import-options.util.js';
import {
  normalizeLaborMakePrefixes,
  resolveLaborMakePrefix,
} from './labor-operation-make.js';

const mapping = {
  external_id: 'external_id',
  make: 'make',
  code: 'code',
  description: 'description',
  standard_aw: 'standard_aw',
  fitment_make: 'fitment_make',
  fitment_model: 'fitment_model',
  hourly_rate: 'hourly_rate',
};

function context(
  overrides: Partial<LaborMatchContext> = {},
): LaborMatchContext {
  return {
    mappingByExternalId: new Map(),
    operationByCode: new Map(),
    operationById: new Map(),
    categoryByName: new Map(),
    externalIdSeenInFile: new Map(),
    codeSeenInFile: new Map(),
    awMinutesFor: () => 6,
    ...overrides,
  };
}

function existingOperation(overrides: Record<string, unknown> = {}) {
  return {
    code: 'EX-A123',
    description: 'Oil change',
    standard_aw: 15,
    hourly_rate: 85,
    internal_cost: null,
    category_id: null,
    fitments: [],
    make_brand_id: 7,
    ...overrides,
  };
}

function record(externalId: string, make: string, code: string) {
  return {
    external_id: externalId,
    make,
    code,
    description: 'Oil change',
    standard_aw: '1.50',
    hourly_rate: '85.00',
  };
}

function plan(
  ctx: LaborMatchContext,
  rowNo: number,
  rec: Record<string, string>,
  options = { update_existing: true },
) {
  const normalized = normalizeLaborOperationRow(rec, mapping, ctx);
  expect(normalized.row).not.toBeNull();
  return planLaborOperationDryRunRow(
    rowNo,
    normalized.row!,
    ctx,
    options,
    normalized.warnings,
  );
}

describe('labor-operation-import make-scoped codes', () => {
  it('prefixes the same source code per make into two operations', () => {
    const ctx = context();
    const first = plan(ctx, 1, record('1', 'Example Make', 'A123'));
    const second = plan(ctx, 2, record('2', 'Sample Motors', 'A123'));
    expect(first.action).toBe(ImportRowAction.CREATE);
    expect(second.action).toBe(ImportRowAction.CREATE);
    expect(first.normalized).toMatchObject({
      code: 'EX-A123',
      source_code: 'A123',
    });
    expect(second.normalized).toMatchObject({ code: 'SA-A123' });
  });

  it('uses a configured prefix', () => {
    const ctx = context({ makePrefixes: { EXAMPLEMAKE: 'EXM-' } });
    const result = plan(ctx, 1, record('1', 'Example Make', 'A1'));
    expect(result.normalized).toMatchObject({ code: 'EXM-A1' });
  });

  it('reports a row error for the same make and code twice', () => {
    const ctx = context();
    plan(ctx, 1, record('1', 'Example Make', 'A123'));
    const second = plan(ctx, 2, record('2', 'Example Make', 'A123'));
    expect(second.action).toBe(ImportRowAction.ERROR);
    expect(second.errors[0].code).toBe('IMPORT_DUPLICATE_CODE_IN_FILE');
  });

  it('reports a row error when two makes share a prefix and a code', () => {
    const ctx = context();
    plan(ctx, 1, record('1', 'Example Make', 'A123'));
    const second = plan(ctx, 2, record('2', 'Exotic Make', 'A123'));
    expect(second.action).toBe(ImportRowAction.ERROR);
  });

  it('skips the same file imported again, even when the prefix option changed', () => {
    const ctx = context({
      makePrefixes: { EXAMPLEMAKE: 'ZZ-' },
      mappingByExternalId: new Map([['1', 'op-1']]),
      brandIdByMake: new Map([['EXAMPLEMAKE', 7]]),
      operationById: new Map([['op-1', existingOperation()]]),
    });
    const result = plan(ctx, 1, record('1', 'Example Make', 'A123'));
    expect(result.action).toBe(ImportRowAction.SKIP);
    expect(result.normalized).toMatchObject({ code: 'EX-A123' });
  });

  it('updates a changed description without re-coding', () => {
    const ctx = context({
      mappingByExternalId: new Map([['1', 'op-1']]),
      brandIdByMake: new Map([['EXAMPLEMAKE', 7]]),
      operationById: new Map([
        ['op-1', existingOperation({ description: 'Old text' })],
      ]),
    });
    expect(plan(ctx, 1, record('1', 'Example Make', 'A123')).action).toBe(
      ImportRowAction.UPDATE,
    );
  });

  it.each([
    ['the make has a different brand', new Map([['EXAMPLEMAKE', 8]])],
    ['the make has no brand yet', new Map<string, number>()],
  ])('flags an unmapped code of another make when %s', (_name, brands) => {
    const ctx = context({
      operationByCode: new Map([['ex-a123', 'op-1']]),
      brandIdByMake: brands,
      operationById: new Map([['op-1', existingOperation()]]),
    });
    const make = brands.size ? 'Example Make' : 'Exotic Make';
    const result = plan(ctx, 1, record('9', make, 'A123'));
    expect(result.action).toBe(ImportRowAction.ERROR);
    expect(result.errors[0].code).toBe('IMPORT_LABOR_CODE_OTHER_MAKE');
  });

  it('reports a row error when an alias and the brand name spell the same make', () => {
    const ctx = context({
      canonicalMakeByKey: new Map([
        ['VW', 'VOLKSWAGEN'],
        ['VOLKSWAGEN', 'VOLKSWAGEN'],
      ]),
      brandIdByMake: new Map([['VOLKSWAGEN', 3]]),
    });
    const first = plan(ctx, 1, record('1', 'VW', 'A1'));
    const second = plan(ctx, 2, record('2', 'Volkswagen', 'A1'));
    expect(first.normalized).toMatchObject({ code: 'VO-A1', make_brand_id: 3 });
    expect(second.action).toBe(ImportRowAction.ERROR);
    expect(second.errors[0].code).toBe('IMPORT_DUPLICATE_CODE_IN_FILE');
  });

  it('uses the prefix configured for the brand name on an alias spelling', () => {
    const ctx = context({
      makePrefixes: { VOLKSWAGEN: 'VAG-' },
      canonicalMakeByKey: new Map([['VW', 'VOLKSWAGEN']]),
    });
    expect(plan(ctx, 1, record('1', 'VW', 'A1')).normalized).toMatchObject({
      code: 'VAG-A1',
    });
  });

  it('derives default and configured prefixes', () => {
    expect(
      resolveLaborMakePrefix(
        { canonical: 'CITROEN', raw: 'CITROEN' },
        undefined,
      ),
    ).toBe('CI-');
    expect(
      normalizeLaborMakePrefixes({ 'Example Make': ' ex- ', X: '' }),
    ).toEqual({
      EXAMPLEMAKE: 'EX-',
    });
    expect(
      normalizeImportOptions({ labor_make_prefixes: { 'Example Make': 'ex-' } })
        .labor_make_prefixes,
    ).toEqual({ EXAMPLEMAKE: 'EX-' });
  });
});

describe('labor-operation-import hours to AW', () => {
  const minutes = (brandId: number | null) => (brandId === 7 ? 5 : 6);

  it('uses the minutes of the row make', () => {
    const ctx = context({
      awMinutesFor: minutes,
      brandIdByMake: new Map([['EXAMPLEMAKE', 7]]),
    });
    const result = plan(ctx, 1, {
      ...record('1', 'Example Make', 'A1'),
      standard_aw: '1.00',
    });
    expect(result.normalized).toMatchObject({
      standard_aw: 12,
      standard_hours: 1,
    });
  });

  it('keeps the make of an existing operation when the row has none', () => {
    const ctx = context({
      awMinutesFor: minutes,
      operationByCode: new Map([['ex-a123', 'op-1']]),
      operationById: new Map([
        ['op-1', existingOperation({ standard_aw: 12 })],
      ]),
    });
    const result = plan(ctx, 1, {
      ...record('1', '', 'EX-A123'),
      standard_aw: '1.00',
    });
    expect(result.action).toBe(ImportRowAction.SKIP);
    expect(result.normalized).toMatchObject({ standard_aw: 12 });
  });

  it('uses the minutes of the fitment make when the row has no make column', () => {
    const ctx = context({
      awMinutesFor: minutes,
      brandIdByMake: new Map([['EXAMPLEMAKE', 7]]),
    });
    const result = plan(ctx, 1, {
      ...record('1', '', 'A1'),
      fitment_make: 'Example Make',
      fitment_model: 'Model A',
      standard_aw: '1.00',
    });
    expect(result.normalized).toMatchObject({ standard_aw: 12 });
    expect(result.normalized).not.toHaveProperty('make_brand_id');
  });
});
