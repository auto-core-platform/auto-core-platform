import { BadRequestException } from '@nestjs/common';
import { parseIsoDay } from './canonical-csv-cell.util.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type { ImportJobOptions } from './import.types.js';
import { normalizeLaborMakePrefixes } from './labor-operation-make.js';
import type { MigrationManifest } from './migration-manifest.types.js';

/** Keys of `ImportJobOptions` that the server sets itself or that only apply accepts. */
type NotADryRunOption =
  | 'same_customer_row_numbers'
  | 'accept_older_snapshot'
  | 'accept_snapshot_replacement'
  | 'thousands_dot_fields'
  | 'stock_value_control'
  | 'document_totals_control'
  | 'apply_failure_reason'
  | 'apply_failure_code'
  | 'apply_failure_message'
  | 'technical_retry_row_nos'
  | 'technical_error_rows';

/** Every option a dry run accepts; the type makes a new `ImportJobOptions` key choose a side. */
const DRY_RUN_OPTION_KEYS: Record<
  Exclude<keyof ImportJobOptions, NotADryRunOption> | 'migration_manifest',
  true
> = {
  migration_manifest: true,
  cutover_date: true,
  update_existing: true,
  fill_empty_only: true,
  allow_missing_vin: true,
  invalid_vat_as_error: true,
  create_new_catalog_items: true,
  use_as_part_price: true,
  brand_id: true,
  confirm_unbranded_brand: true,
  rrp_is_net: true,
  include_returned_history: true,
  allow_bin_label_only: true,
  accept_all_price_jumps: true,
  accept_all_price_losses: true,
  accepted_loss_row_numbers: true,
  accepted_row_numbers: true,
  price_jump_threshold_percent: true,
  ambiguous_number_reading: true,
  vendor_id: true,
  labor_make_prefixes: true,
  missing_bin_mode: true,
  default_location_code: true,
  open_order_quotes: true,
  open_order_quotes_from: true,
  open_order_reimport_cancelled: true,
  open_order_tax_codes: true,
  gdpr_activity_filter: true,
};

/** A misspelled or unsupported option is refused, so that it never looks applied. */
export function assertKnownImportOptions(options: object): void {
  const unknown = Object.keys(options).filter(
    (key) => !Object.hasOwn(DRY_RUN_OPTION_KEYS, key),
  );
  if (unknown.length === 0) {
    return;
  }
  const names = unknown.join(', ').slice(0, 200);
  throw new BadRequestException({
    code: IMPORT_ERROR_CODES.UNKNOWN_OPTIONS,
    message: `Unknown import options: ${names}`,
    options: names,
  });
}

/** The cutover day of a dry run: the manifest date, else a valid `cutover_date` option. */
export function resolveCutoverDate(
  option: unknown,
  manifest?: MigrationManifest,
): string | undefined {
  if (option === undefined) {
    return manifest?.cutover_date;
  }
  if (typeof option !== 'string' || !parseIsoDay(option)) {
    throw new BadRequestException({
      code: IMPORT_ERROR_CODES.INVALID_CUTOVER_DATE,
      message: 'cutover_date must be a calendar date (YYYY-MM-DD)',
    });
  }
  if (manifest && option !== manifest.cutover_date) {
    throw new BadRequestException({
      code: IMPORT_ERROR_CODES.CUTOVER_DATE_CONFLICT,
      message: 'cutover_date contradicts the manifest cutover_date',
    });
  }
  return option;
}

function rowNumbersOrUndefined(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value.map((n) => Number(n)).filter((n) => Number.isFinite(n));
}

function finiteNumberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function trimmedStringOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function isIncadeaSource(sourceSystem?: string): boolean {
  return (
    typeof sourceSystem === 'string' &&
    sourceSystem.trim().toLowerCase().startsWith('incadea')
  );
}

/** A cut-off that is no day keeps every quote out, so a typing error never lets old quotes in. */
function openOrderOptions(options: ImportJobOptions): ImportJobOptions {
  const taxCodes = openOrderTaxCodes(options.open_order_tax_codes);
  return {
    ...openOrderQuoteOptions(options),
    ...(options.open_order_reimport_cancelled === true
      ? { open_order_reimport_cancelled: true }
      : {}),
    ...(taxCodes ? { open_order_tax_codes: taxCodes } : {}),
  };
}

const isPercentage = (value: unknown): value is number =>
  typeof value === 'number' &&
  value >= 0 &&
  value <= 100 &&
  Number(value.toFixed(2)) === value;

