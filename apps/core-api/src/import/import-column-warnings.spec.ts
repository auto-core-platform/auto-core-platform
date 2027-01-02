import { describe, expect, it } from 'vitest';
import { ImportEntityType } from '@prisma/client';
import {
  addColumnCountWarnings,
  addColumnWarnings,
} from './import-column-warnings.js';
import {
  getImportTemplate,
  IMPLEMENTED_IMPORT_ENTITY_TYPES,
} from './import-entity-type.registry.js';
import { buildCanonicalMigrationIdentityMapping } from './canonical-migration-preset.js';
import { expectedHeadersForFile } from './migration-csv-dictionary.js';
import type { DryRunRowResult } from './import.types.js';
import type { ImportDryRunPlanBudget } from './import-type-handler.js';

const row = (rowNo: number): DryRunRowResult => ({
  row_no: rowNo,
  external_id: null,
  action: 'CREATE',
  entity_id: null,
  errors: [],
  warnings: [],
  normalized: null,
});

function namedColumns(
  entityType: ImportEntityType,
  mapping: Record<string, string>,
  headers: string[],
  cells: string[][],
  planBudget?: ImportDryRunPlanBudget,
  rows = [row(1)],
) {
  const templateKeys = getImportTemplate(entityType).fields.map(
    (field) => field.key,
  );
  return addColumnWarnings(
    { entityType, templateKeys },
    { mapping, planBudget },
    { headers, rows: cells, delimiter: ';', sha256: '' },
    rows,
  ).map((result) => result.warnings[0]?.params?.columns ?? null);
}

/** What the canonical file of a type still does not import. */
const CANONICAL_GAPS: Partial<Record<ImportEntityType, string>> = {
  VEHICLE: 'engine_code, inventory_role',
  LABOR_OPERATION: 'is_active',
};

describe('import column warnings', () => {
  it.each(IMPLEMENTED_IMPORT_ENTITY_TYPES)(
    'names exactly the unread canonical columns of %s',
    (entityType) => {
      const mapping = buildCanonicalMigrationIdentityMapping(entityType);
      const headers = Object.keys(mapping);
      expect(
        namedColumns(entityType, mapping, headers, [headers.map(() => 'x')]),
      ).toEqual([
        headers.length === 0 ? null : (CANONICAL_GAPS[entityType] ?? null),
      ]);
    },
  );

  it.each([
    ['LABOR_PACKAGE', 'labor_package_items.csv'],
    ['LEGACY_INVOICE', 'legacy_document_lines.csv'],
    ['LEGACY_SERVICE_ORDER', 'legacy_document_lines.csv'],
    ['OPEN_WORKSHOP_ORDER', 'open_order_tasks.csv'],
    ['OPEN_WORKSHOP_ORDER', 'open_order_lines.csv'],
  ] as const)('reads the line file of %s', (entityType, file) => {
    const headers = expectedHeadersForFile(file);
    const mapping = Object.fromEntries(headers.map((h) => [h, h]));
    expect(
      namedColumns(entityType, mapping, headers, [headers.map(() => 'x')]),
    ).toEqual([null]);
  });

  it.each(IMPLEMENTED_IMPORT_ENTITY_TYPES)(
    'names an unmapped filled column for %s, but not an empty one',
    (entityType) => {
      expect(
        namedColumns(entityType, {}, ['Extra', 'Leer'], [['x', '  ']]),
      ).toEqual(['Extra']);
    },
  );

  it('names a column mapped to a field the type does not read', () => {
    expect(
      namedColumns(
        ImportEntityType.VENDOR,
        { block_level: 'Sperre', 'custom_fields.a': 'Zusatz' },
        ['Sperre', 'Zusatz'],
        [['ALL', 'y']],
      ),
    ).toEqual(['Sperre, Zusatz']);
  });

  it('reads custom field columns of customers and leaves consent to its own warning', () => {
    expect(
      namedColumns(
        ImportEntityType.CUSTOMER,
        { 'custom_fields.a': 'Zusatz' },
        ['Zusatz', 'Newsletter'],
        [['y', 'ja']],
      ),
    ).toEqual([null]);
  });

  it('finds the cells of a later batch and of replanned rows', () => {
    const cells = [['a'], ['']];
    expect(
      namedColumns(
        ImportEntityType.VENDOR,
        {},
        ['Extra'],
        cells,
        { deadlineMs: 0, rowNoOffset: 501 },
        [row(501), row(502)],
      ),
    ).toEqual(['Extra', null]);
    expect(
      namedColumns(
        ImportEntityType.VENDOR,
        {},
        ['Extra'],
        cells,
        { deadlineMs: 0, rowNoOffset: 7, rowNumbers: [7, 90] },
        [row(90), row(7)],
      ),
    ).toEqual([null, 'Extra']);
  });
});

describe('import column count warnings', () => {
  const parsed = {
    headers: ['a', 'b', 'c'],
    rows: [['1', '2', '3'], ['1', '2'], ['1', '2', '3', '4']],
    delimiter: ';' as const,
    sha256: '',
  };

  it('warns once on each row with too few or too many cells', () => {
    const warned = addColumnCountWarnings({}, parsed, [row(1), row(2), row(3)]);
    expect(warned.map((result) => result.warnings)).toEqual([
      [],
      [
        expect.objectContaining({
          code: 'IMPORT_CSV_COLUMN_COUNT',
          params: { actual: '2', expected: '3' },
        }),
      ],
      [
        expect.objectContaining({
          params: { actual: '4', expected: '3' },
        }),
      ],
    ]);
    expect(warned.map((result) => result.action)).toEqual([
      'CREATE',
      'CREATE',
      'CREATE',
    ]);
  });

  it('finds the line of a row in a later batch', () => {
    const warned = addColumnCountWarnings(
      { planBudget: { deadlineMs: Number.MAX_SAFE_INTEGER, rowNoOffset: 11 } },
      parsed,
      [row(11), row(12)],
    );
    expect(warned.map((result) => result.warnings.length)).toEqual([0, 1]);
  });
});
