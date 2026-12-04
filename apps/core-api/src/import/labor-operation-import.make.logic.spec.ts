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

  it('skips unchanged rows and keeps the stored code when the prefix changes', () => {
    const ctx = context({
      makePrefixes: { EXAMPLEMAKE: 'ZZ-' },
      mappingByExternalId: new Map([['1', 'op-1']]),
      brandIdByMake: new Map([['EXAMPLEMAKE', 7]]),
      operationById: new Map([
        [
          'op-1',
          {
            code: 'EX-A123',
            description: 'Oil change',
            standard_aw: 1.5,
            hourly_rate: 85,
            internal_cost: null,
            category_id: null,
            fitments: [],
            make_brand_id: 7,
          },
        ],
      ]),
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
        [
          'op-1',
          {
            code: 'EX-A123',
            description: 'Old text',
            standard_aw: 1.5,
            hourly_rate: 85,
            internal_cost: null,
            category_id: null,
            fitments: [],
            make_brand_id: 7,
          },
        ],
      ]),
    });
    const result = plan(ctx, 1, record('1', 'Example Make', 'A123'));
    expect(result.action).toBe(ImportRowAction.UPDATE);
  });

  it('flags an unmapped code that belongs to another make', () => {
    const ctx = context({
      operationByCode: new Map([['ex-a123', 'op-1']]),
      brandIdByMake: new Map([['EXAMPLEMAKE', 8]]),
      operationById: new Map([
        [
          'op-1',
          {
            code: 'EX-A123',
            description: 'Oil change',
            standard_aw: 1.5,
            hourly_rate: 85,
            internal_cost: null,
            category_id: null,
            fitments: [],
            make_brand_id: 7,
          },
        ],
      ]),
    });
    const result = plan(ctx, 1, record('9', 'Example Make', 'A123'));
    expect(result.action).toBe(ImportRowAction.ERROR);
  });

  it('flags an unmapped code of another make when the make has no brand yet', () => {
    const ctx = context({
      operationByCode: new Map([['ex-a123', 'op-1']]),
      operationById: new Map([
        [
          'op-1',
          {
            code: 'EX-A123',
            description: 'Oil change',
            standard_aw: 1.5,
            hourly_rate: 85,
            internal_cost: null,
            category_id: null,
            fitments: [],
            make_brand_id: 7,
          },
        ],
      ]),
    });
    const result = plan(ctx, 1, record('9', 'Exotic Make', 'A123'));
    expect(result.action).toBe(ImportRowAction.ERROR);
    expect(result.errors[0].code).toBe('IMPORT_LABOR_CODE_CONFLICT');
  });

  it('skips the same file imported again', () => {
    const ctx = context({
      mappingByExternalId: new Map([['1', 'op-1']]),
      brandIdByMake: new Map([['EXAMPLEMAKE', 7]]),
      operationById: new Map([
        [
          'op-1',
          {
            code: 'EX-A123',
            description: 'Oil change',
            standard_aw: 1.5,
            hourly_rate: 85,
            internal_cost: null,
            category_id: null,
            fitments: [],
            make_brand_id: 7,
          },
        ],
      ]),
    });
    expect(plan(ctx, 1, record('1', 'Example Make', 'A123')).action).toBe(
      ImportRowAction.SKIP,
    );
  });

  it('derives default and configured prefixes', () => {
    expect(resolveLaborMakePrefix('Citroën', undefined)).toBe('CI-');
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
