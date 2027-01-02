import { describe, expect, it } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import {
  laborRecordsEqual,
  normalizeLaborOperationRow,
  planLaborOperationDryRunRow,
  resolveLaborCategoryId,
} from './labor-operation-import.logic.js';
import type { ImportRowIssue } from './import.types.js';

const mapping = {
  external_id: 'Arbeitswert-Nr',
  code: 'AW-Code',
  description: 'Beschreibung',
  standard_aw: 'AW',
  hourly_rate: 'Stundensatz',
  category_name: 'Kategorie',
  fitment_make: 'Marke',
  fitment_model: 'Modell',
  fitment_year_from: 'Baujahr von',
  fitment_year_to: 'Baujahr bis',
  fitment_engine_code: 'Motorcode',
};

function emptyContext() {
  return {
    mappingByExternalId: new Map<string, string>(),
    operationByCode: new Map<string, string>(),
    operationById: new Map(),
    categoryByName: new Map([['mechanik', 'cat-1']]),
    externalIdSeenInFile: new Map<string, number>(),
    codeSeenInFile: new Map<string, number>(),
    awMinutesFor: () => 6,
  };
}

const existingWithFitment = {
  code: 'AW-100',
  description: 'Oil change',
  standard_aw: 15,
  hourly_rate: 85,
  internal_cost: null as number | null,
  category_id: 'cat-1' as string | null,
  fitments: [
    {
      make: 'VW',
      model: 'Golf',
      year_from: 2015,
      year_to: 2020,
      engine_code: 'ABC',
    },
  ],
};

