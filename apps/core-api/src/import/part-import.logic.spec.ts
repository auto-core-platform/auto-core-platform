import { ImportRowAction } from '@prisma/client';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import { skuKey } from '../inventory/catalog-item-sku.js';
import {
  normalizePartRow,
  planPartDryRunRows,
  type PartMatchContext,
} from './part-import.logic.js';

function emptyPartContext(): PartMatchContext {
  return {
    mappingByExternalId: new Map(),
    itemBySku: new Map(),
    itemByEan: new Map(),
    itemById: new Map(),
    brandByName: new Map([
      ['bosch', { id: 10, name: 'Bosch' }],
      ['ate', { id: 11, name: 'ATE' }],
    ]),
    revenueGroupByCode: new Map([
      ['RG-PARTS', { id: 20, name: 'Teile', account_number: 'RG-PARTS' }],
      ['teile', { id: 20, name: 'Teile', account_number: 'RG-PARTS' }],
    ]),
    vendorIdByExternalId: new Map([['V-001', 'vendor-uuid-1']]),
    supersededByIdInDb: new Map(),
  };
}

const IDENTITY_MAPPING: Record<string, string> = {
  external_id: 'external_id',
  sku: 'sku',
  name: 'name',
  unit: 'unit',
  cost_price: 'cost_price',
  retail_price: 'retail_price',
  ean: 'ean',
  make: 'make',
  revenue_group_code: 'revenue_group_code',
  vendor_external_id: 'vendor_external_id',
  vendor_part_no: 'vendor_part_no',
  superseded_by_external_id: 'superseded_by_external_id',
  core_charge_net: 'core_charge_net',
  is_core_part: 'is_core_part',
};

function makePartRecord(
  overrides: Partial<Record<string, string>> = {},
): Record<string, string> {
  return {
    external_id: 'P-001',
    sku: '0451103316',
    name: 'Ölfilter',
    unit: 'pcs',
    cost_price: '5.50',
    retail_price: '12.90',
    ean: '4047024123456',
    make: 'Bosch',
    revenue_group_code: 'RG-PARTS',
    vendor_external_id: 'V-001',
    vendor_part_no: 'SUP-0451',
    superseded_by_external_id: '',
    core_charge_net: '0.00',
    is_core_part: 'false',
    ...overrides,
  };
}

