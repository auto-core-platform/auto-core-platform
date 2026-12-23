import type { ImportJobOptions } from './import.types.js';
import { normalizeLaborMakePrefixes } from './labor-operation-make.js';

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
    ...(options.accept_all_price_losses === true
      ? { accept_all_price_losses: true }
      : {}),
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