describe('labor-operation-import.logic', () => {
  it('requires external_id and code', () => {
    const result = normalizeLaborOperationRow(
      {
        'AW-Code': 'AW1',
        Beschreibung: 'Oil change',
        AW: '1,0',
        Stundensatz: '80',
      },
      mapping,
      emptyContext(),
    );
    expect(result.row).toBeNull();
    expect(result.issues.some((issue) => issue.field === 'external_id')).toBe(
      true,
    );
  });

  it('warns when category name is unknown', () => {
    const warnings: ImportRowIssue[] = [];
    const categoryId = resolveLaborCategoryId(
      'Unknown',
      emptyContext(),
      warnings,
    );
    expect(categoryId).toBeNull();
    expect(
      warnings.some((warning) => warning.code === 'LABOR_CATEGORY_UNKNOWN'),
    ).toBe(true);
  });

  it('warns on invalid fitment year without treating the row as changed', () => {
    const payload = {
      external_id: '100',
      code: 'AW-100',
      description: 'Oil change',
      standard_aw: 15,
      hourly_rate: 85,
      internal_cost: null,
      category_id: 'cat-1',
      fitment: { make: 'VW', model: 'Golf' },
    };
    expect(laborRecordsEqual(existingWithFitment, payload, false)).toBe(true);
  });

  it('plans CREATE for a new labor operation', () => {
    const context = emptyContext();
    const normalized = normalizeLaborOperationRow(
      {
        'Arbeitswert-Nr': '100',
        'AW-Code': 'AW-100',
        Beschreibung: 'Oil change',
        AW: '1,5',
        Stundensatz: '85,00',
        Kategorie: 'Mechanik',
        Marke: 'VW',
        Modell: 'Golf',
      },
      mapping,
      context,
    ).row!;
    const planned = planLaborOperationDryRunRow(
      1,
      normalized,
      context,
      { update_existing: true },
      [],
    );
    expect(planned.action).toBe(ImportRowAction.CREATE);
    expect(planned.normalized?.category_id).toBe('cat-1');
    expect(planned.normalized?.fitment).toMatchObject({
      make: 'VW',
      model: 'Golf',
    });
  });

  it('plans SKIP when an existing fitment row is unchanged', () => {
    const context = emptyContext();
    context.operationByCode.set('aw-100', 'op-1');
    context.operationById.set('op-1', existingWithFitment);
    const normalized = normalizeLaborOperationRow(
      {
        'Arbeitswert-Nr': '100',
        'AW-Code': 'AW-100',
        Beschreibung: 'Oil change',
        AW: '1,5',
        Stundensatz: '85,00',
        Kategorie: 'Mechanik',
        Marke: 'VW',
        Modell: 'Golf',
        'Baujahr von': '2015',
        'Baujahr bis': '2020',
        Motorcode: 'ABC',
      },
      mapping,
      context,
    ).row!;
    const planned = planLaborOperationDryRunRow(
      1,
      normalized,
      context,
      { update_existing: true },
      [],
    );
    expect(planned.action).toBe(ImportRowAction.SKIP);
  });

  it('plans UPDATE when fitment year changes', () => {
    const context = emptyContext();
    context.operationByCode.set('aw-100', 'op-1');
    context.operationById.set('op-1', existingWithFitment);
    const normalized = normalizeLaborOperationRow(
      {
        'Arbeitswert-Nr': '100',
        'AW-Code': 'AW-100',
        Beschreibung: 'Oil change',
        AW: '1,5',
        Stundensatz: '85,00',
        Kategorie: 'Mechanik',
        Marke: 'VW',
        Modell: 'Golf',
        'Baujahr von': '2016',
        'Baujahr bis': '2020',
        Motorcode: 'ABC',
      },
      mapping,
      context,
    ).row!;
    const planned = planLaborOperationDryRunRow(
      1,
      normalized,
      context,
      { update_existing: true },
      [],
    );
    expect(planned.action).toBe(ImportRowAction.UPDATE);
  });

  it('errors on duplicate code in file', () => {
    const context = emptyContext();
    context.codeSeenInFile.set('aw-100', 1);
    const row = normalizeLaborOperationRow(
      {
        'Arbeitswert-Nr': '101',
        'AW-Code': 'AW-100',
        Beschreibung: 'Duplicate',
        AW: '1',
        Stundensatz: '80',
      },
      mapping,
      context,
    ).row!;
    const planned = planLaborOperationDryRunRow(2, row, context, {}, []);
    expect(planned.action).toBe(ImportRowAction.ERROR);
    expect(
      planned.errors.some(
        (error) => error.code === 'IMPORT_DUPLICATE_CODE_IN_FILE',
      ),
    ).toBe(true);
  });

  it('skips existing operations when update_existing is false', () => {
    const context = emptyContext();
    context.operationByCode.set('aw-200', 'op-1');
    context.operationById.set('op-1', {
      code: 'AW-200',
      description: 'Existing',
      standard_aw: 1,
      hourly_rate: 80,
      internal_cost: null,
      category_id: null,
      fitments: [],
    });
    const row = normalizeLaborOperationRow(
      {
        'Arbeitswert-Nr': '200',
        'AW-Code': 'AW-200',
        Beschreibung: 'Changed',
        AW: '2',
        Stundensatz: '90',
      },
      mapping,
      context,
    ).row!;
    const planned = planLaborOperationDryRunRow(1, row, context, {}, []);
    expect(planned.action).toBe(ImportRowAction.SKIP);
  });

  it('warns when fitment year is invalid', () => {
    const result = normalizeLaborOperationRow(
      {
        'Arbeitswert-Nr': '100',
        'AW-Code': 'AW-100',
        Beschreibung: 'Oil change',
        AW: '1,5',
        Stundensatz: '85,00',
        Marke: 'VW',
        Modell: 'Golf',
        'Baujahr von': 'not-a-year',
      },
      mapping,
      emptyContext(),
    );
    expect(result.warnings.some((w) => w.code === 'IMPORT_YEAR_INVALID')).toBe(
      true,
    );
    expect(result.row?.fitment).toMatchObject({ make: 'VW', model: 'Golf' });
    expect(result.row?.fitment).not.toHaveProperty('year_from');
  });
});