describe('part-import.logic', () => {
  it.each(['Stk', 'Stück', 'pcs', 'Liter', 'Satz'])(
    'maps the known unit "%s" without a warning (AUT-3487)',
    (unit) => {
      const { warnings } = normalizePartRow(
        makePartRecord({ unit }),
        IDENTITY_MAPPING,
        'test',
        emptyPartContext(),
      );
      expect(warnings.map((w) => w.code)).not.toContain(
        IMPORT_ERROR_CODES.UNKNOWN_UNIT,
      );
    },
  );

  it('reports an unknown unit with its field and keeps the value (AUT-3487)', () => {
    const { row, warnings } = normalizePartRow(
      makePartRecord({
        unit: '100',
        vendor_external_id: '',
        vendor_part_no: '',
      }),
      IDENTITY_MAPPING,
      'test',
      emptyPartContext(),
    );
    expect(warnings).toContainEqual(
      expect.objectContaining({
        code: IMPORT_ERROR_CODES.UNKNOWN_UNIT,
        field: 'unit',
      }),
    );
    expect(row?.unit).toBe('100');
  });

  it('plans CatalogItem creation with SKU, prices, GS1 EAN, brand, revenue group, and VendorArticle', () => {
    const context = emptyPartContext();
    // 4006381333931 is a valid EAN-13 (check digit 1)
    const rows = [
      makePartRecord({
        ean: '4006381333931',
      }),
    ];

    const results = planPartDryRunRows(
      rows,
      IDENTITY_MAPPING,
      'incadea:pilot',
      {},
      context,
    );

    expect(results).toHaveLength(1);
    expect(results[0]?.action).toBe(ImportRowAction.CREATE);
    expect(results[0]?.errors).toEqual([]);
    expect(results[0]?.normalized).toMatchObject({
      external_id: 'P-001',
      sku: '0451103316',
      name: 'Ölfilter',
      unit: 'pcs',
      cost_price: 5.5,
      retail_price: 12.9,
      ean: '4006381333931',
      brand_id: 10,
      revenue_group_id: 20,
      source_system: 'incadea:pilot',
      external_article_id: 'P-001',
      vendor_id: 'vendor-uuid-1',
      vendor_part_no: 'SUP-0451',
      is_core_part: false,
      core_charge_net: 0,
    });
  });

  it('raises warning and still creates item when vendor_external_id is unknown', () => {
    const context = emptyPartContext();
    const results = planPartDryRunRows(
      [
        makePartRecord({
          ean: '',
          vendor_external_id: 'V-UNKNOWN',
          vendor_part_no: 'SUP-999',
        }),
      ],
      IDENTITY_MAPPING,
      'incadea:pilot',
      {},
      context,
    );

    expect(results[0]?.action).toBe(ImportRowAction.CREATE);
    expect(results[0]?.normalized).toMatchObject({
      vendor_id: null,
      vendor_part_no: null,
    });
    expect(results[0]?.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: IMPORT_ERROR_CODES.UNKNOWN_VENDOR,
          field: 'vendor_external_id',
        }),
      ]),
    );
  });

  it('resolves supersession chains across rows and errors on supersession cycles', () => {
    const context = emptyPartContext();
    const results = planPartDryRunRows(
      [
        makePartRecord({
          external_id: 'P-OLD',
          sku: 'SKU-OLD',
          ean: '',
          superseded_by_external_id: 'P-NEW',
        }),
        makePartRecord({
          external_id: 'P-NEW',
          sku: 'SKU-NEW',
          ean: '',
          superseded_by_external_id: '',
        }),
        makePartRecord({
          external_id: 'P-CYC-1',
          sku: 'SKU-CYC-1',
          ean: '',
          superseded_by_external_id: 'P-CYC-2',
        }),
        makePartRecord({
          external_id: 'P-CYC-2',
          sku: 'SKU-CYC-2',
          ean: '',
          superseded_by_external_id: 'P-CYC-1',
        }),
      ],
      IDENTITY_MAPPING,
      'incadea:pilot',
      {},
      context,
    );

    expect(results[0]?.action).toBe(ImportRowAction.CREATE);
    expect(results[0]?.normalized?.superseded_by_external_id).toBe('P-NEW');
    expect(results[1]?.action).toBe(ImportRowAction.CREATE);

    expect(results[2]?.action).toBe(ImportRowAction.ERROR);
    expect(results[2]?.errors[0]?.code).toBe(
      IMPORT_ERROR_CODES.SUPERSESSION_CYCLE,
    );
    expect(results[3]?.action).toBe(ImportRowAction.ERROR);
    expect(results[3]?.errors[0]?.code).toBe(
      IMPORT_ERROR_CODES.SUPERSESSION_CYCLE,
    );
  });

  it('errors when a file edge closes a supersession cycle that already exists', () => {
    const context = emptyPartContext();
    context.mappingByExternalId.set('P-A', 'item-a');
    context.mappingByExternalId.set('P-B', 'item-b');
    context.supersededByIdInDb.set('item-a', 'item-b');
    const results = planPartDryRunRows(
      [
        makePartRecord({
          external_id: 'P-B',
          sku: 'SKU-B',
          ean: '',
          superseded_by_external_id: 'P-A',
        }),
      ],
      IDENTITY_MAPPING,
      'incadea:pilot',
      {},
      context,
    );
    expect(results[0]?.action).toBe(ImportRowAction.ERROR);
    expect(results[0]?.errors[0]?.code).toBe(
      IMPORT_ERROR_CODES.SUPERSESSION_CYCLE,
    );
  });

  it('plans UPDATE when fill_empty_only and the file supplies a missing core charge', () => {
    const context = emptyPartContext();
    context.mappingByExternalId.set('P-001', 'item-1');
    context.itemById.set('item-1', {
      id: 'item-1',
      sku: '0451103316',
      name: 'Ölfilter',
      unit: 'pcs',
      cost_price: 5.5,
      retail_price: 12.9,
      ean: null,
      brand_id: 10,
      revenue_group_id: 20,
      source_system: 'incadea:pilot',
      external_article_id: 'P-001',
      superseded_by_id: null,
      specs: null,
    });
    const results = planPartDryRunRows(
      [
        makePartRecord({
          ean: '',
          core_charge_net: '35.00',
          is_core_part: 'ja',
        }),
      ],
      IDENTITY_MAPPING,
      'incadea:pilot',
      { update_existing: true, fill_empty_only: true },
      context,
    );
    expect(results[0]?.action).toBe(ImportRowAction.UPDATE);
    expect(results[0]?.normalized).toMatchObject({
      is_core_part: true,
      core_charge_net: 35,
    });
  });

  it.each([
    ['5.50', ImportRowAction.SKIP],
    ['6.00', ImportRowAction.UPDATE],
  ])(
    'treats a stored "Stk" as the file\'s "pcs" (cost %s, AUT-3481)',
    (cost, action) => {
      const context = emptyPartContext();
      context.mappingByExternalId.set('P-001', 'item-1');
      context.itemById.set('item-1', {
        id: 'item-1',
        sku: '0451103316',
        name: 'Ölfilter',
        unit: 'Stk',
        cost_price: 5.5,
        retail_price: 12.9,
        ean: null,
        brand_id: 10,
        revenue_group_id: 20,
        source_system: 'incadea:pilot',
        external_article_id: 'P-001',
        superseded_by_id: null,
        specs: null,
      });
      const [result] = planPartDryRunRows(
        [makePartRecord({ ean: '', unit: 'Stk', cost_price: cost })],
        IDENTITY_MAPPING,
        'incadea:pilot',
        { update_existing: true },
        context,
      );
      expect(result?.action).toBe(action);
    },
  );

  it('rejects duplicate SKU in the same file without corrupting valid rows', () => {
    const context = emptyPartContext();
    const results = planPartDryRunRows(
      [
        makePartRecord({ external_id: 'P-1', sku: 'DUP-SKU', ean: '' }),
        makePartRecord({ external_id: 'P-2', sku: 'DUP-SKU', ean: '' }),
        makePartRecord({ external_id: 'P-3', sku: 'UNIQUE-SKU', ean: '' }),
      ],
      IDENTITY_MAPPING,
      'incadea:pilot',
      {},
      context,
    );

    expect(results[0]?.action).toBe(ImportRowAction.CREATE);
    expect(results[1]?.action).toBe(ImportRowAction.ERROR);
    expect(results[1]?.errors[0]?.code).toBe(
      IMPORT_ERROR_CODES.DUPLICATE_SKU_IN_FILE,
    );
    expect(results[2]?.action).toBe(ImportRowAction.CREATE);
  });

  it('stores core/deposit attributes and emits warning without touching tax/invoice logic', () => {
    const context = emptyPartContext();
    const results = planPartDryRunRows(
      [
        makePartRecord({
          ean: '',
          core_charge_net: '35.00',
          is_core_part: 'true',
        }),
      ],
      IDENTITY_MAPPING,
      'incadea:pilot',
      {},
      context,
    );

    expect(results[0]?.action).toBe(ImportRowAction.CREATE);
    expect(results[0]?.normalized).toMatchObject({
      is_core_part: true,
      core_charge_net: 35,
    });
    expect(results[0]?.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: IMPORT_ERROR_CODES.CORE_PART_PENDING_TAX_REVIEW,
        }),
      ]),
    );
  });

  it('flags SKUs that differ only by case as duplicates within a file (AUT-1461)', () => {
    const results = planPartDryRunRows(
      [
        makePartRecord({ external_id: 'P-1', sku: 'abc-1', ean: '' }),
        makePartRecord({ external_id: 'P-2', sku: 'ABC-1', ean: '' }),
      ],
      IDENTITY_MAPPING,
      'incadea:pilot',
      {},
      emptyPartContext(),
    );

    expect(results[0]?.action).toBe(ImportRowAction.CREATE);
    expect(results[1]?.errors[0]?.code).toBe(
      IMPORT_ERROR_CODES.DUPLICATE_SKU_IN_FILE,
    );
  });

  it('matches an existing item case-insensitively instead of planning a create (AUT-1461)', () => {
    const context = emptyPartContext();
    context.itemBySku.set(skuKey('AB-100'), 'item-1');
    context.itemById.set('item-1', {
      id: 'item-1',
      sku: 'AB-100',
      name: 'Ölfilter',
      unit: 'pcs',
      cost_price: 5.5,
      retail_price: 12.9,
      ean: null,
      brand_id: 10,
      revenue_group_id: 20,
      source_system: 'incadea:pilot',
      external_article_id: 'P-9',
      superseded_by_id: null,
      specs: { is_core_part: false, core_charge_net: 0 },
    });

    const results = planPartDryRunRows(
      [makePartRecord({ external_id: 'P-9', sku: 'ab-100', ean: '' })],
      IDENTITY_MAPPING,
      'incadea:pilot',
      { update_existing: true },
      context,
    );

    expect(results[0]?.action).not.toBe(ImportRowAction.CREATE);
  });

  it('matches by external_id -> sku -> ean and respects fill_empty_only and idempotency', () => {
    const context = emptyPartContext();
    context.mappingByExternalId.set('P-001', 'item-1');
    context.itemById.set('item-1', {
      id: 'item-1',
      sku: '0451103316',
      name: 'Ölfilter',
      unit: 'pcs',
      cost_price: 5.5,
      retail_price: 12.9,
      ean: null,
      brand_id: 10,
      revenue_group_id: 20,
      source_system: 'incadea:pilot',
      external_article_id: 'P-001',
      superseded_by_id: null,
      specs: { is_core_part: false, core_charge_net: 0 },
    });

    // Identical re-run => SKIP
    const rerun = planPartDryRunRows(
      [makePartRecord({ ean: '' })],
      IDENTITY_MAPPING,
      'incadea:pilot',
      { update_existing: true },
      context,
    );
    expect(rerun[0]?.action).toBe(ImportRowAction.SKIP);

    // fill_empty_only with new EAN (empty in DB) and changed name (non-empty in DB) => UPDATE
    const fill = planPartDryRunRows(
      [makePartRecord({ name: 'Changed Name', ean: '4006381333931' })],
      IDENTITY_MAPPING,
      'incadea:pilot',
      { update_existing: true, fill_empty_only: true },
      context,
    );
    expect(fill[0]?.action).toBe(ImportRowAction.UPDATE);
  });

  it('validates GS1 EAN check digit', () => {
    const context = emptyPartContext();
    const normalized = normalizePartRow(
      makePartRecord({ ean: '4006381333939' }), // bad check digit
      IDENTITY_MAPPING,
      'incadea:pilot',
      context,
    );
    expect(normalized.row).toBeNull();
    expect(normalized.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: IMPORT_ERROR_CODES.INVALID_EAN,
          field: 'ean',
        }),
      ]),
    );
  });

  it.each([
    ['sku', 64, 65, IMPORT_ERROR_CODES.SKU_TOO_LONG],
    ['name', 200, 201, IMPORT_ERROR_CODES.PART_NAME_TOO_LONG],
  ] as const)(
    'AUT-2417: %s accepts %i and rejects %i characters',
    (field, ok, tooLong, code) => {
      const run = (length: number) =>
        normalizePartRow(
          makePartRecord({ ean: '4006381333931', [field]: 'x'.repeat(length) }),
          IDENTITY_MAPPING,
          'incadea:pilot',
          emptyPartContext(),
        );
      expect(run(ok).issues).toEqual([]);
      const rejected = run(tooLong);
      expect(rejected.row).toBeNull();
      expect(rejected.issues).toEqual([
        expect.objectContaining({ code, field }),
      ]);
    },
  );
  it.each([
    ['retail_price', '12.345', IMPORT_ERROR_CODES.INVALID_RETAIL_PRICE],
    ['cost_price', '12.345', IMPORT_ERROR_CODES.INVALID_COST_PRICE],
    ['retail_price', '12,345', IMPORT_ERROR_CODES.INVALID_RETAIL_PRICE],
    ['cost_price', '12,345', IMPORT_ERROR_CODES.INVALID_COST_PRICE],
    ['retail_price', '10000000', IMPORT_ERROR_CODES.INVALID_RETAIL_PRICE],
    ['cost_price', '10000000.00', IMPORT_ERROR_CODES.INVALID_COST_PRICE],
    [
      'retail_price',
      '1000000000000000',
      IMPORT_ERROR_CODES.INVALID_RETAIL_PRICE,
    ],
  ] as const)(
    'AUT-2495: %s %s is rejected in the row issues, never rounded',
    (field, value, code) => {
      const result = normalizePartRow(
        makePartRecord({ ean: '4006381333931', [field]: value }),
        IDENTITY_MAPPING,
        'incadea:pilot',
        emptyPartContext(),
      );
      expect(result.row).toBeNull();
      expect(result.issues).toEqual([expect.objectContaining({ code, field })]);
    },
  );

  it.each(['12.50', '9999999.99'])(
    'AUT-2495: retail_price %s is accepted',
    (value) => {
      const result = normalizePartRow(
        makePartRecord({ ean: '4006381333931', retail_price: value }),
        IDENTITY_MAPPING,
        'incadea:pilot',
        emptyPartContext(),
      );
      expect(result.issues).toEqual([]);
      expect(result.row?.retail_price).toBe(Number(value));
    },
  );

  describe('AUT-3488: price warnings', () => {
    const plan = (
      overrides: Partial<Record<string, string>>,
      context: PartMatchContext = emptyPartContext(),
      options = {},
    ) =>
      planPartDryRunRows(
        [makePartRecord({ ean: '', ...overrides })],
        IDENTITY_MAPPING,
        'incadea:pilot',
        options,
        context,
      )[0];

    const storedContext = (cost: number, retail: number): PartMatchContext => {
      const context = emptyPartContext();
      context.mappingByExternalId.set('P-001', 'item-1');
      context.itemById.set('item-1', {
        id: 'item-1',
        sku: '0451103316',
        name: 'Ölfilter',
        unit: 'pcs',
        cost_price: cost,
        retail_price: retail,
        ean: null,
        brand_id: 10,
        revenue_group_id: 20,
        source_system: 'incadea:pilot',
        external_article_id: 'P-001',
        superseded_by_id: null,
        specs: null,
      });
      return context;
    };

    it.each([
      ['below cost', '10.00', IMPORT_ERROR_CODES.PRICE_BELOW_COST],
      ['equal to cost', '12.50', IMPORT_ERROR_CODES.PRICE_NO_MARKUP],
    ])('warns when a new part is priced %s', (_label, retail, code) => {
      const result = plan({ cost_price: '12.50', retail_price: retail });
      expect(result?.warnings.map((warning) => warning.code)).toContain(code);
    });

    it('flags an update that lowers the sales price below cost', () => {
      const result = plan(
        { cost_price: '12.50', retail_price: '10.00' },
        storedContext(12.5, 20),
        { update_existing: true },
      );
      expect(result?.action).toBe(ImportRowAction.UPDATE);
      expect(result?.normalized).toMatchObject({ price_check: 'BELOW_COST' });
    });

    it.each([
      ['leaves the prices alone', { name: 'Neu', retail_price: '10.00' }, {}],
      [
        'keeps the filled prices (fill_empty_only)',
        { retail_price: '1.00' },
        { fill_empty_only: true },
      ],
    ])('asks nothing for an update that %s', (_label, overrides, extra) => {
      const result = plan(
        { cost_price: '12.50', ...overrides },
        storedContext(12.5, 10),
        { update_existing: true, ...extra },
      );
      expect(result?.normalized?.price_check ?? null).toBeNull();
    });
  });
});
