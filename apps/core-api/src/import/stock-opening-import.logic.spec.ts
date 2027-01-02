import { describe, expect, it } from 'vitest';
import { ImportRowAction, LocationType } from '@prisma/client';
import {
  formatCostBasis,
  planStockOpeningRow,
  stateKey,
  type StockOpeningPlanContext,
} from './stock-opening-import.logic.js';

const MAPPING = {
  external_id: 'external_id',
  part_external_id: 'part_external_id',
  site_code: 'site_code',
  bin_code: 'bin_code',
  quantity: 'quantity',
  unit_cost: 'unit_cost',
};

function record(overrides: Record<string, string> = {}) {
  return {
    external_id: 'S-1',
    part_external_id: 'P-1',
    site_code: 'MAIN',
    bin_code: 'A-01',
    quantity: '10.000',
    unit_cost: '2.50',
    ...overrides,
  };
}

function context(
  overrides: Partial<StockOpeningPlanContext> = {},
): StockOpeningPlanContext {
  return {
    cutoverDate: '2026-12-31',
    options: {},
    partIdByExternalId: new Map([['P-1', 'part-1']]),
    partById: new Map([['part-1', { sku: 'SKU-1', unit: 'l' }]]),
    siteByCode: new Map([['MAIN', { id: 'site-1' }]]),
    locationsBySite: new Map([
      [
        'site-1',
        new Map([
          ['A-01', { id: 'loc-1', type: LocationType.bin, deleted: false }],
          ['DEF', { id: 'loc-def', type: LocationType.bin, deleted: false }],
        ]),
      ],
    ]),
    openingByKey: new Map(),
    onHandMillisByKey: new Map(),
    otherOpeningDateByKey: new Map(),
    externalIdSeenInFile: new Map(),
    tupleSeenInFile: new Map(),
    ...overrides,
  };
}

const plan = (rec: Record<string, string>, ctx = context()) =>
  planStockOpeningRow(2, rec, MAPPING, ctx);

