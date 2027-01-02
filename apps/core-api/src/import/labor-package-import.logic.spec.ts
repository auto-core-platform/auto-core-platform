import { describe, expect, it } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import {
  laborPackageFileKind,
  normalizePackageItemRow,
  normalizePackageVersionRow,
  planPackageItemRow,
  planPackageVersionRow,
  versionKey,
  itemKey,
  type LaborPackageMatchContext,
} from './labor-package-import.logic.js';

const versionMapping = Object.fromEntries(
  [
    'external_id',
    'code',
    'name',
    'make',
    'description',
    'is_active',
    'version',
    'valid_from',
    'valid_to',
    'fixed_price_net',
    'fitment_model',
    'fitment_year_from',
    'fitment_year_to',
  ].map((k) => [k, k]),
);
const itemMapping = Object.fromEntries(
  [
    'external_id',
    'package_version_external_id',
    'line_no',
    'type',
    'labor_operation_external_id',
    'part_external_id',
    'description',
    'quantity',
    'unit_price',
  ].map((k) => [k, k]),
);

const versionRecord = (over: Record<string, string> = {}) => ({
  external_id: 'PV-1',
  code: 'SVC-A',
  name: 'Service A',
  make: '',
  description: '',
  is_active: '',
  version: '1',
  valid_from: '2026-01-01',
  valid_to: '',
  fixed_price_net: '149,00',
  fitment_model: '',
  fitment_year_from: '',
  fitment_year_to: '',
  ...over,
});
const itemRecord = (over: Record<string, string> = {}) => ({
  external_id: 'PI-1',
  package_version_external_id: 'PV-1',
  line_no: '1',
  type: 'LABOR',
  labor_operation_external_id: 'OP-1',
  part_external_id: '',
  description: '',
  quantity: '1,5',
  unit_price: '',
  ...over,
});

function ctx(
  over: Partial<LaborPackageMatchContext> = {},
): LaborPackageMatchContext {
  return {
    mappingByExternalId: new Map(),
    versionByKey: new Map(),
    versionById: new Map(),
    windowsByCode: new Map(),
    itemByKey: new Map(),
    itemById: new Map(),
    operationByExternalId: new Map([['OP-1', 'op-uuid']]),
    partByExternalId: new Map([['P-1', 'cat-uuid']]),
    externalIdSeenInFile: new Map(),
    versionKeySeenInFile: new Map(),
    itemKeySeenInFile: new Map(),
    windowsInFile: new Map(),
    ...over,
  };
}

const plan = (r: Record<string, string>, c = ctx(), options = {}) => {
  const { row } = normalizePackageVersionRow(r, versionMapping);
  if (!row) throw new Error('row did not normalize');
  return planPackageVersionRow(2, row, c, options);
};
const planItem = (r: Record<string, string>, c = ctx(), options = {}) => {
  const { row } = normalizePackageItemRow(r, itemMapping);
  if (!row) throw new Error('row did not normalize');
  return planPackageItemRow(2, row, c, options);
};

describe('laborPackageFileKind', () => {
  it('tells the items file from the versions file', () => {
    expect(laborPackageFileKind(itemMapping)).toBe('ITEM');
    expect(laborPackageFileKind(versionMapping)).toBe('VERSION');
  });
});

describe('normalizePackageVersionRow', () => {
  it('parses a valid row incl. fixed price 0,00 as an intentional free package', () => {
    const { row } = normalizePackageVersionRow(
      versionRecord({ fixed_price_net: '0,00' }),
      versionMapping,
    );
    expect(row).toMatchObject({
      code: 'SVC-A',
      version: 1,
      fixed_price_net: 0,
      valid_to: null,
    });
  });

  it.each([
    ['version', { version: '0' }],
    ['valid_from', { valid_from: '01.01.2026' }],
    ['valid_to', { valid_to: '2025-12-31' }],
    ['fixed_price_net', { fixed_price_net: '1,234' }],
    ['fitment_model', { fitment_model: 'Golf' }],
    ['fitment_year_to', { fitment_year_from: '2020', fitment_year_to: '2019' }],
    ['is_active', { is_active: 'maybe' }],
    ['code', { code: '' }],
  ])('rejects invalid %s', (field, over) => {
    const { row, issues } = normalizePackageVersionRow(
      versionRecord(over),
      versionMapping,
    );
    expect(row).toBeNull();
    expect(issues.map((i) => i.field)).toContain(field);
  });
});

