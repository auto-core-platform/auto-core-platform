import { MIGRATION_MANIFEST_ERROR_CODES } from './migration-manifest.errors.js';
import type { MigrationValidationIssue } from './migration-manifest.types.js';

const BOOL_PATTERN = /^(true|false)$/;
const MONEY_PATTERN = /^(0|[1-9][0-9]{0,7})\.\d{2}$/;
const SIGNED_MONEY_PATTERN = /^-?(0|[1-9][0-9]{0,7})\.\d{2}$/;
const QTY_PATTERN = /^(0|[1-9][0-9]{0,7})\.\d{3}$/;
const SIGNED_QTY_PATTERN = /^-?(0|[1-9][0-9]{0,7})\.\d{3}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const YEAR_PATTERN = /^(19|20)\d{2}$/;

const BOOL_COLUMNS = new Set([
  'has_open_matters',
  'privacy_objection',
  'mail_stop',
  'anonymized',
  'is_active',
  'is_core_part',
  'partially_invoiced',
  'legal_hold',
]);

const MONEY_COLUMNS = new Set([
  'standard_aw',
  'hourly_rate',
  'fixed_price_net',
  'unit_cost',
  'retail_price',
  'cost_price',
  'core_charge_net',
  'expected_net_total',
  'order_discount_net',
  'net_amount',
  'original_amount',
  'remaining_amount',
  'net_total',
  'vat_total',
  'gross_total',
]);

function invalidScalar(
  message: string,
  field: string,
): MigrationValidationIssue {
  return {
    code: MIGRATION_MANIFEST_ERROR_CODES.MIGRATION_INVALID_SCALAR_VALUE,
    message,
    field,
  };
}

/**
 * Open items carry credits and refunds as negative amounts (CSV 1.1). A negative order line passes the bundle
 * check too: its import refuses that row with its own code instead of the whole bundle. Legacy history keeps the
 * sign of the old system.
 */
const SIGNED_COLUMNS: Record<string, readonly string[]> = {
  'legacy_documents.csv': ['net_total', 'vat_total', 'gross_total'],
  'legacy_document_lines.csv': ['unit_price', 'quantity'],
  'open_items.csv': ['original_amount', 'remaining_amount'],
  'open_order_lines.csv': ['unit_price_net', 'net_amount', 'quantity'],
};

function isSignedColumn(file: string, columnName: string): boolean {
  return SIGNED_COLUMNS[file]?.includes(columnName) ?? false;
}

function quantityPattern(file: string, columnName: string): RegExp {
  return isSignedColumn(file, columnName) ? SIGNED_QTY_PATTERN : QTY_PATTERN;
}

function isMoneyColumn(columnName: string): boolean {
  if (MONEY_COLUMNS.has(columnName)) {
    return true;
  }
  return (
    columnName.endsWith('_price') ||
    columnName.endsWith('_net') ||
    columnName.endsWith('_rate')
  );
}

function validateMoney(
  file: string,
  value: string,
  columnName: string,
): MigrationValidationIssue | null {
  const pattern = isSignedColumn(file, columnName)
    ? SIGNED_MONEY_PATTERN
    : MONEY_PATTERN;
  return pattern.test(value)
    ? null
    : invalidScalar(
        `${columnName} must be a money value with two decimal places`,
        columnName,
      );
}

export function validateMigrationCsvScalar(
  field: string,
  value: string,
  columnName: string,
): MigrationValidationIssue | null {
  if (field === 'type' || columnName.endsWith('_role')) {
    return null;
  }
  if (BOOL_COLUMNS.has(columnName)) {
    if (!BOOL_PATTERN.test(value)) {
      return invalidScalar(`${columnName} must be true or false`, columnName);
    }
    return null;
  }
  if (isMoneyColumn(columnName) && columnName !== 'quantity') {
    return validateMoney(field, value, columnName);
  }
  if (columnName === 'quantity' && value.includes('.')) {
    if (!quantityPattern(field, columnName).test(value)) {
      return invalidScalar(
        `${columnName} must be a qty value with three decimal places`,
        columnName,
      );
    }
    return null;
  }
  if (columnName.endsWith('_date') || columnName === 'inspected_on') {
    if (!DATE_PATTERN.test(value)) {
      return invalidScalar(`${columnName} must be YYYY-MM-DD`, columnName);
    }
    return null;
  }
  if (columnName === 'year' || columnName.endsWith('_year')) {
    if (!YEAR_PATTERN.test(value)) {
      return invalidScalar(`${columnName} must be a valid year`, columnName);
    }
  }
  return null;
}