describe('planStockOpeningRow', () => {
  it('creates an opening for a new part/bin and values the row', () => {
    const row = plan(record());
    expect(row.action).toBe(ImportRowAction.CREATE);
    expect(row.normalized).toMatchObject({
      part_id: 'part-1',
      location_id: 'loc-1',
      delta: '10.000',
      existing_quantity: '0.000',
      line_value: '25.00',
      cutover_date: '2026-12-31',
    });
  });

  it('matches a lower-case bin_code against the upper-case stored code (AUT-2152)', () => {
    const row = plan(record({ bin_code: ' a-01 ' }));
    expect(row.action).toBe(ImportRowAction.CREATE);
    expect(row.normalized).toMatchObject({ location_id: 'loc-1' });
    expect(row.warnings ?? []).toEqual([]);
  });

  it('maps a lower-case default_location_code to the stored code (AUT-2152)', () => {
    const row = plan(
      record({ bin_code: 'missing' }),
      context({
        options: {
          missing_bin_mode: 'default_location',
          default_location_code: 'def',
        },
      }),
    );
    expect(row.normalized).toMatchObject({ location_id: 'loc-def' });
  });

  it('is a no-op when the posted opening already matches', () => {
    const ctx = context({
      openingByKey: new Map([
        [
          stateKey('part-1', 'loc-1'),
          {
            quantityMillis: 10_000n,
            unitCost: formatCostBasis(250n),
            hasLaterMovement: true,
          },
        ],
      ]),
    });
    expect(plan(record(), ctx).action).toBe(ImportRowAction.SKIP);
  });

  it('plans only the delta of a changed quantity', () => {
    const ctx = context({
      openingByKey: new Map([
        [
          stateKey('part-1', 'loc-1'),
          {
            quantityMillis: 4_000n,
            unitCost: formatCostBasis(250n),
            hasLaterMovement: false,
          },
        ],
      ]),
      onHandMillisByKey: new Map([[stateKey('part-1', 'loc-1'), 4_000n]]),
    });
    const row = plan(record(), ctx);
    expect(row.action).toBe(ImportRowAction.UPDATE);
    expect(row.normalized).toMatchObject({
      existing_quantity: '4.000',
      delta: '6.000',
    });
  });

  it('refuses a delta once another movement was posted', () => {
    const ctx = context({
      openingByKey: new Map([
        [
          stateKey('part-1', 'loc-1'),
          {
            quantityMillis: 4_000n,
            unitCost: formatCostBasis(250n),
            hasLaterMovement: true,
          },
        ],
      ]),
    });
    const row = plan(record(), ctx);
    expect(row.action).toBe(ImportRowAction.ERROR);
    expect(row.errors[0].code).toBe('IMPORT_MOVEMENT_AFTER_OPENING');
  });

  it('refuses a row while an opening of another date is in stock (AUT-4482)', () => {
    const ctx = context({
      otherOpeningDateByKey: new Map([
        [stateKey('part-1', 'loc-1'), '2026-03-01'],
      ]),
    });
    const row = plan(record(), ctx);
    expect(row.action).toBe(ImportRowAction.ERROR);
    expect(row.errors).toEqual([
      expect.objectContaining({
        code: 'IMPORT_OPENING_OTHER_CUTOVER_DATE',
        message: expect.stringContaining('2026-03-01'),
        params: { date: '2026-03-01' },
      }),
    ]);
  });

  it('blocks a cost-only difference', () => {
    const ctx = context({
      openingByKey: new Map([
        [
          stateKey('part-1', 'loc-1'),
          {
            quantityMillis: 10_000n,
            unitCost: formatCostBasis(300n),
            hasLaterMovement: false,
          },
        ],
      ]),
    });
    const row = plan(record(), ctx);
    expect(row.action).toBe(ImportRowAction.ERROR);
    expect(row.errors[0].code).toBe('IMPORT_OPENING_COST_DIFFERS');
  });

  it('errors on negative quantity and unknown part', () => {
    expect(plan(record({ quantity: '-1.000' })).errors[0].code).toBe(
      'IMPORT_NEGATIVE_QUANTITY',
    );
    expect(plan(record({ part_external_id: 'P-9' })).errors[0].code).toBe(
      'IMPORT_UNKNOWN_PART',
    );
  });

  it('errors on unknown site and capacity overflow', () => {
    expect(plan(record({ site_code: 'NOPE' })).errors[0].code).toBe(
      'IMPORT_PART_SITE_UNKNOWN_SITE',
    );
    expect(plan(record({ quantity: '10000000.000' })).action).toBe(
      ImportRowAction.ERROR,
    );
  });

  it('plans a missing bin as created, with a warning', () => {
    const row = plan(record({ bin_code: 'NEW-1' }));
    expect(row.action).toBe(ImportRowAction.CREATE);
    expect(row.normalized).toMatchObject({
      create_bin: true,
      location_id: null,
      location_code: 'NEW-1',
    });
    expect(row.warnings[0].code).toBe('IMPORT_BIN_WILL_BE_CREATED');
  });

  it('maps a missing bin to the default location when asked', () => {
    const ctx = context({
      options: {
        missing_bin_mode: 'default_location',
        default_location_code: 'DEF',
      },
    });
    const row = plan(record({ bin_code: 'NEW-1' }), ctx);
    expect(row.normalized).toMatchObject({
      create_bin: false,
      location_id: 'loc-def',
    });
    expect(row.warnings[0].code).toBe('IMPORT_BIN_MAPPED_TO_DEFAULT');
  });

  it.each(['fach 3 ä!', 'A B', 'A_1'])(
    'does not create a bin with the invalid code %j (AUT-2565)',
    (binCode) => {
      const row = plan(record({ bin_code: binCode }));
      expect(row.action).toBe(ImportRowAction.ERROR);
      expect(row.errors[0]).toMatchObject({
        code: 'IMPORT_BIN_CODE_INVALID',
        field: 'bin_code',
      });
      expect(row.normalized).toBeNull();
    },
  );

  it('still resolves an existing legacy bin by lookup', () => {
    const ctx = context();
    ctx.locationsBySite.get('site-1')!.set('ALT Ä', {
      id: 'loc-legacy',
      type: LocationType.bin,
      deleted: false,
    });
    expect(plan(record({ bin_code: 'alt ä' }), ctx).normalized).toMatchObject({
      location_id: 'loc-legacy',
      create_bin: false,
    });
  });

  it('errors when the default location is missing', () => {
    const ctx = context({
      options: {
        missing_bin_mode: 'default_location',
        default_location_code: 'GONE',
      },
    });
    expect(plan(record({ bin_code: 'NEW-1' }), ctx).action).toBe(
      ImportRowAction.ERROR,
    );
  });

  it('errors when two rows resolve to the same part, site and bin', () => {
    const ctx = context();
    expect(plan(record(), ctx).action).toBe(ImportRowAction.CREATE);
    const second = plan(record({ external_id: 'S-2' }), ctx);
    expect(second.errors[0].code).toBe('IMPORT_DUPLICATE_STOCK_OPENING_KEY');
  });

  it.each([
    ['2,5', '12,50', '2.500', '12.50'],
    ['1.234,5', '1.234,56', '1234.500', '1234.56'],
    ['10.000', '2.50', '10.000', '2.50'],
  ])(
    'reads quantity %o and unit cost %o (AUT-4307)',
    (quantity, unitCost, readQuantity, readCost) => {
      const row = plan(record({ quantity, unit_cost: unitCost }));
      expect(row.normalized).toMatchObject({
        quantity: readQuantity,
        unit_cost: readCost,
      });
    },
  );

  it.each(['1,234,5', '12.34,5', '2,', ',5'])(
    'refuses the quantity %o',
    (quantity) => {
      expect(plan(record({ quantity })).action).toBe(ImportRowAction.ERROR);
    },
  );

  it('requires a cutover date', () => {
    const row = plan(record(), context({ cutoverDate: '' }));
    expect(row.errors[0].code).toBe('IMPORT_CUTOVER_DATE_REQUIRED');
  });

  it('skips a zero quantity with nothing posted yet', () => {
    expect(plan(record({ quantity: '0.000' })).action).toBe(
      ImportRowAction.SKIP,
    );
  });
});