describe('planPackageVersionRow', () => {
  it('creates a new version', () => {
    expect(plan(versionRecord()).action).toBe(ImportRowAction.CREATE);
  });

  it('is a no-op on an unchanged replay (no duplicate versions)', () => {
    const c = ctx({
      mappingByExternalId: new Map([['PV-1', 'ver-1']]),
      versionByKey: new Map([[versionKey('SVC-A', 1), 'ver-1']]),
      versionById: new Map([
        [
          'ver-1',
          {
            name: 'Service A',
            make: null,
            description: null,
            is_active: true,
            valid_from: '2026-01-01',
            valid_to: null,
            fixed_price_net: 149,
            fit_model: null,
            fit_year_from: null,
            fit_year_to: null,
          },
        ],
      ]),
      windowsByCode: new Map([
        ['svc-a', [{ version: 1, valid_from: '2026-01-01', valid_to: null }]],
      ]),
    });
    const result = plan(versionRecord(), c, { update_existing: true });
    expect(result.action).toBe(ImportRowAction.SKIP);
    expect(result.entity_id).toBe('ver-1');
  });

  it('updates a changed price only with update_existing', () => {
    const base = () =>
      ctx({
        mappingByExternalId: new Map([['PV-1', 'ver-1']]),
        versionById: new Map([
          [
            'ver-1',
            {
              name: 'Service A',
              make: null,
              description: null,
              valid_from: '2026-01-01',
              valid_to: null,
              fixed_price_net: 120,
              fit_model: null,
              fit_year_from: null,
              fit_year_to: null,
            },
          ],
        ]),
      });
    expect(
      plan(versionRecord(), base(), { update_existing: true }).action,
    ).toBe(ImportRowAction.UPDATE);
    expect(plan(versionRecord(), base(), {}).action).toBe(ImportRowAction.SKIP);
  });

  it('rejects overlapping validity windows of one package', () => {
    const c = ctx({
      windowsByCode: new Map([
        ['svc-a', [{ version: 1, valid_from: '2026-01-01', valid_to: null }]],
      ]),
    });
    const result = plan(
      versionRecord({
        external_id: 'PV-2',
        version: '2',
        valid_from: '2026-06-01',
      }),
      c,
    );
    expect(result.action).toBe(ImportRowAction.ERROR);
    expect(result.errors[0].code).toBe('IMPORT_PACKAGE_VERSION_OVERLAP');
  });

  it('rejects a duplicate code/version and a duplicate external id in the file', () => {
    const c = ctx();
    expect(plan(versionRecord(), c).action).toBe(ImportRowAction.CREATE);
    expect(
      plan(versionRecord({ external_id: 'PV-9', valid_from: '2030-01-01' }), c)
        .action,
    ).toBe(ImportRowAction.ERROR);
    expect(
      plan(versionRecord({ version: '5', valid_from: '2031-01-01' }), c).action,
    ).toBe(ImportRowAction.ERROR);
  });
});

describe('normalizePackageItemRow', () => {
  it('accepts LABOR, PART and TEXT shaped rows', () => {
    expect(normalizePackageItemRow(itemRecord(), itemMapping).row?.type).toBe(
      'LABOR',
    );
    expect(
      normalizePackageItemRow(
        itemRecord({
          type: 'PART',
          labor_operation_external_id: '',
          part_external_id: 'P-1',
          quantity: '4',
        }),
        itemMapping,
      ).row?.type,
    ).toBe('PART');
    expect(
      normalizePackageItemRow(
        itemRecord({
          type: 'TEXT',
          labor_operation_external_id: '',
          description: 'Incl. filter',
          quantity: '0,000',
        }),
        itemMapping,
      ).row?.type,
    ).toBe('TEXT');
  });

  it.each([
    ['LABOR without operation', { labor_operation_external_id: '' }],
    ['PART with operation', { type: 'PART', part_external_id: 'P-1' }],
    [
      'TEXT with quantity',
      {
        type: 'TEXT',
        labor_operation_external_id: '',
        description: 'x',
        quantity: '1',
      },
    ],
    [
      'TEXT without description',
      { type: 'TEXT', labor_operation_external_id: '', quantity: '0' },
    ],
    ['LABOR zero quantity', { quantity: '0' }],
    ['unknown type', { type: 'FEE' }],
    ['bad line_no', { line_no: '0' }],
  ])('rejects %s', (_label, over) => {
    expect(
      normalizePackageItemRow(itemRecord(over), itemMapping).row,
    ).toBeNull();
  });
});

describe('planPackageItemRow', () => {
  const withParent = () =>
    ctx({ mappingByExternalId: new Map([['PV-1', 'ver-1']]) });

  it('creates an item under the imported parent version', () => {
    const result = planItem(itemRecord(), withParent());
    expect(result.action).toBe(ImportRowAction.CREATE);
    expect(result.normalized).toMatchObject({
      version_id: 'ver-1',
      labor_operation_id: 'op-uuid',
    });
  });

  it('errors on an unknown parent, operation or part', () => {
    expect(planItem(itemRecord(), ctx()).errors[0].code).toBe(
      'IMPORT_UNKNOWN_PACKAGE_VERSION',
    );
    expect(
      planItem(
        itemRecord({ labor_operation_external_id: 'NOPE' }),
        withParent(),
      ).errors[0].code,
    ).toBe('IMPORT_UNKNOWN_LABOR_OPERATION');
    expect(
      planItem(
        itemRecord({
          type: 'PART',
          labor_operation_external_id: '',
          part_external_id: 'NOPE',
        }),
        withParent(),
      ).errors[0].code,
    ).toBe('IMPORT_UNKNOWN_PART');
  });

  it('matches an existing line by line_no and skips an unchanged replay', () => {
    const c = withParent();
    c.itemByKey.set(itemKey('ver-1', 1), 'item-1');
    c.itemById.set('item-1', {
      type: 'LABOR',
      description: null,
      quantity: 1.5,
      unit_price: null,
      labor_operation_id: 'op-uuid',
      catalog_item_id: null,
    });
    const result = planItem(itemRecord(), c, { update_existing: true });
    expect(result.action).toBe(ImportRowAction.SKIP);
    expect(result.entity_id).toBe('item-1');
  });

  it('rejects a repeated line_no of one version in the file', () => {
    const c = withParent();
    expect(planItem(itemRecord(), c).action).toBe(ImportRowAction.CREATE);
    expect(planItem(itemRecord({ external_id: 'PI-2' }), c).action).toBe(
      ImportRowAction.ERROR,
    );
  });
});
