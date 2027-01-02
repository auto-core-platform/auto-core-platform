import { describe, expect, it } from 'vitest';
import { ImportRowAction } from '@prisma/client';
import { CANONICAL_ROW_ISSUE_CODES } from './canonical-csv-cell.util.js';
import {
  TYRE_SET_ISSUE_CODES,
  planTyreSetRows,
  type TyreSetPlanContext,
} from './tyre-set-import.logic.js';

const HEADERS = [
  'external_id',
  'customer_external_id',
  'vehicle_external_id',
  'site_code',
  'bin_code',
  'bin_label',
  'label',
  'season',
  'tyre_count',
  'rim_type',
  'brand',
  'model',
  'dimension',
  'positions_json',
  'condition_notes',
  'status',
  'stored_since',
  'last_change_on',
  'planned_swap_on',
];

const IDENTITY_MAPPING = Object.fromEntries(HEADERS.map((h) => [h, h]));

function makeRecord(
  overrides: Record<string, string> = {},
): Record<string, string> {
  return {
    external_id: 'TYRE-001',
    customer_external_id: 'CUST-001',
    vehicle_external_id: 'VEH-001',
    site_code: 'SITE-A',
    bin_code: 'TYRES-A1',
    bin_label: 'A1',
    label: 'Synthetic winter set',
    season: 'WINTER',
    tyre_count: '4',
    rim_type: 'ALLOY',
    brand: 'Synthetic Tyres',
    model: 'Snow Example',
    dimension: '205/55 R16',
    positions_json: JSON.stringify({
      FL: {
        brand: 'Synthetic Tyres',
        model: 'Snow Example',
        dimension: '205/55 R16',
        dot_code: '1024',
        tread_depth_mm: '6.50',
      },
      FR: {
        brand: 'Synthetic Tyres',
        model: 'Snow Example',
        dimension: '205/55 R16',
        dot_code: '1024',
        tread_depth_mm: '6.40',
      },
      RL: {
        brand: 'Synthetic Tyres',
        model: 'Snow Example',
        dimension: '205/55 R16',
        dot_code: '1124',
        tread_depth_mm: '6.20',
      },
      RR: {
        brand: 'Synthetic Tyres',
        model: 'Snow Example',
        dimension: '205/55 R16',
        dot_code: '1124',
        tread_depth_mm: '6.10',
      },
    }),
    condition_notes: 'TPMS sensors OK',
    status: 'IN_STORAGE',
    stored_since: '2026-04-10',
    last_change_on: '2026-04-10',
    planned_swap_on: '2026-11-15',
    ...overrides,
  };
}

function makeCtx(
  overrides: Partial<TyreSetPlanContext> = {},
): TyreSetPlanContext {
  return {
    customerIdByExternalId: new Map([['CUST-001', 'cust-uuid-1']]),
    vehicleByExternalId: new Map([
      ['VEH-001', { id: 'veh-uuid-1', customer_id: 'cust-uuid-1' }],
    ]),
    siteByCode: new Map([['SITE-A', { id: 'site-uuid-1', code: 'SITE-A' }]]),
    locationsBySiteId: new Map([
      [
        'site-uuid-1',
        [
          {
            id: 'loc-uuid-1',
            site_id: 'site-uuid-1',
            code: 'TYRES-A1',
            name: 'Rack A1',
          },
        ],
      ],
    ]),
    tyreSetIdByExternalId: new Map(),
    options: { cutover_date: '2026-11-01' },
    today: '2026-11-01',
    ...overrides,
  };
}