describe('planStockOpeningRow: whole quantities for piece units (AUT-4305)', () => {
  const withUnit = (
    unit: string,
    overrides: Partial<StockOpeningPlanContext> = {},
  ) =>
    context({
      partById: new Map([['part-1', { sku: 'SKU-1', unit }]]),
      ...overrides,
    });

  it('marks a fraction on a piece item and names row, SKU, unit and quantity', () => {
    const row = plan(record({ quantity: '4.500' }), withUnit('Stk'));
    expect(row.action).toBe(ImportRowAction.ERROR);
    expect(row.errors).toEqual([
      {
        code: 'IMPORT_QUANTITY_NOT_WHOLE',
        message:
          'Row 2, SKU SKU-1: quantity 4.5 is not a whole number, but unit "Stk" is counted in whole pieces',
        field: 'quantity',
        params: { row: '2', sku: 'SKU-1', unit: 'Stk', quantity: '4.5' },
      },
    ]);
  });

  it.each(['l', 'm', 'kg'])('accepts three decimals for unit %s', (unit) => {
    const row = plan(record({ quantity: '4.125' }), withUnit(unit));
    expect(row.action).toBe(ImportRowAction.CREATE);
    expect(row.normalized).toMatchObject({ delta: '4.125' });
  });

  it('accepts a whole quantity on a piece item', () => {
    const row = plan(record({ quantity: '4.000' }), withUnit('Stk'));
    expect(row.action).toBe(ImportRowAction.CREATE);
  });

  it('leaves an unchanged fractional opening as a no-op', () => {
    const ctx = withUnit('Stk', {
      openingByKey: new Map([
        [
          stateKey('part-1', 'loc-1'),
          {
            quantityMillis: 4_500n,
            unitCost: formatCostBasis(250n),
            hasLaterMovement: false,
          },
        ],
      ]),
    });
    expect(plan(record({ quantity: '4.5' }), ctx).action).toBe(
      ImportRowAction.SKIP,
    );
  });
});