describe('labor import fixed price (AUT-4352)', () => {
  const row = (fixed: string, hours = '1,0') =>
    normalizeLaborOperationRow(
      {
        'Arbeitswert-Nr': 'AW-1',
        'AW-Code': 'AU',
        Beschreibung: 'Emissions test',
        AW: hours,
        Stundensatz: '100,00',
        Festpreis: fixed,
      },
      { ...mapping, fixed_price_net: 'Festpreis' },
      emptyContext(),
    );
  const codes = (result: ReturnType<typeof row>) =>
    result.warnings.map((warning) => warning.code);

  it('warns when the fixed price is far from time x rate', () => {
    expect(codes(row('49,00'))).toContain('LABOR_FIXED_PRICE_DIFFERS');
    expect(codes(row('110,00'))).not.toContain('LABOR_FIXED_PRICE_DIFFERS');
  });

  it('keeps free of charge apart from an empty field, without a warning', () => {
    expect(row('0').row?.fixed_price_net).toBe(0);
    expect(codes(row('0'))).not.toContain('LABOR_FIXED_PRICE_DIFFERS');
    expect(row('').row).not.toHaveProperty('fixed_price_net');
  });

  it('accepts a fixed price without a time', () => {
    const result = row('35,00', '');
    expect(result.issues).toEqual([]);
    expect(result.row).toMatchObject({
      standard_hours: 0,
      fixed_price_net: 35,
    });
  });

  it('refuses an unreadable fixed price', () => {
    expect(row('-1').issues.map((issue) => issue.code)).toContain(
      'IMPORT_INVALID_FIXED_PRICE',
    );
  });

  it('keeps the stored time of an existing operation when the time cell is empty', () => {
    const context = emptyContext();
    context.operationByCode.set('au', 'op-1');
    context.operationById.set('op-1', {
      ...existingWithFitment,
      code: 'AU',
      fitments: [],
    });

    const planned = planLaborOperationDryRunRow(
      1,
      row('35,00', '').row!,
      context,
      { update_existing: true },
      [],
    );

    expect(planned.action).toBe(ImportRowAction.UPDATE);
    expect(planned.normalized).toMatchObject({ fixed_price_net: 35 });
    expect(planned.normalized).not.toHaveProperty('standard_aw');
  });
});

describe('labor operation import plausibility', () => {
  const normalize = (cells: Record<string, string>) =>
    normalizeLaborOperationRow(
      {
        'Arbeitswert-Nr': '100',
        'AW-Code': 'AW-100',
        Beschreibung: 'Oil change',
        AW: '1,0',
        Stundensatz: '80',
        Marke: 'VW',
        Modell: 'Golf',
        ...cells,
      },
      { ...mapping, fixed_price_net: 'Festpreis' },
      emptyContext(),
    );

  it('rejects a fitment whose year from is after year to', () => {
    const result = normalize({
      'Baujahr von': '2023',
      'Baujahr bis': '2019',
    });
    expect(result.row).toBeNull();
    expect(result.issues).toEqual([
      expect.objectContaining({ code: 'LABOR_FITMENT_YEAR_ORDER' }),
    ]);
  });

  it('accepts the same year from and to', () => {
    const result = normalize({
      'Baujahr von': '2019',
      'Baujahr bis': '2019',
    });
    expect(result.issues).toEqual([]);
  });

  it('warns when the time and the hourly rate are 0', () => {
    const result = normalize({ AW: '0', Stundensatz: '0' });
    expect(result.warnings.map((w) => w.code)).toEqual([
      'LABOR_TIME_ZERO',
      'LABOR_HOURLY_RATE_ZERO',
    ]);
  });

  it('does not warn about 0 when a fixed price is set', () => {
    const result = normalize({ AW: '0', Stundensatz: '0', Festpreis: '50' });
    expect(result.warnings).toEqual([]);
  });
});