describe('planTyreSetRows', () => {
  it('plans a valid IN_STORAGE set with bin, season, dimension, brand, model and positional tread depths', () => {
    const [result] = planTyreSetRows(
      [{ rowNo: 1, record: makeRecord() }],
      IDENTITY_MAPPING,
      makeCtx(),
    );

    expect(result.action).toBe(ImportRowAction.CREATE);
    expect(result.errors).toEqual([]);
    expect(result.normalized).toMatchObject({
      external_id: 'TYRE-001',
      customer_id: 'cust-uuid-1',
      vehicle_id: 'veh-uuid-1',
      site_id: 'site-uuid-1',
      location_id: 'loc-uuid-1',
      bin_label: 'A1',
      label: 'Synthetic winter set',
      season: 'WINTER',
      tyre_count: 4,
      rim_type: 'ALLOY',
      brand: 'Synthetic Tyres',
      model: 'Snow Example',
      dimension: '205/55 R16',
      dot_codes: ['1024', '1124'],
      tread_depth_mm_json: { FL: 6.5, FR: 6.4, RL: 6.2, RR: 6.1 },
      condition_notes: 'TPMS sensors OK',
      status: 'IN_STORAGE',
      stored_since: '2026-04-10',
      last_change_on: '2026-04-10',
      planned_swap_on: '2026-11-15',
    });
  });

  it('matches a lower-case bin_code against the upper-case stored code (AUT-2152)', () => {
    const [result] = planTyreSetRows(
      [{ rowNo: 1, record: makeRecord({ bin_code: ' tyres-a1 ' }) }],
      IDENTITY_MAPPING,
      makeCtx(),
    );

    expect(result.errors).toEqual([]);
    expect(result.normalized).toMatchObject({ location_id: 'loc-uuid-1' });
  });

  it('supports spare positions (SPARE_1, SPARE_2) in tread_depth_mm_json', () => {
    const [result] = planTyreSetRows(
      [
        {
          rowNo: 1,
          record: makeRecord({
            tyre_count: '5',
            positions_json: JSON.stringify({
              FL: {
                brand: null,
                model: null,
                dimension: null,
                dot_code: '1024',
                tread_depth_mm: '6.50',
              },
              SPARE_1: {
                brand: null,
                model: null,
                dimension: null,
                dot_code: '1024',
                tread_depth_mm: '7.00',
              },
            }),
          }),
        },
      ],
      IDENTITY_MAPPING,
      makeCtx(),
    );

    expect(result.action).toBe(ImportRowAction.CREATE);
    expect(result.normalized?.tread_depth_mm_json).toEqual({
      FL: 6.5,
      SPARE_1: 7,
    });
  });

  const fullPosition = (overrides: Record<string, unknown> = {}) =>
    JSON.stringify({
      brand: null,
      model: null,
      dimension: null,
      dot_code: '1024',
      tread_depth_mm: '6.50',
      ...overrides,
    });

  // Catches positions_json facts that were silently dropped or accepted outside the v1.1 contract.
  it.each<[string, string, Record<string, string>?]>([
    [
      'a duplicate position key (the first wheel would be lost)',
      `{"FL":${fullPosition()},"FL":${fullPosition({ tread_depth_mm: '3.00' })}}`,
    ],
    [
      'a property outside the five contract properties',
      `{"FL":${fullPosition({ season: 'SUMMER' })}}`,
    ],
    [
      'a position that omits a contract property',
      `{"FL":${JSON.stringify({ brand: null, model: null, dimension: null, dot_code: '1024' })}}`,
    ],
    [
      'an empty string standing in for an unknown brand',
      `{"FL":${fullPosition({ brand: '' })}}`,
      { brand: '' },
    ],
    [
      'a tread depth without exactly two fraction digits',
      `{"FL":${fullPosition({ tread_depth_mm: '6.5' })}}`,
    ],
    [
      'a tread depth given as a JSON number',
      `{"FL":${fullPosition({ tread_depth_mm: 6.5 })}}`,
    ],
  ])(
    'rejects positions_json with %s',
    (_case, positionsJson, overrides = {}) => {
      const [result] = planTyreSetRows(
        [
          {
            rowNo: 1,
            record: makeRecord({ ...overrides, positions_json: positionsJson }),
          },
        ],
        IDENTITY_MAPPING,
        makeCtx(),
      );

      expect(result.action).toBe(ImportRowAction.ERROR);
      expect(result.errors.map((error) => error.field)).toContain(
        'positions_json',
      );
    },
  );

  // Catches IN_STORAGE rows with unknown facts being created without the spec's incomplete-data warnings.
  it('warns per unknown fact on an IN_STORAGE row and still creates it', () => {
    const [blank, partial] = planTyreSetRows(
      [
        {
          rowNo: 1,
          record: makeRecord({
            external_id: 'TYRE-BLANK',
            brand: '',
            model: '',
            dimension: '',
            positions_json: '',
            stored_since: '',
            last_change_on: '',
          }),
        },
        {
          rowNo: 2,
          record: makeRecord({
            external_id: 'TYRE-PARTIAL',
            positions_json: `{"FL":${JSON.stringify({
              brand: null,
              model: null,
              dimension: null,
              dot_code: null,
              tread_depth_mm: null,
            })}}`,
          }),
        },
      ],
      IDENTITY_MAPPING,
      makeCtx(),
    );

    expect(blank.action).toBe(ImportRowAction.CREATE);
    const blankIncomplete = blank.warnings.filter(
      (warning) => warning.code === TYRE_SET_ISSUE_CODES.INCOMPLETE_DATA,
    );
    expect(blankIncomplete.map((warning) => warning.field).sort()).toEqual([
      'brand',
      'dimension',
      'last_change_on',
      'model',
      'positions_json',
      'stored_since',
    ]);

    expect(partial.action).toBe(ImportRowAction.CREATE);
    const partialIncomplete = partial.warnings.filter(
      (warning) => warning.code === TYRE_SET_ISSUE_CODES.INCOMPLETE_DATA,
    );
    // 1 of 4 positions, an all-null position, no DOT code, no tread depth.
    expect(partialIncomplete).toHaveLength(4);
    expect(
      partialIncomplete.every((warning) => warning.field === 'positions_json'),
    ).toBe(true);
  });

  it('links StorageLocation when bin_label matches an existing site location, otherwise keeps bin_label', () => {
    const [matched, unmatched] = planTyreSetRows(
      [
        {
          rowNo: 1,
          record: makeRecord({
            external_id: 'TYRE-MATCH',
            bin_code: '',
            bin_label: 'Rack A1',
          }),
        },
        {
          rowNo: 2,
          record: makeRecord({
            external_id: 'TYRE-LABEL-ONLY',
            bin_code: '',
            bin_label: 'Shelf B-99',
          }),
        },
      ],
      IDENTITY_MAPPING,
      makeCtx(),
    );

    expect(matched.action).toBe(ImportRowAction.CREATE);
    expect(matched.normalized?.location_id).toBe('loc-uuid-1');
    expect(matched.warnings).toEqual([]);

    expect(unmatched.action).toBe(ImportRowAction.CREATE);
    expect(unmatched.normalized?.location_id).toBeNull();
    expect(unmatched.normalized?.bin_label).toBe('Shelf B-99');
    expect(unmatched.warnings.map((w) => w.code)).toContain(
      TYRE_SET_ISSUE_CODES.BIN_LABEL_ONLY,
    );
  });

  it('rejects a bin_label that matches more than one storage location', () => {
    const [result] = planTyreSetRows(
      [
        {
          rowNo: 1,
          record: makeRecord({ bin_code: '', bin_label: 'Rack A1' }),
        },
      ],
      IDENTITY_MAPPING,
      makeCtx({
        locationsBySiteId: new Map([
          [
            'site-uuid-1',
            [
              {
                id: 'loc-uuid-1',
                site_id: 'site-uuid-1',
                code: 'TYRES-A1',
                name: 'Rack A1',
              },
              {
                id: 'loc-uuid-2',
                site_id: 'site-uuid-1',
                code: 'TYRES-A2',
                name: 'Rack A1',
              },
            ],
          ],
        ]),
      }),
    );

    expect(result.action).toBe(ImportRowAction.ERROR);
    expect(result.errors.map((e) => e.code)).toContain(
      TYRE_SET_ISSUE_CODES.AMBIGUOUS_BIN,
    );
  });

  it('rejects a RETURNED row that still has a bin label', () => {
    const [result] = planTyreSetRows(
      [
        {
          rowNo: 1,
          record: makeRecord({
            external_id: 'TYRE-RET-BIN',
            status: 'RETURNED',
            bin_code: '',
            bin_label: 'Shelf B-99',
            last_change_on: '2026-10-01',
          }),
        },
      ],
      IDENTITY_MAPPING,
      makeCtx({
        options: { cutover_date: '2026-11-01', include_returned_history: true },
      }),
    );

    expect(result.action).toBe(ImportRowAction.ERROR);
    expect(result.errors.map((error) => error.field)).toContain('bin_label');
  });

  it('rejects an invalid explicit bin_code instead of falling back to bin_label', () => {
    const [result] = planTyreSetRows(
      [
        {
          rowNo: 1,
          record: makeRecord({
            bin_code: 'UNKNOWN-BIN',
            bin_label: 'Rack A1',
          }),
        },
      ],
      IDENTITY_MAPPING,
      makeCtx(),
    );

    expect(result.action).toBe(ImportRowAction.ERROR);
    expect(result.errors.map((e) => e.code)).toContain(
      TYRE_SET_ISSUE_CODES.UNKNOWN_BIN,
    );
  });

  it('rejects ON_VEHICLE and DISPOSED instead of skipping them', () => {
    const [onVehicle, disposed] = planTyreSetRows(
      [
        {
          rowNo: 1,
          record: makeRecord({ external_id: 'TYRE-ON', status: 'ON_VEHICLE' }),
        },
        {
          rowNo: 2,
          record: makeRecord({
            external_id: 'TYRE-GONE',
            status: 'DISPOSED',
            bin_code: '',
            bin_label: '',
          }),
        },
      ],
      IDENTITY_MAPPING,
      makeCtx(),
    );

    expect(onVehicle.action).toBe(ImportRowAction.ERROR);
    expect(disposed.action).toBe(ImportRowAction.ERROR);
    expect(onVehicle.errors.map((error) => error.code)).toContain(
      TYRE_SET_ISSUE_CODES.STATUS_NOT_IN_SCOPE,
    );
    expect(disposed.errors.map((error) => error.code)).toContain(
      TYRE_SET_ISSUE_CODES.STATUS_NOT_IN_SCOPE,
    );
  });

  it('rejects a set without a customer as ERROR, while mixed seasons is only a WARNING', () => {
    const [missingCustomer, mixedSeasons] = planTyreSetRows(
      [
        {
          rowNo: 1,
          record: makeRecord({
            external_id: 'TYRE-NO-CUST',
            customer_external_id: '',
          }),
        },
        {
          rowNo: 2,
          record: makeRecord({
            external_id: 'TYRE-MIXED',
            condition_notes: 'Mixed season on rear axle',
          }),
        },
      ],
      IDENTITY_MAPPING,
      makeCtx(),
    );

    expect(missingCustomer.action).toBe(ImportRowAction.ERROR);
    expect(missingCustomer.errors.map((e) => e.code)).toContain(
      CANONICAL_ROW_ISSUE_CODES.VALUE_REQUIRED,
    );

    expect(mixedSeasons.action).toBe(ImportRowAction.CREATE);
    expect(mixedSeasons.errors).toEqual([]);
    expect(mixedSeasons.warnings.map((w) => w.code)).toContain(
      TYRE_SET_ISSUE_CODES.MIXED_SEASONS,
    );
  });

  it('skips RETURNED sets when include_returned_history is off, and imports only last 12 months when on', () => {
    const rows = [
      {
        rowNo: 1,
        record: makeRecord({
          external_id: 'TYRE-RET-RECENT',
          status: 'RETURNED',
          bin_code: '',
          bin_label: '',
          stored_since: '2025-10-01',
          last_change_on: '2025-11-01', // exactly 12 months before 2026-11-01
        }),
      },
      {
        rowNo: 2,
        record: makeRecord({
          external_id: 'TYRE-RET-OLD',
          status: 'RETURNED',
          bin_code: '',
          bin_label: '',
          stored_since: '2024-05-01',
          last_change_on: '2025-10-31', // 12 months + 1 day old
        }),
      },
    ];

    const offResults = planTyreSetRows(
      rows,
      IDENTITY_MAPPING,
      makeCtx({
        options: {
          cutover_date: '2026-11-01',
          include_returned_history: false,
        },
      }),
    );
    expect(offResults.map((r) => r.action)).toEqual([
      ImportRowAction.SKIP,
      ImportRowAction.SKIP,
    ]);

    const onResults = planTyreSetRows(
      rows,
      IDENTITY_MAPPING,
      makeCtx({
        options: { cutover_date: '2026-11-01', include_returned_history: true },
      }),
    );
    expect(onResults[0].action).toBe(ImportRowAction.CREATE);
    expect(onResults[1].action).toBe(ImportRowAction.SKIP);
    expect(onResults[1].warnings.map((w) => w.code)).toContain(
      TYRE_SET_ISSUE_CODES.RETURNED_OLDER_THAN_12_MONTHS,
    );

    const [blankChange] = planTyreSetRows(
      [
        {
          rowNo: 1,
          record: makeRecord({
            external_id: 'TYRE-RET-BLANK',
            status: 'RETURNED',
            bin_code: '',
            bin_label: '',
            stored_since: '2026-10-01',
            last_change_on: '',
          }),
        },
      ],
      IDENTITY_MAPPING,
      makeCtx({
        options: { cutover_date: '2026-11-01', include_returned_history: true },
      }),
    );
    expect(blankChange.action).toBe(ImportRowAction.SKIP);
    expect(blankChange.warnings.map((w) => w.code)).toContain(
      TYRE_SET_ISSUE_CODES.RETURNED_OLDER_THAN_12_MONTHS,
    );
  });

  it('plans SKIP when external_id is already mapped in ExternalIdMapping (idempotent re-run)', () => {
    const [result] = planTyreSetRows(
      [{ rowNo: 1, record: makeRecord() }],
      IDENTITY_MAPPING,
      makeCtx({
        tyreSetIdByExternalId: new Map([['TYRE-001', 'existing-tyre-set-id']]),
      }),
    );

    expect(result.action).toBe(ImportRowAction.SKIP);
    expect(result.entity_id).toBe('existing-tyre-set-id');
  });

  it('rejects a vehicle belonging to another customer', () => {
    const [result] = planTyreSetRows(
      [{ rowNo: 1, record: makeRecord() }],
      IDENTITY_MAPPING,
      makeCtx({
        vehicleByExternalId: new Map([
          ['VEH-001', { id: 'veh-uuid-1', customer_id: 'other-cust-uuid' }],
        ]),
      }),
    );

    expect(result.action).toBe(ImportRowAction.ERROR);
    expect(result.errors.map((e) => e.code)).toContain(
      CANONICAL_ROW_ISSUE_CODES.VALUE_INVALID,
    );
  });
});

