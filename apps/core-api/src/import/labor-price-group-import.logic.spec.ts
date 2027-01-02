import { describe, expect, it } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import {
  normalizeLaborPriceGroupRow,
  planLaborPriceGroupDryRunRow,
  type LaborPriceGroupMatchContext,
} from './labor-price-group-import.logic.js';

const MAPPING = {
  external_id: 'external_id',
  code: 'code',
  name: 'name',
  hourly_rate: 'hourly_rate',
  is_active: 'is_active',
};

function record(overrides: Record<string, string> = {}) {
  return {
    external_id: 'PG-1',
    code: 'SYN-A',
    name: 'Synthetic rate',
    hourly_rate: '95,50',
    is_active: '',
    ...overrides,
  };
}

function context(
  overrides: Partial<LaborPriceGroupMatchContext> = {},
): LaborPriceGroupMatchContext {
  return {
    mappingByExternalId: new Map(),
    groupByCode: new Map(),
    groupById: new Map(),
    externalIdSeenInFile: new Map(),
    codeSeenInFile: new Map(),
    ...overrides,
  };
}

function plan(
  rowNo: number,
  rec: Record<string, string>,
  ctx: LaborPriceGroupMatchContext,
  options = {},
) {
  const { row } = normalizeLaborPriceGroupRow(rec, MAPPING);
  if (!row) {
    throw new Error('row should normalize');
  }
  return planLaborPriceGroupDryRunRow(rowNo, row, ctx, options);
}

describe('labor price group import logic', () => {
  it.each(['-1', 'abc', '10,555', '', '100000000'])(
    'rejects hourly_rate %o as a row error',
    (rate) => {
      const { row, issues } = normalizeLaborPriceGroupRow(
        record({ hourly_rate: rate }),
        MAPPING,
      );
      expect(row).toBeNull();
      expect(issues).toEqual([
        expect.objectContaining({
          code: 'IMPORT_INVALID_HOURLY_RATE',
          field: 'hourly_rate',
        }),
      ]);
    },
  );

  it('accepts zero and two decimals', () => {
    for (const [raw, value] of [
      ['0', 0],
      ['85.5', 85.5],
      ['1.234,56', 1234.56],
    ] as const) {
      expect(
        normalizeLaborPriceGroupRow(record({ hourly_rate: raw }), MAPPING).row
          ?.hourly_rate,
      ).toBe(value);
    }
  });

  it('requires external_id, code and name; rejects an unknown is_active', () => {
    const { issues } = normalizeLaborPriceGroupRow(
      record({ external_id: '', code: '', name: '', is_active: 'maybe' }),
      MAPPING,
    );
    expect(issues.map((i) => i.field)).toEqual([
      'external_id',
      'code',
      'name',
      'is_active',
    ]);
  });

  it('reports a duplicate code in one file as a row error', () => {
    const ctx = context();
    expect(plan(1, record(), ctx).action).toBe(ImportRowAction.CREATE);
    const duplicate = plan(
      2,
      record({ external_id: 'PG-2', code: 'syn-a' }),
      ctx,
    );
    expect(duplicate.action).toBe(ImportRowAction.ERROR);
    expect(duplicate.errors).toEqual([
      expect.objectContaining({ code: 'IMPORT_DUPLICATE_CODE_IN_FILE' }),
    ]);
  });

  it('skips an unchanged existing group and updates a changed one', () => {
    const existing = {
      code: 'SYN-A',
      name: 'Synthetic rate',
      hourly_rate: 95.5,
      is_active: true,
    };
    const ctx = () =>
      context({
        mappingByExternalId: new Map([['PG-1', 'g1']]),
        groupByCode: new Map([['syn-a', 'g1']]),
        groupById: new Map([['g1', existing]]),
      });
    const options = { update_existing: true };
    expect(plan(1, record(), ctx(), options).action).toBe(ImportRowAction.SKIP);
    expect(plan(1, record({ hourly_rate: '99' }), ctx(), options).action).toBe(
      ImportRowAction.UPDATE,
    );
    expect(plan(1, record({ hourly_rate: '99' }), ctx()).action).toBe(
      ImportRowAction.SKIP,
    );
  });

  it('rejects an external id and a code that point to different groups', () => {
    const ctx = context({
      mappingByExternalId: new Map([['PG-1', 'g1']]),
      groupByCode: new Map([['syn-a', 'g2']]),
    });
    expect(plan(1, record(), ctx).action).toBe(ImportRowAction.ERROR);
  });
});
