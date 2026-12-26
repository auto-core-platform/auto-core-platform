import { ImportEntityType } from '@prisma/client';
import type { ParsedCsv } from './csv-parse.util.js';
import { rowToRecord } from './csv-parse.util.js';
import { dryRunRowNoForSlice } from './import-dry-run-plan-budget.js';
import type { ImportDryRunInput } from './import-type-handler.js';
import type { DryRunRowResult, ImportRowIssue } from './import.types.js';
import { CONSENT_COLUMN_KEYS } from './import.constants.js';

/** Columns of legacy_document_lines.csv; the template lists the document columns. */
const LEGACY_LINE_FIELDS = [
  'document_external_id',
  'line_no',
  'line_type',
  'job_no',
  'job_text',
  'code',
  'description',
  'quantity',
  'unit',
  'unit_price',
  'discount_pct',
  'net',
  'vat_rate',
  'vat',
  'gross',
  'tax_code',
  'vat_note',
  'cost_bearer_label',
];

/** Columns of open_order_tasks.csv and open_order_lines.csv; the template lists the order columns. */
const OPEN_ORDER_CHILD_FIELDS = [
  'order_external_id',
  'task_no',
  'title',
  'complaint_text',
  'work_instruction',
  'cost_bearer',
  'payer_customer_external_id',
  'task_external_id',
  'line_no',
  'line_kind',
  'labor_operation_external_id',
  'part_external_id',
  'description',
  'quantity',
  'unit',
  'unit_price_net',
  'discount_pct',
  'net_amount',
  'vat_code',
  'allocation_group_external_id',
  'allocation_basis_points',
  'customer_share_pct',
  'stock_state',
  'issued_quantity',
  'external_service_reference',
  'allocated_order_discount_net',
  'payer_metadata_json',
];

/** Fields an importer reads in addition to the ones its wizard template lists. */
const FIELDS_BEYOND_TEMPLATE: Partial<
  Record<ImportEntityType, readonly string[]>
> = {
  [ImportEntityType.CUSTOMER]: [
    'bill_to_external_id',
    'labor_price_group_code',
    'last_activity_date',
    'has_open_matters',
    'privacy_objection',
    'mail_stop',
    'anonymized',
  ],
  [ImportEntityType.LABOR_OPERATION]: ['make'],
  // The template offers one column per wheel instead.
  [ImportEntityType.TYRE_SET]: ['positions_json'],
  // labor_package_items.csv
  [ImportEntityType.LABOR_PACKAGE]: [
    'package_version_external_id',
    'line_no',
    'type',
    'labor_operation_external_id',
    'part_external_id',
    'quantity',
    'unit_price',
  ],
  [ImportEntityType.LEGACY_INVOICE]: LEGACY_LINE_FIELDS,
  [ImportEntityType.LEGACY_SERVICE_ORDER]: LEGACY_LINE_FIELDS,
  [ImportEntityType.OPEN_WORKSHOP_ORDER]: OPEN_ORDER_CHILD_FIELDS,
};

const CUSTOM_FIELD_TYPES = new Set<ImportEntityType>([
  ImportEntityType.CUSTOMER,
  ImportEntityType.VEHICLE,
]);

export type ImportedFields = {
  entityType: ImportEntityType;
  templateKeys: readonly string[];
};

/** The CSV columns an import of this type reads under the given mapping. */
function importedColumns(
  { entityType, templateKeys }: ImportedFields,
  mapping: Record<string, string>,
): Set<string> {
  const fields = new Set([
    ...templateKeys,
    ...(FIELDS_BEYOND_TEMPLATE[entityType] ?? []),
  ]);
  const columns = new Set(
    Object.entries(mapping)
      .filter(
        ([field]) =>
          fields.has(field) ||
          (CUSTOM_FIELD_TYPES.has(entityType) &&
            field.startsWith('custom_fields.')),
      )
      .map(([, column]) => column),
  );
  // Supplier price lists also read an unmapped column that is named like the field.
  if (entityType === ImportEntityType.SUPPLIER_PRICE_LIST) {
    for (const field of fields) {
      if (!mapping[field]) {
        columns.add(field);
      }
    }
  }
  return columns;
}

function columnWarning(columns: string[]): ImportRowIssue {
  const list = columns.join(', ');
  return {
    code: 'IMPORT_COLUMN_NOT_IMPORTED',
    message: `Filled columns are not imported: ${list}`,
    params: { columns: list },
  };
}

/** Gives each dry-run row the chance to add a warning about its line of the file. */
function warnPerRow(
  input: Pick<ImportDryRunInput, 'planBudget'>,
  parsed: ParsedCsv,
  rows: DryRunRowResult[],
  warningFor: (cells: string[]) => ImportRowIssue | null,
): DryRunRowResult[] {
  const indexByRowNo = new Map(
    parsed.rows.map((_, index) => [
      dryRunRowNoForSlice(input.planBudget, index),
      index,
    ]),
  );
  return rows.map((row) => {
    const index = indexByRowNo.get(row.row_no);
    const warning = index === undefined ? null : warningFor(parsed.rows[index]);
    return warning ? { ...row, warnings: [...row.warnings, warning] } : row;
  });
}

/** Adds one warning per row whose line has more or fewer cells than the heading line. */
export function addColumnCountWarnings(
  input: Pick<ImportDryRunInput, 'planBudget'>,
  parsed: ParsedCsv,
  rows: DryRunRowResult[],
): DryRunRowResult[] {
  const expected = parsed.headers.length;
  return warnPerRow(input, parsed, rows, (cells) =>
    cells.length === expected
      ? null
      : {
          code: 'IMPORT_CSV_COLUMN_COUNT',
          message: `Row has ${cells.length} columns, expected ${expected}`,
          params: { actual: String(cells.length), expected: String(expected) },
        },
  );
}

/** Adds one warning per dry-run row that names its filled columns which the import does not read. */
export function addColumnWarnings(
  imported: ImportedFields,
  input: Pick<ImportDryRunInput, 'mapping' | 'planBudget'>,
  parsed: ParsedCsv,
  rows: DryRunRowResult[],
): DryRunRowResult[] {
  const read = importedColumns(imported, input.mapping);
  const ignored = parsed.headers.filter(
    (header) =>
      !read.has(header) &&
      // Consent columns of customer files have their own warning.
      !(
        imported.entityType === ImportEntityType.CUSTOMER &&
        CONSENT_COLUMN_KEYS.has(header.trim().toLowerCase())
      ),
  );
  if (ignored.length === 0) {
    return rows;
  }
  return warnPerRow(input, parsed, rows, (cells) => {
    const record = rowToRecord(parsed.headers, cells);
    const filled = ignored.filter((header) => record[header]?.trim());
    return filled.length === 0 ? null : columnWarning(filled);
  });
}