describe('tyre set wheel columns (AUT-3481)', () => {
  const columns = [
    'tread_depth_fl',
    'tread_depth_fr',
    'tread_depth_rl',
    'tread_depth_rr',
    'dot_code_fl',
    'dot_code_fr',
    'dot_code_rl',
    'dot_code_rr',
  ];
  const mapping = {
    ...IDENTITY_MAPPING,
    ...Object.fromEntries(columns.map((c) => [c, c])),
  };
  const plan = (overrides: Record<string, string>) =>
    planTyreSetRows(
      [{ rowNo: 2, record: makeRecord(overrides) }],
      mapping,
      makeCtx(),
    )[0];

  it.each([
    ['tread_depth_fl', '25'],
    ['tread_depth_fr', 'abc'],
    ['dot_code_rl', '9924'],
  ])('names the column of a bad value: %s = %s', (field, value) => {
    const result = plan({ positions_json: '', [field]: value });
    expect(result.action).toBe(ImportRowAction.ERROR);
    expect(result.errors).toContainEqual(expect.objectContaining({ field }));
  });

  it('rejects positions_json together with wheel columns', () => {
    const result = plan({ tread_depth_fl: '5,0' });
    expect(result.errors).toContainEqual(
      expect.objectContaining({ field: 'positions_json' }),
    );
  });

  it('accepts a row without any wheel detail', () => {
    const result = plan({ positions_json: '' });
    expect(result.errors).toEqual([]);
  });
});