/** An entry without a usable rate is dropped, so the preview still reports its code. */
function openOrderTaxCodes(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const entries = Object.entries(raw).flatMap(([code, rate]) =>
    code.trim() && isPercentage(rate) ? [[code.trim(), rate] as const] : [],
  );
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function openOrderQuoteOptions(options: ImportJobOptions): ImportJobOptions {
  if (options.open_order_quotes !== 'draft_estimate') return {};
  const from = options.open_order_quotes_from;
  if (from === undefined) return { open_order_quotes: 'draft_estimate' };
  return typeof from === 'string' && parseIsoDay(from)
    ? { open_order_quotes: 'draft_estimate', open_order_quotes_from: from }
    : {};
}

/** Supplier price list flags, kept only when set. */
function priceListFlags(options: ImportJobOptions): ImportJobOptions {
  return {
    ...(options.use_as_part_price === true ? { use_as_part_price: true } : {}),
    ...(Number.isInteger(options.brand_id)
      ? { brand_id: options.brand_id }
      : {}),
    ...(options.confirm_unbranded_brand === true
      ? { confirm_unbranded_brand: true }
      : {}),
    ...(options.rrp_is_net === true ? { rrp_is_net: true } : {}),
    ...(options.accept_all_price_losses === true
      ? { accept_all_price_losses: true }
      : {}),
  };
}

/** Keeps only known option keys, with flags as strict booleans and invalid numbers dropped. */
export function normalizeImportOptions(
  options?: ImportJobOptions,
  sourceSystem?: string,
): ImportJobOptions {
  const defaultGdpr = isIncadeaSource(sourceSystem);
  if (!options) {
    return defaultGdpr ? { gdpr_activity_filter: true } : {};
  }
  const gdprFilter =
    options.gdpr_activity_filter !== undefined
      ? options.gdpr_activity_filter === true
      : defaultGdpr
        ? true
        : undefined;
  return {
    update_existing: options.update_existing === true,
    fill_empty_only: options.fill_empty_only === true,
    allow_missing_vin: options.allow_missing_vin === true,
    invalid_vat_as_error: options.invalid_vat_as_error === true,
    create_new_catalog_items: options.create_new_catalog_items === true,
    accept_all_price_jumps: options.accept_all_price_jumps === true,
    accepted_row_numbers: rowNumbersOrUndefined(options.accepted_row_numbers),
    ...priceListFlags(options),
    ...(rowNumbersOrUndefined(options.accepted_loss_row_numbers)
      ? {
          accepted_loss_row_numbers: rowNumbersOrUndefined(
            options.accepted_loss_row_numbers,
          ),
        }
      : {}),
    price_jump_threshold_percent: finiteNumberOrUndefined(
      options.price_jump_threshold_percent,
    ),
    vendor_id: trimmedStringOrUndefined(options.vendor_id),
    ...(options.ambiguous_number_reading === 'thousands' ||
    options.ambiguous_number_reading === 'decimal'
      ? { ambiguous_number_reading: options.ambiguous_number_reading }
      : {}),
    labor_make_prefixes: normalizeLaborMakePrefixes(
      options.labor_make_prefixes,
    ),
    ...(options.include_returned_history === true
      ? { include_returned_history: true }
      : {}),
    // Omitted stays omitted: false rejects an unmatched bin_label.
    ...(typeof options.allow_bin_label_only === 'boolean'
      ? { allow_bin_label_only: options.allow_bin_label_only }
      : {}),
    ...(options.missing_bin_mode === 'default_location'
      ? { missing_bin_mode: 'default_location' as const }
      : {}),
    ...(trimmedStringOrUndefined(options.default_location_code)
      ? {
          default_location_code: trimmedStringOrUndefined(
            options.default_location_code,
          ),
        }
      : {}),
    ...openOrderOptions(options),
    ...(gdprFilter !== undefined ? { gdpr_activity_filter: gdprFilter } : {}),
  };
}

/**
 * Options used for apply: the job's stored options, overridden by the apply request.
 * Accepted row numbers from both sides are concatenated, not de-duplicated.
 */
export function mergeApplyOptions(
  jobOptions: ImportJobOptions,
  applyOptions?: ImportJobOptions,
): ImportJobOptions {
  return {
    ...jobOptions,
    ...(applyOptions ?? {}),
    ...(applyOptions?.accepted_row_numbers
      ? {
          accepted_row_numbers: [
            ...(jobOptions.accepted_row_numbers ?? []),
            ...applyOptions.accepted_row_numbers,
          ],
        }
      : {}),
  };
}
